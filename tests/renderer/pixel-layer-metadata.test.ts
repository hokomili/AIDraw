
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, createPixelTileset, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelLayerMetadataChanges } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => unknown {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture(kind: 'sprite' | 'tilemap', large = true) {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId];
  if (asset.type !== 'sprite' && asset.type !== 'tilemap') throw new Error('Expected editable layers');
  const layer = asset.layers[asset.layerIds[0]];
  if (large && asset.type === 'sprite') {
    asset.width = 1280; asset.height = 1280; const cel = Object.values(asset.cels)[0]; const data = Buffer.alloc(1024, 7).toString('base64');
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
  }
  if (large && asset.type === 'tilemap') {
    asset.width = 704; asset.height = 704;
    const sprite = createPixelSprite('Tile source', 16, 16); const tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1);
    document.assetIds.push(sprite.id, tileset.id); document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset; asset.tilesetIds = [tileset.id];
    const bytes = Buffer.alloc(4096); for (let index = 0; index < 1024; index++) bytes.writeUInt32LE(1, index * 4);
    const data = bytes.toString('base64'); const mapLayer = asset.layers[layer.id]; mapLayer.chunks = {};
    for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) mapLayer.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
  }
  return { document, asset, layer };
}
function actions(document: PixelDocument, apply: unknown) {
  const asset = document.pixelAssets[document.activeAssetId]; const context: Record<string, unknown> = { document, asset, apply, structuredClone, notify: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) }, mapObjectLayerWriteError, mapObjectReplacementOperation };
  context.mapGeometryOwner = { current: { mounted: true, pending: false, documentId: document.id, assetId: asset.id } };
  context.updateAsset = callback('updateAsset', context);
  return callback('updateLayer', context);
}
const metadata = [
  { name: 'name', patch: { name: 'Renamed layer' } },
  { name: 'visibility', patch: { visible: false } },
  { name: 'lock', patch: { locked: true } },
  { name: 'opacity', patch: { opacity: 0.375 } },
] as const;

describe('production pixel layer metadata submission', () => {
  for (const kind of ['sprite', 'tilemap'] as const) {
    const cases: Array<{ name: string; patch: PixelLayerMetadataChanges }> = kind === 'sprite' ? [...metadata, { name: 'blend', patch: { blendMode: 'multiply' as const } }] : [...metadata,
      { name: 'drawing-offset', patch: { offsetX: -1234, offsetY: 5678 } },
      { name: 'parallax-x', patch: { parallaxX: -0.375 } },
      { name: 'parallax-y', patch: { parallaxY: 1.125 } },
    ];
    it.each(cases)(`${kind} $name editing fits ordinary artwork and retains canonical content`, async ({ patch }) => {
      const f = fixture(kind); expect(Buffer.byteLength(JSON.stringify(f.asset))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-metadata-ui-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); let requestBytes = 0; let replyStatus = '';
        const apply = vi.fn(async (label: string, operations: CanvasOperation[], documentId: string, expectedDocumentRevision: number) => {
          const request: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId, expectedDocumentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations };
          requestBytes = Buffer.byteLength(JSON.stringify(request)); const reply = await service.apply(request); replyStatus = reply.status; return reply.status === 'committed';
        });
        const committed = await actions(f.document, apply)(f.layer, patch, 'Edit layer metadata');
        expect(committed, `${requestBytes} bytes; ${replyStatus}`).toBe(true); expect(requestBytes).toBeLessThan(2000);
        expect(apply).toHaveBeenCalledExactlyOnceWith('Edit layer metadata', [{ kind: 'pixel.layer.metadata.replace', assetId: f.asset.id, layerId: f.layer.id, changes: patch, expectedRevision: f.asset.revision }], f.document.id, f.document.revision);
        const changed = service.getDocument(f.document.id) as PixelDocument; const asset = changed.pixelAssets[f.asset.id];
        expect(asset).toEqual({ ...f.asset, layers: { ...f.asset.layers, [f.layer.id]: { ...f.layer, ...patch } }, revision: f.asset.revision + 1, updatedAt: asset.updatedAt });
        expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe('committed');
        const restored = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id];
        expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });
  }

  it.each([{ objects: [] }, { offsetX: -4, offsetY: 7 }])('uses the appropriate structural or compact drawing-offset plan for %j', async (patch) => {
    const f = fixture('tilemap', false); const apply = vi.fn(async () => true);
    if ('objects' in patch && f.asset.type === 'tilemap') { const layer = f.asset.layers[f.layer.id]; layer.type = 'object'; delete layer.chunks; layer.objects = []; }
    await expect(actions(f.document, apply)(f.layer, patch, 'Existing layer edit')).resolves.toBe(true);
    const operation = 'objects' in patch ? { kind: 'pixel.tilemap.objects.replace', mapId: f.asset.id, layerId: f.layer.id, objects: patch.objects, expectedRevision: f.asset.revision } : { kind: 'pixel.layer.metadata.replace', assetId: f.asset.id, layerId: f.layer.id, changes: patch, expectedRevision: f.asset.revision };
    expect(apply).toHaveBeenCalledExactlyOnceWith('Existing layer edit', [operation], f.document.id, f.document.revision);
  });
});
