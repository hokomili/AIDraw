import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, nowIso, pixelCelForFrame, readPixel, writePixels, type CanvasOperation, type PixelDocument, type PixelSprite } from '@aidraw/core';

function spriteOf(document: PixelDocument): PixelSprite {
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite'); return sprite;
}
function fixture(override = true) {
  const document = createPixelDocument('sprite'); const sprite = spriteOf(document); const frameId = sprite.frameIds[0];
  sprite.frames[frameId].durationMs = 230;
  writePixels(Object.values(sprite.cels)[0], [{ x: 2, y: 3, index: 1 }]);
  if (override) { sprite.paletteOverrides[frameId] = structuredClone(document.palette); sprite.paletteOverrides[frameId][1].color = '#12345680'; }
  const duplicate = duplicatePixelFrame(sprite, frameId, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
  const operation: CanvasOperation = { kind: 'pixel.frame.add', spriteId: sprite.id, ...duplicate, expectedRevision: sprite.revision };
  return { document, sprite, frameId, duplicate, operation };
}
function apply(document: PixelDocument, operation: CanvasOperation) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Duplicate frame', operations: [operation] });
}

describe('frame duplication palette preservation', () => {
  it('duplicates the exact palette, duration and resolved pixels with one reversible operation', () => {
    const f = fixture(); const before = structuredClone(f.document);
    expect(CanvasOperationSchema.safeParse(f.operation).success).toBe(true);
    const applied = apply(f.document, f.operation); const sprite = spriteOf(applied.document as PixelDocument);
    expect(sprite.paletteOverrides[f.duplicate.frame.id]).toEqual(f.sprite.paletteOverrides[f.frameId]);
    expect(sprite.frames[f.duplicate.frame.id].durationMs).toBe(230);
    expect(sprite.frameIds).toEqual([f.frameId, f.duplicate.frame.id]);
    expect(readPixel(pixelCelForFrame(sprite, sprite.layerIds[0], f.duplicate.frame.id)!, 2, 3)).toBe(1);
    expect(f.document).toEqual(before);
    const undone = applyTransaction(applied.document, applied.inverse); const restored = spriteOf(undone.document as PixelDocument);
    expect(restored.frameIds).toEqual(f.sprite.frameIds); expect(restored.paletteOverrides).toEqual(f.sprite.paletteOverrides); expect(restored.cels).toEqual(f.sprite.cels);
    const redone = applyTransaction(undone.document, undone.inverse); const replay = spriteOf(redone.document as PixelDocument);
    expect(replay.frameIds).toEqual(sprite.frameIds); expect(replay.paletteOverrides).toEqual(sprite.paletteOverrides); expect(replay.frames).toEqual(sprite.frames); expect(replay.cels).toEqual(sprite.cels);
  });
  it('copies the override independently of its source and installed frame', () => {
    const f = fixture(); const result = spriteOf(apply(f.document, f.operation).document as PixelDocument);
    f.duplicate.paletteOverride![1].color = '#ff0000';
    expect(f.sprite.paletteOverrides[f.frameId][1].color).toBe('#12345680');
    expect(result.paletteOverrides[f.duplicate.frame.id][1].color).toBe('#12345680');
    result.paletteOverrides[f.duplicate.frame.id][1].color = '#00ff00';
    expect(result.paletteOverrides[f.frameId][1].color).toBe('#12345680');
  });
  it('keeps an ordinary duplicate on the document palette', () => {
    const f = fixture(false); const result = spriteOf(apply(f.document, f.operation).document as PixelDocument);
    expect(result.paletteOverrides).toEqual({}); expect(f.duplicate).not.toHaveProperty('paletteOverride');
  });
  it('rejects malformed optional frame palettes at schema admission', () => {
    const f = fixture(false);
    for (const paletteOverride of [[], [{ ...f.document.palette[0], color: '#ffffff' }], [...f.document.palette, f.document.palette[1]]]) {
      expect(CanvasOperationSchema.safeParse({ ...f.operation, paletteOverride }).success).toBe(false);
    }
  });
  it('refuses mismatched palette slot identities or lengths atomically', () => {
    const f = fixture(false); const before = structuredClone(f.document);
    const reordered = structuredClone(f.document.palette); [reordered[1], reordered[2]] = [reordered[2], reordered[1]];
    for (const paletteOverride of [f.document.palette.slice(0, -1), reordered]) {
      const operation = { ...f.operation, paletteOverride } as CanvasOperation;
      expect(() => apply(f.document, operation)).toThrow(/palette override/); expect(f.document).toEqual(before);
    }
  });
  it('refuses a duplication after the source sprite revision changes', () => {
    const f = fixture(); f.sprite.revision += 1; const before = structuredClone(f.document);
    expect(() => apply(f.document, f.operation)).toThrow(/Revision conflict/); expect(f.document).toEqual(before);
  });
});
