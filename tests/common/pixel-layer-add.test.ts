import { describe, expect, it } from 'vitest';
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, nowIso } from '@aidraw/core';
import { addNativePixelLayer } from '../../src/common/pixel-layer-add';

describe('native pixel layer creation', () => {
  for (const [assetKind, layerKind] of [['sprite', 'pixel'], ['sprite', 'group'], ['tilemap', 'tile'], ['tilemap', 'object'], ['tilemap', 'group']] as const) {
    it(`admits a structured-cloned ${assetKind} ${layerKind} layer and preserves existing content`, () => {
      const document = createPixelDocument(assetKind);
      const asset = document.pixelAssets[document.activeAssetId];
      if (asset.type === 'tileset') throw new Error('Expected layered asset');
      if (asset.type === 'sprite') {
        const extra = duplicatePixelFrame(asset, asset.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
        asset.frameIds.splice(extra.index, 0, extra.frame.id);
        asset.frames[extra.frame.id] = extra.frame;
        for (const cel of extra.cels) asset.cels[cel.id] = cel;
      }
      const before = structuredClone(asset);
      const next = addNativePixelLayer(asset, layerKind);
      const id = next.layerIds.at(-1)!;
      expect(asset).toEqual(before);
      expect(next.layerIds).toEqual([...before.layerIds, id]);
      expect(next.layers[id].type).toBe(layerKind);
      if (next.type === 'tilemap') expect(next.layers[id]).toMatchObject({ offsetX: 0, offsetY: 0, parallaxX: 1, parallaxY: 1 });
      for (const [oldId, oldLayer] of Object.entries(before.layers)) expect(next.layers[oldId]).toEqual(oldLayer);
      if (next.type === 'sprite' && before.type === 'sprite') {
        expect(next.frames).toEqual(before.frames);
        expect(next.frameIds).toEqual(before.frameIds);
        for (const [oldId, cel] of Object.entries(before.cels)) expect(next.cels[oldId]).toEqual(cel);
        const addedCels = Object.values(next.cels).filter((cel) => cel.layerId === id);
        expect(addedCels.map((cel) => cel.frameId)).toEqual(layerKind === 'pixel' ? before.frameIds : []);
        expect(addedCels.every((cel) => Object.keys(cel.chunks).length === 0)).toBe(true);
      }
      // Electron IPC keeps own undefined fields; a JSON round-trip would hide the native bug.
      const transaction = CanvasTransactionSchema.parse(structuredClone({
        id: createId('tx'), clientOperationId: createId('op'), documentId: document.id,
        actor: HUMAN_ACTOR, label: 'Add pixel layer', createdAt: nowIso(),
        operations: [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: asset.revision }],
      }));
      const committed = applyTransaction(document, transaction);
      expect(committed.document.revision).toBe(document.revision + 1);
      expect(committed.document.kind).toBe('pixel');
      if (committed.document.kind !== 'pixel') throw new Error('Expected pixel document');
      const result = committed.document.pixelAssets[asset.id];
      expect(result.type).toBe(assetKind);
      if (result.type === 'tileset') throw new Error('Expected layered result');
      expect(result.layers[id]).toMatchObject({ type: layerKind, createdBy: HUMAN_ACTOR.id });
      expect(() => applyTransaction(committed.document, { ...transaction, id: createId('tx'), clientOperationId: createId('op') })).toThrow();
    });
  }
});
