import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, createPixelTileset, nowIso, planLayerTreeMove, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelLayer, type TilemapLayer } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { moveLayerTreeEntry } from '../../src/common/layer-tree';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => unknown {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture(kind: 'sprite' | 'tilemap', large: boolean) {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId];
  if (asset.type === 'tileset') throw new Error('Expected editable layers');
  const layer = asset.layers[asset.layerIds[0]];
  const other = { ...structuredClone(layer), id: 'other-layer', name: 'Other layer' };
  const group = { ...structuredClone(layer), id: 'group', name: 'Group', type: 'group' as const, childIds: [] as string[] };
  if ('chunks' in other) other.chunks = {};
  if ('chunks' in group) delete group.chunks;
  asset.layers[other.id] = other; asset.layers[group.id] = group; asset.layerIds.push(other.id, group.id);
  if (asset.type === 'sprite') {
    const cel = Object.values(asset.cels)[0]; asset.cels['other-cel'] = { ...cel, id: 'other-cel', layerId: other.id, chunks: {} };
    if (large) { asset.width = 1280; asset.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  } else if (large) {
    const sprite = createPixelSprite('Tile source', 16, 16); const tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1); document.assetIds.push(sprite.id, tileset.id); document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset; asset.tilesetIds = [tileset.id];
    asset.width = 704; asset.height = 704; const bytes = Buffer.alloc(4096); for (let i = 0; i < 1024; i++) bytes.writeUInt32LE(1, i * 4); const data = bytes.toString('base64');
    for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) asset.layers[layer.id].chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
  }
  return { document, asset, layer, other, group };
}
function actions(document: PixelDocument, apply: unknown) {
  const asset = document.pixelAssets[document.activeAssetId];
  const context: Record<string, unknown> = { document, asset, apply, structuredClone, moveLayerTreeEntry, planLayerTreeMove, notify: vi.fn() };
  context.updateAsset = callback('updateAsset', context);
  return callback('moveLayer', context);
}

describe('production pixel layer move submission', () => {
  for (const kind of ['sprite', 'tilemap'] as const) {
    it.each(['root', 'group'] as const)(`${kind} %s movement fits large artwork and retains exact canonical contents`, async (destination) => {
      const f = fixture(kind, true); expect(Buffer.byteLength(JSON.stringify(f.asset))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      const root = await mkdtemp(join(tmpdir(), 'aidraw-layer-move-ui-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); let requestBytes = 0; let replyStatus = '';
        const apply = vi.fn(async (label: string, operations: CanvasOperation[], documentId: string, expectedDocumentRevision: number) => {
          const request: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId, expectedDocumentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations };
          requestBytes = Buffer.byteLength(JSON.stringify(request)); const reply = await service.apply(request); replyStatus = reply.status; return reply.status === 'committed';
        });
        const parentId = destination === 'group' ? f.group.id : undefined; const index = destination === 'group' ? 0 : 1;
        const moved = moveLayerTreeEntry(f.asset.layers as Record<string, PixelLayer | TilemapLayer>, f.asset.layerIds, f.layer.id, parentId, index);
        expect(await actions(f.document, apply)(f.layer, parentId, index), `${requestBytes} bytes; ${replyStatus}`).toBe(true); expect(requestBytes).toBeLessThan(2000);
        expect(apply).toHaveBeenCalledExactlyOnceWith('Move layer', [{ kind: 'pixel.layer.move', assetId: f.asset.id, layerId: f.layer.id, parentId, index, expectedRevision: f.asset.revision }], f.document.id, f.document.revision);
        const changed = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id];
        expect(changed).toEqual({ ...f.asset, layers: moved.entries, layerIds: moved.rootIds, revision: changed.revision, updatedAt: changed.updatedAt });
        expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe('committed');
        const restored = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id]; expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
        expect((await service.redo(f.document.id, HUMAN_ACTOR)).status).toBe('committed');
        const redone = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id]; expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt });
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });
    it(`${kind} existing small-asset root movement remains available`, async () => {
      const f = fixture(kind, false); const root = await mkdtemp(join(tmpdir(), 'aidraw-small-layer-move-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try { service.addDocument(f.document); const apply = async (label: string, operations: CanvasOperation[], documentId: string, expectedDocumentRevision: number) => (await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId, expectedDocumentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations })).status === 'committed'; expect(await actions(f.document, apply)(f.layer, undefined, 1)).toBe(true); }
      finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });
  }
});
