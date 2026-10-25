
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
import { createId, createPixelDocument, createPixelSprite, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelTilemap, type TileMapObject } from '@aidraw/core';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { describe, expect, it, vi } from 'vitest';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';
import { requireWritableTileObject } from '../../src/common/tile-object-authoring';
import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { createSelectedMapObject } from '../../src/renderer/map-object-creation';
import { applyPixelDeletionSelection } from '../../src/renderer/pixel-deletion-selection';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => Promise<boolean> {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  expect(expression).not.toBe('');
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function fixture(large: boolean, nested: boolean) {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  const tileLayer = map.layers[map.layerIds[0]];
  const shape = { id: 'shape', type: 'rectangle' as const, x: -4, y: 8, width: 9, height: 12, properties: { text: '入口', number: 3, flag: true } };
  const tile: TileMapObject = { id: 'tile', type: 'tile', gid: 0x80000001, x: 3, y: 5, width: 16, height: 16, rotation: 17, name: 'Tile', className: 'Marker', properties: { exact: 'false' } };
  const layer = { ...structuredClone(tileLayer), id: 'objects', name: 'Objects', type: 'object' as const, objects: [shape, tile] }; delete layer.chunks;
  map.layers[layer.id] = layer; map.layerIds.push(layer.id);
  if (nested) {
    const group = { ...structuredClone(tileLayer), id: 'group', name: 'Group', type: 'group' as const, childIds: [layer.id] }; delete group.chunks;
    map.layers[group.id] = group; layer.parentId = group.id; map.layerIds = [tileLayer.id, group.id];
  }
  const sprite = createPixelSprite('Source', 16, 16); const tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1);
  document.assetIds.push(sprite.id, tileset.id); document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset; map.tilesetIds = [tileset.id];
  if (large) {
    map.width = 704; map.height = 704; const bytes = Buffer.alloc(4096); for (let i = 0; i < 1024; i++) bytes.writeUInt32LE(1, i * 4); const data = bytes.toString('base64');
    for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) tileLayer.chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
  }
  return { document, map, layer, shape, tile };
}

