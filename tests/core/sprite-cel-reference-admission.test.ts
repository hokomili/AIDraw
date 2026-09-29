import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, createPixelDocument, migrateDocument, pixelCelForFrame, readPixel, resolvePixelCel, writePixels, type PixelDocument } from '@aidraw/core';

function spriteOf(document: PixelDocument) {
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return sprite;
}
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = spriteOf(document);
  const cel = Object.values(sprite.cels)[0]; writePixels(cel, [{ x: 1, y: 2, index: 4 }]);
  return { document, sprite, cel };
}

describe('sprite layer and linked-cel record admission', () => {
  for (const field of ['layerIds', 'celLayer', 'linkedCel'] as const) {
    it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(`refuses a missing %s record at asset ${field} admission`, (id) => {
      const f = fixture();
      if (field === 'layerIds') f.sprite.layerIds.push(id);
      else if (field === 'celLayer') f.cel.layerId = id;
      else f.cel.linkedToCelId = id;
      expect(CanvasOperationSchema.safeParse({ kind: 'pixel.asset.replace', asset: f.sprite }).success).toBe(false);
    });
  }

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__', 'missing-layer'])('recovers missing layer %s references like ordinary missing records', (id) => {
    const f = fixture(); const layerIds = [...f.sprite.layerIds]; f.sprite.layerIds.push(id);
    f.sprite.cels.dangling = { ...structuredClone(f.cel), id: 'dangling', layerId: id };
    const before = structuredClone(f.document); const result = spriteOf(migrateDocument(f.document) as PixelDocument);
    expect(result.layerIds).toEqual(layerIds); expect(Object.hasOwn(result.cels, 'dangling')).toBe(false);
    expect(readPixel(pixelCelForFrame(result, layerIds[0], result.frameIds[0])!, 1, 2)).toBe(4); expect(f.document).toEqual(before);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])('does not resolve a missing %s cel as a live object', (id) => {
    const f = fixture(); expect(resolvePixelCel(f.sprite, id)).toBeUndefined();
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])('retains but cannot resolve a recovered link to missing %s', (id) => {
    const f = fixture(); f.cel.linkedToCelId = id;
    const result = spriteOf(migrateDocument(f.document) as PixelDocument);
    expect(result.cels[f.cel.id].linkedToCelId).toBe(id);
    expect(resolvePixelCel(result, f.cel.id)).toBeUndefined();
  });

  it.each(['constructor', 'toString', 'hasOwnProperty'])('retains real authored %s layers and linked cels', (id) => {
    const f = fixture(); const layer = f.sprite.layers[f.sprite.layerIds[0]]; const frame = f.sprite.frames[f.sprite.frameIds[0]];
    f.sprite.layers = Object.fromEntries([[id, { ...layer, id }]]); f.sprite.layerIds = [id];
    f.sprite.frames.second = { ...frame, id: 'second' }; f.sprite.frameIds.push('second');
    f.sprite.cels = Object.fromEntries([[id, { ...f.cel, id, layerId: id }], ['linked', { ...f.cel, id: 'linked', layerId: id, frameId: 'second', linkedToCelId: id, chunks: {} }]]);
    expect(CanvasOperationSchema.safeParse({ kind: 'pixel.asset.replace', asset: f.sprite }).success).toBe(true);
    const result = spriteOf(migrateDocument(f.document) as PixelDocument);
    expect(result.layers).toEqual(f.sprite.layers); expect(result.cels).toEqual(f.sprite.cels);
    expect(readPixel(resolvePixelCel(result, 'linked')!, 1, 2)).toBe(4);
  });
});
