import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR, applyTransaction, createId, nowIso, createPixelDocument, type PixelLayer, type PixelSprite } from '@aidraw/core';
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
  const context: Record<string, unknown> = { document, asset, layers: Object.values(asset.layers), selected: layer.id, updateAsset, setSelected, notify: vi.fn(), structuredClone, deleteAssetSelection };
  return { document, asset, layer, context, updateAsset, setSelected, deleteAssetSelection, settle, remove: callback('removeLayer', context) };
}

describe('pixel layer deletion callbacks', () => {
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
