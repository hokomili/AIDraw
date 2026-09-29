import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, createPixelDocument, duplicatePixelFrame, migrateDocument, nowIso, pixelRawCelForFrame, reorderPixelFrame, setPixelCelLinked, setPixelFrameCelsLinked, writePixels } from '@aidraw/core';

function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const frameId = sprite.frameIds[0]; const layerId = sprite.layerIds[0]; const first = pixelRawCelForFrame(sprite, layerId, frameId)!;
  writePixels(first, [{ x: 1, y: 2, index: 5 }]);
  const duplicate = duplicatePixelFrame(sprite, frameId, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
  sprite.frames[duplicate.frame.id] = duplicate.frame; sprite.frameIds.push(duplicate.frame.id);
  for (const cel of duplicate.cels) sprite.cels[cel.id] = cel;
  return { document, sprite, frameId, layerId, first, second: duplicate.cels[0], secondFrameId: duplicate.frame.id };
}

describe('cyclic cel linking admission', () => {
  it.each(['individual', 'whole frame'] as const)('refuses %s linking back into its own pixels after frame reorder', (route) => {
    const f = fixture(); const linked = setPixelFrameCelsLinked(f.sprite, f.secondFrameId, true);
    const reordered = reorderPixelFrame(linked, f.secondFrameId, -1);
    f.document.pixelAssets[reordered.id] = reordered;
    migrateDocument(f.document); const before = structuredClone(reordered);
    expect(() => route === 'individual' ? setPixelCelLinked(reordered, f.layerId, f.frameId, true) : setPixelFrameCelsLinked(reordered, f.frameId, true)).toThrow(/cycle|already depends/);
    expect(reordered).toEqual(before);
  });

  it('refuses a whole-frame cross-layer cycle that only exists after both links change', () => {
    const f = fixture(); const otherLayer = { ...f.sprite.layers[f.layerId], id: 'other-layer', name: 'Other' };
    f.sprite.layers[otherLayer.id] = otherLayer; f.sprite.layerIds.push(otherLayer.id);
    const previousOther = { ...structuredClone(f.first), id: 'previous-other', layerId: otherLayer.id, chunks: {}, linkedToCelId: f.second.id };
    const currentOther = { ...structuredClone(f.second), id: 'current-other', layerId: otherLayer.id };
    writePixels(currentOther, [{ x: 1, y: 2, index: 7 }]);
    f.sprite.cels[previousOther.id] = previousOther; f.sprite.cels[currentOther.id] = currentOther;
    f.first.chunks = {}; f.first.linkedToCelId = currentOther.id;
    migrateDocument(f.document); const before = structuredClone(f.sprite);
    expect(() => setPixelFrameCelsLinked(f.sprite, f.secondFrameId, true)).toThrow(/cycle/);
    expect(f.sprite).toEqual(before);
  });

  for (const operation of ['pixel.asset.add', 'pixel.asset.replace'] as const) {
    it.each(['self', 'mutual'] as const)(`refuses a %s link cycle at ${operation} admission`, (cycle) => {
      const f = fixture(); f.first.linkedToCelId = cycle === 'self' ? f.first.id : f.second.id;
      if (cycle === 'mutual') f.second.linkedToCelId = f.first.id;
      const result = CanvasOperationSchema.safeParse({ kind: operation, asset: f.sprite });
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues).toEqual(expect.arrayContaining([expect.objectContaining({ message: expect.stringMatching(/cycle/) })]));
    });
  }
});
