import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, createPixelDocument, migrateDocument, pixelCelForFrame, readPixel, writePixels, type PixelDocument } from '@aidraw/core';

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

describe('sprite frame reference admission', () => {
  for (const field of ['frameIds', 'cel'] as const) {
    it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(`rejects missing %s references in asset ${field} input`, (id) => {
      const f = fixture();
      if (field === 'frameIds') f.sprite.frameIds.push(id);
      else f.cel.frameId = id;
      expect(CanvasOperationSchema.safeParse({ kind: 'pixel.asset.replace', asset: f.sprite }).success).toBe(false);
    });
  }

  it.each(['constructor', 'toString', 'hasOwnProperty', 'missing-frame'])('rejects an asset palette override for missing frame %s', (id) => {
    const f = fixture(); f.sprite.paletteOverrides = Object.fromEntries([[id, structuredClone(f.document.palette)]]);
    expect(CanvasOperationSchema.safeParse({ kind: 'pixel.asset.replace', asset: f.sprite }).success).toBe(false);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__', 'missing-frame'])('normalizes missing %s frame references like ordinary missing records', (id) => {
    const f = fixture(); const expectedFrameIds = [...f.sprite.frameIds];
    f.sprite.frameIds.push(id);
    f.sprite.cels.dangling = { ...structuredClone(f.cel), id: 'dangling', frameId: id };
    f.sprite.tags = [{ id: 'dangling-tag', name: 'Dangling', fromFrameId: expectedFrameIds[0], toFrameId: id, direction: 'forward', color: '#123456' }];
    const before = structuredClone(f.document);
    const result = spriteOf(migrateDocument(f.document) as PixelDocument);
    expect(result.frameIds).toEqual(expectedFrameIds); expect(Object.hasOwn(result.cels, 'dangling')).toBe(false); expect(result.tags).toEqual([]);
    expect(readPixel(pixelCelForFrame(result, result.layerIds[0], expectedFrameIds[0])!, 1, 2)).toBe(4);
    expect(f.document).toEqual(before);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', 'missing-frame'])('refuses persisted palette data assigned to missing frame %s', (id) => {
    const f = fixture(); f.sprite.paletteOverrides = Object.fromEntries([[id, structuredClone(f.document.palette)]]);
    expect(() => migrateDocument(f.document)).toThrow(/Invalid persisted pixel asset metadata/);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty'])('retains authored %s frame data and its real palette through both boundaries', (id) => {
    const f = fixture(); const frame = f.sprite.frames[f.sprite.frameIds[0]];
    f.sprite.frames = Object.fromEntries([[id, { ...frame, id }]]); f.sprite.frameIds = [id]; f.cel.frameId = id;
    f.sprite.paletteOverrides = Object.fromEntries([[id, structuredClone(f.document.palette)]]);
    expect(CanvasOperationSchema.safeParse({ kind: 'pixel.asset.replace', asset: f.sprite }).success).toBe(true);
    const restored = spriteOf(migrateDocument(f.document) as PixelDocument);
    expect(restored.frameIds).toEqual([id]); expect(restored.frames).toEqual(f.sprite.frames); expect(restored.cels).toEqual(f.sprite.cels); expect(restored.paletteOverrides).toEqual(f.sprite.paletteOverrides);
  });
});
