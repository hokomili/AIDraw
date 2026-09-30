import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, createPixelTileset, materializePixelCelDependents, nowIso, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { TransactionTraceStore } from '@main/trace-store';
import { addNativePixelLayer } from '../../src/common/pixel-layer-add';
import { compactNativePixelLayerDeletion } from '../../src/common/pixel-layer-delete';
import { applyPixelDeletionSelection } from '../../src/renderer/pixel-deletion-selection';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => Promise<boolean> {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture(kind: 'sprite' | 'tilemap', layerKind: 'pixel' | 'tile' | 'object' | 'group', large: boolean, destination: 'root' | 'group') {
  const document = createPixelDocument(kind); let asset = document.pixelAssets[document.activeAssetId]; if (asset.type === 'tileset') throw new Error('Expected layers');
  if (asset.type === 'sprite' && large) { asset.width = 1280; asset.height = 1280; const cel = Object.values(asset.cels)[0]; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  if (asset.type === 'tilemap' && large) {
    const sprite = createPixelSprite('Tile source', 16, 16); const tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1); document.assetIds.push(sprite.id, tileset.id); document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset; asset.tilesetIds = [tileset.id];
    asset.width = 704; asset.height = 704; const bytes = Buffer.alloc(4096); for (let index = 0; index < 1024; index++) bytes.writeUInt32LE(1, index * 4); const data = bytes.toString('base64');
    for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) asset.layers[asset.layerIds[0]].chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
  }
  asset = addNativePixelLayer(asset, layerKind); document.pixelAssets[asset.id] = asset; const layer = asset.layers[asset.layerIds.at(-1)!];
  if (asset.type === 'tilemap' && layer.type === 'object') asset.layers[layer.id].objects = [{ id: 'removed-object', type: 'rectangle', x: -1.5, y: 4, width: 8, height: 6, properties: { exact: '001' } }];
  if (destination === 'group') {
    const grouped = addNativePixelLayer(asset, 'group'); const parent = grouped.layers[grouped.layerIds.at(-1)!];
    parent.childIds = [layer.id]; asset.layers[parent.id] = parent; layer.parentId = parent.id;
    asset.layerIds = [...asset.layerIds.filter((id) => id !== layer.id), parent.id];
  }
  return { document, asset, layer };
}

describe('production native leaf deletion capacity', () => {
  for (const [kind, layerKind] of [['sprite', 'pixel'], ['sprite', 'group'], ['tilemap', 'tile'], ['tilemap', 'object'], ['tilemap', 'group']] as const) {
    for (const destination of ['root', 'group'] as const) it.each([true, false])(`${kind} ${layerKind} ${destination} removal preserves large=%s surviving artwork and confirmed selection`, async (large) => {
      const f = fixture(kind, layerKind, large, destination); if (large) expect(Buffer.byteLength(JSON.stringify(f.asset))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      const root = await mkdtemp(join(tmpdir(), 'aidraw-native-leaf-delete-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
      try {
        service.addDocument(f.document); let requestBytes = 0; let replyStatus = ''; const listeners = new Set<(state: unknown) => void>();
        const state = { snapshot: { activeDocument: f.document }, selectedEntityId: layerKind === 'object' ? 'removed-object' as string | undefined : f.layer.id as string | undefined, selectedTool: 'select', canvasAnimation: { activeFrameId: f.asset.type === 'sprite' ? f.asset.frameIds[0] : undefined }, notify: vi.fn(), setSelectedEntity: vi.fn((id?: string) => { state.selectedEntityId = id; }),
          apply: async (label: string, operations: CanvasOperation[], documentId: string, expectedDocumentRevision: number): Promise<boolean> => { const transaction = { id: createId('tx'), clientOperationId: createId('op'), documentId, expectedDocumentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; requestBytes = Buffer.byteLength(JSON.stringify(transaction)); const reply = await service.apply(transaction); replyStatus = reply.status; if (reply.status === 'committed') { state.snapshot.activeDocument = service.getDocument(documentId) as PixelDocument; for (const listener of listeners) listener(state); } return reply.status === 'committed'; } };
        const context: Record<string, unknown> = { document: f.document, asset: f.asset, layers: Object.values(f.asset.layers), structuredClone, notify: state.notify, materializePixelCelDependents, compactNativePixelLayerDeletion, nowIso, applyPixelDeletionSelection, deletionLifetime: { current: { mounted: true, pending: false } }, setDeletionPending: vi.fn(), useEditorStore: { getState: () => state, subscribe: (listener: (state: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener); } } };
        context.deleteAssetSelection = callback('deleteAssetSelection', context);
        expect(await callback('removeLayer', context)(f.layer), `${requestBytes} bytes; ${replyStatus}`).toBe(true); if (large) expect(requestBytes).toBeLessThan(2000);
        const changed = state.snapshot.activeDocument.pixelAssets[f.asset.id]; if (changed.type === 'tileset') throw new Error('Expected layers');
        expect(changed.layers[f.layer.id]).toBeUndefined(); expect(changed.layerIds).toEqual(f.asset.layerIds.filter((id) => id !== f.layer.id)); for (const [id, layer] of Object.entries(f.asset.layers)) if (id !== f.layer.id) expect(changed.layers[id]).toEqual(layer.childIds ? { ...layer, childIds: layer.childIds.filter((child: string) => child !== f.layer.id) } : layer);
        if (changed.type === 'sprite' && f.asset.type === 'sprite') { expect(changed.cels).toEqual(Object.fromEntries(Object.entries(f.asset.cels).filter(([, cel]) => cel.layerId !== f.layer.id))); expect(changed.frames).toEqual(f.asset.frames); expect(changed.tags).toEqual(f.asset.tags); expect(changed.paletteOverrides).toEqual(f.asset.paletteOverrides); }
        expect(state.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(undefined); expect(listeners.size).toBe(0);
        expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const undone = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id]; expect(undone).toEqual({ ...f.asset, revision: undone.revision, updatedAt: undone.updatedAt });
        expect((await service.redo(f.document.id, HUMAN_ACTOR)).status).toBe('committed'); const redone = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.asset.id]; expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt });
        if (large) { const trace = await traces.list(f.document.id); expect(trace).toHaveLength(3); expect(trace.map((entry) => entry.transaction.operations[0].kind)).toEqual(['pixel.layer.delete', 'pixel.layer.add', 'pixel.layer.delete']); expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true); }
      } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
    });
  }
});