describe('production map object request capacity', () => {
  for (const large of [true, false]) for (const nested of [false, true]) {
    it.each(['shape edit', 'tile edit', 'shape creation', 'object deletion'] as const)(`${large ? 'large artwork' : 'small control'} / ${nested ? 'group' : 'root'} / %s`, async (action) => {
      const f = fixture(large, nested); if (large) expect(Buffer.byteLength(JSON.stringify(f.map))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      const root = await mkdtemp(join(tmpdir(), 'aidraw-object-capacity-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
      try {
        service.addDocument(f.document); const requests: CanvasTransaction[] = []; let replyStatus = '';
        const selected = action === 'shape creation' ? f.layer.id : f.shape.id;
        const state = { snapshot: { activeDocument: f.document, activeDocumentId: f.document.id }, selectedEntityId: selected as string | undefined, selectedEntityIds: [selected], selectedMapObjectOwner: undefined as { documentId: string; mapId: string; layerId: string; objectId: string } | undefined, selectedTool: 'select' as const, selectedFrameIndex: 0, notify: vi.fn(), apply: undefined as any, setSelectedEntity: (id?: string) => { state.selectedEntityId = id; state.selectedEntityIds = id ? [id] : []; emit(); }, setSelectedMapObject: (owner: { documentId: string; mapId: string; layerId: string; objectId: string }) => { state.selectedMapObjectOwner = owner; state.selectedEntityId = owner.objectId; state.selectedEntityIds = [owner.objectId]; emit(); } };
        const listeners = new Set<(value: typeof state) => void>(); const emit = () => { for (const listener of listeners) listener(state); };
        const host = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return () => listeners.delete(listener); } };
        state.apply = vi.fn(async (label: string, operations: CanvasOperation[], documentId: string, expectedDocumentRevision: number) => {
          const request: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId, expectedDocumentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; requests.push(request);
          const reply = await service.apply(request); replyStatus = reply.status;
          if (reply.status === 'committed') { state.snapshot.activeDocument = service.getDocument(f.document.id) as PixelDocument; emit(); }
          return reply.status === 'committed';
        });
        const context: Record<string, unknown> = { document: f.document, asset: f.map, selectedLayer: f.layer, apply: state.apply, structuredClone, notify: state.notify, useEditorStore: host, requireWritableTileObject, mapObjectLayerWriteError, mapObjectReplacementOperation, applyPixelDeletionSelection, deletionLifetime: { current: { mounted: true, pending: false } }, setDeletionPending: vi.fn() };
        for (const name of ['updateAsset', 'deleteAssetSelection', 'updateLayer', 'replaceTileObject', 'deleteMapObject']) context[name] = callback(name, context);
        let committed: boolean;
        if (action === 'shape edit') committed = await (context.updateLayer as any)(f.layer, { objects: [{ ...f.shape, x: 24 }, f.tile] }, 'Edit map object');
        else if (action === 'tile edit') committed = await (context.replaceTileObject as any)({ ...f.tile, name: 'Changed', properties: { exact: false, number: 0 } }, 'Edit tile object');
        else if (action === 'object deletion') committed = await (context.deleteMapObject as any)(f.shape);
        else committed = await createSelectedMapObject(host as any, { mounted: true, pending: false }, f.document, f.map, f.layer.id, 'polygon');
        const requestBytes = Buffer.byteLength(JSON.stringify(requests[0]));
        expect(committed, `${requestBytes} request bytes; ${replyStatus}`).toBe(true); expect(requests).toHaveLength(1); expect(requestBytes).toBeLessThan(2000);
        expect(requests[0].operations[0].kind).toBe('pixel.tilemap.objects.replace');
        const changed = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
        const objects = changed.layers[f.layer.id].objects!;
        expect(changed.layers).toEqual({ ...f.map.layers, [f.layer.id]: { ...f.layer, objects } });
        if (action === 'shape edit') expect(objects).toEqual([{ ...f.shape, x: 24 }, f.tile]);
        if (action === 'tile edit') expect(objects).toEqual([f.shape, { ...f.tile, name: 'Changed', properties: { exact: false, number: 0 } }]);
        if (action === 'object deletion') { expect(objects).toEqual([f.tile]); expect(state.selectedEntityIds).toEqual([f.layer.id]); }
        if (action === 'shape creation') { expect(objects).toHaveLength(3); expect(objects.slice(0, 2)).toEqual(f.layer.objects); expect(state.selectedEntityIds).toEqual([objects[2].id]); }
        expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe('committed');
        const restored = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
        expect(restored).toEqual({ ...f.map, revision: restored.revision, updatedAt: restored.updatedAt });
        expect((await service.redo(f.document.id, HUMAN_ACTOR)).status).toBe('committed');
        const redone = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
        expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt });
        expect(f.map.layers[f.layer.id].objects).toEqual([f.shape, f.tile]);
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });
  }
  it.each(['absent array', 'non-restorable record'] as const)('retains the full-map native request and capacity refusal for %s', async (condition) => {
    const f = fixture(true, true); if (condition === 'absent array') delete (f.layer as any).objects; else (f.layer.objects[0] as any).legacy = true;
    const before = structuredClone(f.map); const operation = mapObjectReplacementOperation(f.map, f.layer.id, []); expect(operation.kind).toBe('pixel.asset.replace');
    if (operation.kind !== 'pixel.asset.replace') throw new Error('Expected existing full-map request'); expect(operation.asset).toEqual({ ...f.map, layers: { ...f.map.layers, [f.layer.id]: { ...f.layer, objects: [] } } }); expect(f.map).toEqual(before);
    const root = await mkdtemp(join(tmpdir(), 'aidraw-object-native-fallback-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try { service.addDocument(f.document); expect((await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Existing full map path', operations: [operation] })).status).toBe('busy'); expect((service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.map.id]).toEqual(f.map); }
    finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
