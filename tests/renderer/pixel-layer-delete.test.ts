import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, nowIso, createPixelDocument, materializePixelCelDependents, migrateDocument, readPixel, resolvePixelCel, writePixels, type PixelLayer, type PixelSprite } from '@aidraw/core';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => Promise<unknown> {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture() {
  const document = createPixelDocument('sprite'); const asset = document.pixelAssets[document.activeAssetId] as PixelSprite; const layer = asset.layers[asset.layerIds[0]];
  const survivor = { ...layer, id: 'survivor', name: 'Survivor' }; asset.layers.survivor = survivor; asset.layerIds.push(survivor.id);
  let settle!: (value: boolean) => void; const promise = new Promise<boolean>((resolve) => { settle = resolve; });
  const updateAsset = vi.fn(() => promise); const setSelected = vi.fn(); const deleteAssetSelection = vi.fn((next: unknown, label: string, removed: Set<string>, fallback?: string) => promise.then((committed) => { if (committed && removed.has(context.selected as string)) setSelected(fallback); return committed; }));
  const context: Record<string, unknown> = { document, asset, layers: Object.values(asset.layers), selected: layer.id, updateAsset, setSelected, notify: vi.fn(), structuredClone, nowIso, materializePixelCelDependents, deleteAssetSelection };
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
  it('permits only one pending deletion per mounted panel and retires pending presentation on close', async () => {
    const f = fixture(); const lifetime = { mounted: true, pending: false }; const setDeletionPending = vi.fn();
    const applyPixelDeletionSelection = vi.fn(() => new Promise<boolean>((resolve) => { f.settle = resolve; }));
    Object.assign(f.context, { deletionLifetime: { current: lifetime }, setDeletionPending, applyPixelDeletionSelection, useEditorStore: { getState: vi.fn(), subscribe: vi.fn() } });
    const remove = callback('deleteAssetSelection', f.context);
    const first = remove(f.asset, 'Delete', new Set()); await expect(remove(f.asset, 'Delete again', new Set())).resolves.toBe(false); expect(applyPixelDeletionSelection).toHaveBeenCalledOnce();
    lifetime.mounted = false; f.settle(true); await first; expect(setDeletionPending.mock.calls).toEqual([[true]]); expect(lifetime.pending).toBe(false);
  });
  it('keeps the planned layer deletion and canonical inverse exact', async () => {
    const f = fixture(); const before = structuredClone(f.asset); const pending = f.remove(f.layer); const next = f.deleteAssetSelection.mock.calls[0][0] as PixelSprite;
    const applied = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete layer', operations: [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: f.asset.revision }] });
    const restored = applyTransaction(applied.document, applied.inverse).document;
    if (restored.kind !== 'pixel') throw new Error('Expected pixel document'); const sprite = restored.pixelAssets[f.asset.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(sprite.layers).toEqual(before.layers); expect(sprite.cels).toEqual(before.cels); expect(sprite.layerIds).toEqual(before.layerIds);
    f.settle(true); await pending;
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
