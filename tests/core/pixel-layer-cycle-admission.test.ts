import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, migrateDocument, nowIso, type PixelLayer, type TilemapLayer } from '@aidraw/core';

function fixture(kind: 'sprite' | 'tilemap') {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId];
  if (asset.type === 'tileset') throw new Error('Expected layered asset');
  const leaf = asset.layers[asset.layerIds[0]];
  const group = { ...structuredClone(leaf), id: 'group', name: 'Group', type: 'group' as const, childIds: [leaf.id] };
  if ('chunks' in group) delete group.chunks;
  leaf.parentId = group.id;
  asset.layers[group.id] = group; asset.layerIds = [group.id];
  return { document, asset, leaf, group };
}

describe('pixel layer cycle mutation admission', () => {
  for (const kind of ['sprite', 'tilemap'] as const) {
    for (const operation of ['pixel.asset.add', 'pixel.asset.replace'] as const) {
      it.each(['self', 'mutual'] as const)(`refuses a %s ${kind} layer cycle at ${operation} admission`, (cycle) => {
        const f = fixture(kind);
        if (cycle === 'self') f.group.childIds.push(f.group.id);
        else {
          const nested = { ...structuredClone(f.group), id: 'nested', parentId: f.group.id, childIds: [f.group.id] };
          f.group.childIds.push(nested.id); f.group.parentId = nested.id;
          f.asset.layers[nested.id] = nested;
        }
        const before = structuredClone(f.asset);
        expect(() => migrateDocument(f.document)).toThrow(/hierarchy contains a cycle/);
        const parsed = CanvasOperationSchema.safeParse({ kind: operation, asset: f.asset });
        expect(parsed.success).toBe(false);
        if (!parsed.success) expect(parsed.error.issues).toEqual(expect.arrayContaining([expect.objectContaining({ message: expect.stringMatching(/hierarchy contains a cycle/) })]));
        expect(f.asset).toEqual(before);
      });
    }

    it(`retains canonical ${kind} nesting, authored prototype-name groups and exact Undo`, () => {
      const f = fixture(kind); const before = structuredClone(f.asset);
      const next = structuredClone(f.asset);
      const nested: PixelLayer | TilemapLayer = { ...f.group, id: 'constructor', name: 'Nested', parentId: f.group.id, childIds: [f.leaf.id] };
      next.layers[nested.id] = nested;
      next.layers[f.group.id].childIds = [nested.id]; next.layers[f.leaf.id].parentId = nested.id;
      const applied = applyTransaction(f.document, CanvasTransactionSchema.parse({ id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Nest layer', operations: [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: f.asset.revision }] }));
      const loaded = migrateDocument(applied.document); if (loaded.kind !== 'pixel') throw new Error('Expected pixel document');
      const loadedAsset = loaded.pixelAssets[f.asset.id]; if (loadedAsset.type === 'tileset') throw new Error('Expected layered asset');
      expect(loadedAsset.layers).toEqual(next.layers); expect(loadedAsset.layerIds).toEqual(next.layerIds);
      const restored = applyTransaction(applied.document, CanvasTransactionSchema.parse(applied.inverse));
      if (restored.document.kind !== 'pixel') throw new Error('Expected pixel document');
      const restoredAsset = restored.document.pixelAssets[f.asset.id]; if (restoredAsset.type === 'tileset') throw new Error('Expected layered asset');
      expect(restoredAsset.layers).toEqual(before.layers); expect(restoredAsset.layerIds).toEqual(before.layerIds);
      expect(f.asset).toEqual(before);
    });
  }
});
