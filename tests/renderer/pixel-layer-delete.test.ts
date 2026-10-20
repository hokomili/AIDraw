import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';

import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection, mapObjectReplacementOperation,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, nowIso, createPixelDocument, materializePixelCelDependents, migrateDocument, readPixel, resolvePixelCel, writePixels, type CanvasOperation, type PixelLayer, type PixelSprite } from '@aidraw/core';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { compactNativePixelLayerDeletion } from '../../src/common/pixel-layer-delete';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => Promise<unknown> {
  const selectionStore = context.useEditorStore as { getState: ReturnType<typeof vi.fn> } | undefined;
  if (selectionStore && vi.isMockFunction(selectionStore.getState) && !selectionStore.getState.getMockImplementation()) selectionStore.getState.mockReturnValue({ selectedMapObjectOwner: undefined });
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture() {
  const document = createPixelDocument('sprite'); const asset = document.pixelAssets[document.activeAssetId] as PixelSprite; const layer = asset.layers[asset.layerIds[0]];
  const survivor = { ...layer, id: 'survivor', name: 'Survivor' }; asset.layers.survivor = survivor; asset.layerIds.push(survivor.id);
  let settle!: (value: boolean) => void; const promise = new Promise<boolean>((resolve) => { settle = resolve; });
  const updateAsset = vi.fn(() => promise); const setSelected = vi.fn(); const deleteAssetSelection = vi.fn<(next: unknown, label: string, removed: Set<string>, fallback?: string, operations?: CanvasOperation[]) => Promise<boolean>>((next, label, removed, fallback) => promise.then((committed) => { if (committed && removed.has(context.selected as string)) setSelected(fallback); return committed; }));
  const context: Record<string, unknown> = { document, asset, layers: Object.values(asset.layers), selected: layer.id, updateAsset, setSelected, notify: vi.fn(), structuredClone, nowIso, materializePixelCelDependents, compactNativePixelLayerDeletion, deleteAssetSelection: (next: any, label: string, removed: Set<string>, fallback?: string, operations?: CanvasOperation[]): Promise<boolean> => {
    let after = next;
    if (operations?.some(operation => operation.kind === 'pixel.tilemap.objects.replace')) {
      const current = context.document as Parameters<typeof applyTransaction>[0];
      const result = applyTransaction(current, { id: createId('tx'), clientOperationId: createId('op'), documentId: current.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, expectedDocumentRevision: current.revision });
      if (result.document.kind === 'pixel') after = result.document.pixelAssets[next.id];
    }
    return deleteAssetSelection(after, label, removed, fallback, operations);
  } };
  return { document, asset, layer, context, updateAsset, setSelected, deleteAssetSelection, settle, remove: callback('removeLayer', context) };
}

describe('pixel layer deletion callbacks', () => {
  it.each(['direct', 'transitive', 'group', 'linked source'] as const)('preserves %s linked exposures through layer deletion and exact Undo/Redo', async (kind) => {
    const f = fixture(); const original = Object.values(f.asset.cels)[0];
    writePixels(original, [{ x: 2, y: 3, index: 4 }, { x: 7, y: 1, index: 8 }]);
    const addCel = (id: string, layerId: string, linkedToCelId?: string) => {
      if (!Object.hasOwn(f.asset.layers, layerId)) {
        f.asset.layers[layerId] = { ...f.layer, id: layerId, name: layerId };
        f.asset.layerIds.push(layerId);
      }
      const cel = { ...structuredClone(original), id, layerId, chunks: {}, linkedToCelId };
      f.asset.cels[id] = cel; return cel;
    };
    const survivor = addCel('surviving-cel', 'survivor', original.id);
    const unrelated = addCel('unrelated', 'unrelated-layer');
    writePixels(unrelated, [{ x: 2, y: 3, index: 9 }]);
    addCel('unrelated-link', 'unrelated-linked-layer', unrelated.id);
    let removedLayer = f.layer;
    if (kind === 'transitive') addCel('transitive-cel', 'transitive-layer', survivor.id);
    if (kind === 'group') {
      const bridge = addCel('bridge', 'bridge-layer', original.id);
      survivor.linkedToCelId = bridge.id;
      const group: PixelLayer = { ...f.layer, id: 'group', name: 'Group', type: 'group', childIds: [f.layer.id, bridge.layerId] };
      f.asset.layers[group.id] = group;
      f.layer.parentId = group.id; f.asset.layers[bridge.layerId].parentId = group.id;
      f.asset.layerIds = [group.id, ...f.asset.layerIds.filter((id) => !group.childIds!.includes(id))];
      removedLayer = group;
    }
    if (kind === 'linked source') {
      const source = addCel('source', 'source-layer'); source.chunks = structuredClone(original.chunks);
      original.chunks = {}; original.linkedToCelId = source.id;
    }
    f.context.layers = Object.values(f.asset.layers);
    migrateDocument(structuredClone(f.document)); const before = structuredClone(f.asset);
    const pending = f.remove(removedLayer);
    try {
      const next = f.deleteAssetSelection.mock.calls[0][0] as PixelSprite;
      const applied = applyTransaction(f.document, CanvasTransactionSchema.parse({ id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete layer', operations: [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: f.asset.revision }] }));
      if (applied.document.kind !== 'pixel') throw new Error('Expected pixel document');
      const sprite = applied.document.pixelAssets[f.asset.id] as PixelSprite;
      migrateDocument(structuredClone(applied.document));
      expect(sprite.cels[original.id]).toBeUndefined();
      for (const id of [survivor.id, ...(kind === 'transitive' ? ['transitive-cel'] : [])]) {
        const resolved = resolvePixelCel(sprite, id)!;
        expect(readPixel(resolved, 2, 3)).toBe(4); expect(readPixel(resolved, 7, 1)).toBe(8);
        expect(sprite.cels[id]).toMatchObject({ id, name: before.cels[id].name, layerId: before.cels[id].layerId, frameId: before.cels[id].frameId, createdAt: before.cels[id].createdAt, createdBy: before.cels[id].createdBy, revision: before.cels[id].revision + 1 });
        expect(sprite.cels[id].linkedToCelId).toBeUndefined();
      }
      expect(sprite.cels.unrelated).toEqual(before.cels.unrelated);
      expect(sprite.cels['unrelated-link']).toEqual(before.cels['unrelated-link']);
      expect(f.asset).toEqual(before); expect(f.setSelected).not.toHaveBeenCalled();
      const undone = applyTransaction(applied.document, CanvasTransactionSchema.parse(applied.inverse));
      if (undone.document.kind !== 'pixel') throw new Error('Expected pixel document');
      const restored = undone.document.pixelAssets[f.asset.id] as PixelSprite;
      expect(restored.layers).toEqual(before.layers); expect(restored.layerIds).toEqual(before.layerIds); expect(restored.cels).toEqual(before.cels);
      const redone = applyTransaction(undone.document, CanvasTransactionSchema.parse(undone.inverse));
      if (redone.document.kind !== 'pixel') throw new Error('Expected pixel document');
      expect((redone.document.pixelAssets[f.asset.id] as PixelSprite).cels).toEqual(sprite.cels);
    } finally { f.settle(true); await pending; }
  });
  it.each(['missing-cel', 'constructor', 'cycle'])('refuses an unresolved %s link before dispatch without changing the source', async (target) => {
    const f = fixture(); const original = Object.values(f.asset.cels)[0];
    const survivor = { ...structuredClone(original), id: 'surviving-cel', layerId: 'survivor', chunks: {}, linkedToCelId: original.id };
    f.asset.cels[survivor.id] = survivor;
    f.asset.layers.bad = { ...f.layer, id: 'bad', name: 'Bad' }; f.asset.layerIds.push('bad');
    const bad = { ...structuredClone(original), id: 'bad-cel', layerId: 'bad', linkedToCelId: target === 'cycle' ? 'bad-cel' : target };
    f.asset.cels[bad.id] = bad; f.context.layers = Object.values(f.asset.layers);
    const before = structuredClone(f.asset);
    await f.remove(f.layer);
    expect(f.context.notify).toHaveBeenCalledWith(expect.any(String), 'warning');
    expect(f.deleteAssetSelection).not.toHaveBeenCalled(); expect(f.setSelected).not.toHaveBeenCalled(); expect(f.asset).toEqual(before);
    // The shared frame/layer helper also refuses atomically when called on its own.
    expect(() => materializePixelCelDependents(f.asset, new Set([original.id]), nowIso())).toThrow(/cyclic or missing link/);
    expect(f.asset).toEqual(before); f.settle(false);
  });
  it.each(['missing-cel', 'constructor', 'cycle', 'aliased-missing', 'aliased-cycle'] as const)('preserves the native refusal for unrelated %s surviving links', async (target) => {
    const f = fixture(); const original = Object.values(f.asset.cels)[0];
    const bad = { ...structuredClone(original), id: 'bad-cel', layerId: 'survivor', chunks: {}, linkedToCelId: target === 'cycle' ? 'bad-cel' : target.startsWith('aliased') ? 'missing' : target };
    if (target.startsWith('aliased')) {
      bad.id = 'valid'; f.asset.cels.valid = { ...structuredClone(original), id: 'valid', layerId: 'survivor', chunks: {} };
      if (target === 'aliased-cycle') {
        const bridge = { ...structuredClone(original), id: 'valid', layerId: 'survivor', chunks: {}, linkedToCelId: 'terminal' };
        bad.linkedToCelId = 'bridge'; f.asset.cels.bridge = bridge;
        f.asset.cels.terminal = { ...structuredClone(original), id: 'terminal', layerId: 'survivor', chunks: {} };
      }
    }
    f.asset.cels['bad-cel'] = bad; const before = structuredClone(f.asset);
    expect(compactNativePixelLayerDeletion(f.asset, f.layer.id)).toBeUndefined();
    await f.remove(f.layer); expect(f.context.notify).toHaveBeenCalledWith(expect.any(String), 'warning');
    expect(f.deleteAssetSelection).not.toHaveBeenCalled(); expect(f.asset).toEqual(before); f.settle(false);
  });
  it.each(['missing-cel', 'constructor'])('keeps exact legacy restoration when the removed layer links to %s', async (target) => {
    const f = fixture(); const original = Object.values(f.asset.cels)[0]; original.linkedToCelId = target; original.chunks = {};
    const before = structuredClone(f.asset); expect(compactNativePixelLayerDeletion(f.asset, f.layer.id)).toBeUndefined();
    const pending = f.remove(f.layer); const [next, , , , operations] = f.deleteAssetSelection.mock.calls[0]; expect(operations).toBeUndefined();
    const applied = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete legacy layer', operations: [{ kind: 'pixel.asset.replace', asset: next as PixelSprite, expectedRevision: f.asset.revision }] });
    const restored = applyTransaction(applied.document, applied.inverse).document as typeof f.document;
    const sprite = restored.pixelAssets[f.asset.id] as PixelSprite; expect(sprite.layers).toEqual(before.layers); expect(sprite.cels).toEqual(before.cels); expect(f.asset).toEqual(before);
    f.settle(true); await pending;
  });
  it.each(['duplicate-root', 'stray-child', 'orphan-source', 'group-cels', 'proto-layer'] as const)('retains the complete native restoration path for %s', async (legacy) => {
    const f = fixture();
    if (legacy === 'duplicate-root') f.asset.layerIds.push(f.layer.id);
    if (legacy === 'stray-child') { f.asset.layers.group = { ...f.layer, id: 'group', type: 'group', childIds: [f.layer.id] }; f.asset.layerIds.push('group'); }
    if (legacy === 'orphan-source') f.asset.layerIds = ['survivor'];
    if (legacy === 'group-cels') { f.layer.type = 'group'; f.layer.childIds = []; }
    if (legacy === 'proto-layer') {
      const previousId = f.layer.id; delete f.asset.layers[previousId]; f.layer.id = '__proto__';
      Object.defineProperty(f.asset.layers, f.layer.id, { value: f.layer, enumerable: true, configurable: true, writable: true });
      f.asset.layerIds = f.asset.layerIds.map((id) => id === previousId ? f.layer.id : id); for (const cel of Object.values(f.asset.cels)) if (cel.layerId === previousId) cel.layerId = f.layer.id;
    }
    f.context.layers = Object.values(f.asset.layers); const before = structuredClone(f.asset);
    expect(compactNativePixelLayerDeletion(f.asset, f.layer.id)).toBeUndefined(); const pending = f.remove(f.layer);
    const [next, , , , operations] = f.deleteAssetSelection.mock.calls[0]; expect(operations).toBeUndefined();
    const applied = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete legacy layer', operations: [{ kind: 'pixel.asset.replace', asset: next as PixelSprite, expectedRevision: f.asset.revision }] });
    const sprite = (applyTransaction(applied.document, applied.inverse).document as typeof f.document).pixelAssets[f.asset.id] as PixelSprite;
    expect(sprite.layers).toEqual(before.layers); expect(sprite.cels).toEqual(before.cels); expect(sprite.layerIds).toEqual(before.layerIds); expect(f.asset).toEqual(before); f.settle(true); await pending;
  });
  it.each(['offsetX', 'offsetY'] as const)('preserves an omitted legacy map %s through the existing request and Undo', async (field) => {
    const f = fixture(); const document = createPixelDocument('tilemap'); const asset = document.pixelAssets[document.activeAssetId]; if (asset.type !== 'tilemap') throw new Error('Expected map');
    const layer = { ...asset.layers[asset.layerIds[0]], id: 'object-layer', type: 'object' as const, objects: [] }; delete layer.chunks; delete (layer as Partial<typeof layer>)[field];
    asset.layers[layer.id] = layer; asset.layerIds.push(layer.id); Object.assign(f.context, { document, asset, layers: Object.values(asset.layers) });
    const before = structuredClone(asset); expect(compactNativePixelLayerDeletion(asset, layer.id)).toBeUndefined(); const pending = callback('removeLayer', f.context)(layer);
    const [next, , , , operations] = f.deleteAssetSelection.mock.calls[0]; expect(operations).toBeUndefined();
    const applied = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete legacy map layer', operations: [{ kind: 'pixel.asset.replace', asset: next as typeof asset, expectedRevision: asset.revision }] });
    const restored = (applyTransaction(applied.document, applied.inverse).document as typeof document).pixelAssets[asset.id]; if (restored.type !== 'tilemap') throw new Error('Expected map');
    expect(restored.layers).toEqual(before.layers); expect(Object.hasOwn(restored.layers[layer.id], field)).toBe(false); f.settle(true); await pending;
  });
  it.each(['last-editable', 'subtree', 'object-only-map'] as const)('retains the native %s editable-layer refusal before dispatch', async (kind) => {
    const f = fixture(); let layer: unknown = f.layer;
    if (kind === 'last-editable') { delete f.asset.layers.survivor; f.asset.layerIds = [f.layer.id]; f.context.layers = Object.values(f.asset.layers); }
    if (kind === 'subtree') { const group = { ...f.layer, id: 'all', type: 'group', childIds: [f.layer.id, 'survivor'] }; f.asset.layers.all = group as PixelLayer; f.asset.layerIds = ['all']; layer = group; f.context.layers = Object.values(f.asset.layers); }
    if (kind === 'object-only-map') { const document = createPixelDocument('tilemap'); const asset = document.pixelAssets[document.activeAssetId]; if (asset.type !== 'tilemap') throw new Error('Expected map'); layer = asset.layers[asset.layerIds[0]]; Object.assign(layer!, { type: 'object', objects: [] }); Object.assign(f.context, { document, asset, layers: Object.values(asset.layers) }); }
    await callback('removeLayer', f.context)(layer); expect(f.deleteAssetSelection).not.toHaveBeenCalled(); expect(f.context.notify).toHaveBeenCalledWith('This asset must keep at least one editable pixel or tile layer.', 'warning'); f.settle(false);
  });
  it('permits only one pending deletion per mounted panel and retires pending presentation on close', async () => {
    const f = fixture(); const lifetime = { mounted: true, pending: false }; const setDeletionPending = vi.fn();
    const applyPixelDeletionSelection = vi.fn(() => new Promise<boolean>((resolve) => { f.settle = resolve; }));
    Object.assign(f.context, { deletionLifetime: { current: lifetime }, setDeletionPending, applyPixelDeletionSelection, useEditorStore: { getState: vi.fn(), subscribe: vi.fn() } });
    const remove = callback('deleteAssetSelection', f.context);
    const first = remove(f.asset, 'Delete', new Set()); await expect(remove(f.asset, 'Delete again', new Set())).resolves.toBe(false); expect(applyPixelDeletionSelection).toHaveBeenCalledOnce();
    lifetime.mounted = false; f.settle(true); await first; expect(setDeletionPending.mock.calls).toEqual([[true]]); expect(lifetime.pending).toBe(false);
  });
  it('keeps the planned layer deletion and canonical inverse exact', async () => {
    const f = fixture(); const before = structuredClone(f.asset); const pending = f.remove(f.layer); const operations = f.deleteAssetSelection.mock.calls[0][4]!;
    expect(operations).toEqual([{ kind: 'pixel.layer.delete', assetId: f.asset.id, layerId: f.layer.id, expectedRevision: f.asset.revision }]);
    const applied = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete layer', operations });
    const restored = applyTransaction(applied.document, applied.inverse).document;
    if (restored.kind !== 'pixel') throw new Error('Expected pixel document'); const sprite = restored.pixelAssets[f.asset.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(sprite.layers).toEqual(before.layers); expect(sprite.cels).toEqual(before.cels); expect(sprite.layerIds).toEqual(before.layerIds);
    f.settle(true); await pending;
  });
  it('uses compact deletion for a linked exposure whose source survives without rewriting that source', async () => {
    const f = fixture(); const original = Object.values(f.asset.cels)[0]; writePixels(original, [{ x: 2, y: 3, index: 4 }]);
    const source = { ...structuredClone(original), id: 'source', layerId: 'survivor' }; f.asset.cels.source = source; original.chunks = {}; original.linkedToCelId = source.id;
    const before = structuredClone(f.asset); const pending = f.remove(f.layer); const operations = f.deleteAssetSelection.mock.calls[0][4]!; expect(operations[0].kind).toBe('pixel.layer.delete');
    const applied = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete linked layer', operations });
    const sprite = (applied.document as typeof f.document).pixelAssets[f.asset.id] as PixelSprite; expect(sprite.cels).toEqual({ source });
    const restored = (applyTransaction(applied.document, applied.inverse).document as typeof f.document).pixelAssets[f.asset.id] as PixelSprite;
    expect(restored.cels).toEqual(before.cels); expect(readPixel(resolvePixelCel(restored, original.id)!, 2, 3)).toBe(4); expect(f.asset).toEqual(before); f.settle(true); await pending;
  });
  it('uses exact map-object identity and leaves selection pending until confirmation', async () => {
    const f = fixture(); const document = createPixelDocument('tilemap'); const asset = document.pixelAssets[document.activeAssetId]; if (asset.type !== 'tilemap') throw new Error('Expected map');
    const selectedLayer = asset.layers[asset.layerIds[0]]; selectedLayer.type = 'object'; delete selectedLayer.chunks;
    const object = { id: 'object', type: 'rectangle', x: 0, y: 0, width: 8, height: 8, properties: {} }; selectedLayer.objects = [object as any, { ...object, id: 'keep' } as any];
    Object.assign(f.context, { document, asset, selectedLayer, selected: object.id, mapObjectLayerWriteError });
    const pending = callback('deleteMapObject', f.context)(object); expect(f.setSelected).not.toHaveBeenCalled();
    const [next, , removed, fallback] = f.deleteAssetSelection.mock.calls[0]; expect((next as typeof asset).layers[selectedLayer.id].objects?.map((entry) => entry.id)).toEqual(['keep']); expect([...removed]).toEqual([object.id]); expect(fallback).toBe(selectedLayer.id);
    f.settle(true); await pending; expect(f.setSelected).toHaveBeenCalledExactlyOnceWith(selectedLayer.id);
  });

  it('keeps selection while deletion is pending or refused', async () => {
    const f = fixture(); const result = f.remove(f.layer); expect(f.setSelected).not.toHaveBeenCalled(); f.settle(false); await result; expect(f.setSelected).not.toHaveBeenCalled();
  });
  it('includes selected descendants in group deletion completion ownership', async () => {
    const f = fixture(); const group: PixelLayer = { ...f.layer, id: 'group', name: 'Group', type: 'group', childIds: [f.layer.id] }; f.asset.layers.group = group; f.layer.parentId = group.id; f.asset.layerIds = [group.id, 'survivor']; f.context.layers = Object.values(f.asset.layers);
    const result = f.remove(group); expect(f.setSelected).not.toHaveBeenCalled(); f.settle(true); await result; expect(f.setSelected).toHaveBeenCalledExactlyOnceWith(undefined);
    const [, , removed] = f.deleteAssetSelection.mock.calls[0]; expect([...removed]).toEqual(expect.arrayContaining([group.id, f.layer.id]));
  });
});
