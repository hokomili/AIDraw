import { describe, expect, it } from 'vitest';
import {
  CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument,
  duplicatePixelFrame, migrateDocument, nowIso, readPixel, resolvePixelCel, writePixels,
  type CanvasOperation, type PixelDocument,
} from '@aidraw/core';

function spriteOf(document: PixelDocument) {
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return sprite;
}
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = spriteOf(document);
  const layer = sprite.layers[sprite.layerIds[0]]; const cel = Object.values(sprite.cels)[0];
  sprite.layers.second = { ...layer, id: 'second', name: 'Second' }; sprite.layerIds.push('second');
  sprite.cels.second = { ...cel, id: 'second', layerId: 'second', chunks: {} };
  writePixels(cel, [{ x: 1, y: 2, index: 4 }]); writePixels(sprite.cels.second, [{ x: 1, y: 2, index: 6 }]);
  const duplicate = duplicatePixelFrame(sprite, sprite.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
  const operation: Extract<CanvasOperation, { kind: 'pixel.frame.add' }> = { kind: 'pixel.frame.add', spriteId: sprite.id, ...duplicate, expectedRevision: sprite.revision };
  return { document, sprite, cel, operation };
}
function apply(document: PixelDocument, operation: CanvasOperation) {
  return applyTransaction(document, CanvasTransactionSchema.parse({
    id: createId('tx'), clientOperationId: createId('op'), documentId: document.id,
    actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Add frame', operations: [operation],
  }));
}
function refuses(f: ReturnType<typeof fixture>) {
  const before = structuredClone(f.document);
  expect(() => apply(f.document, f.operation)).toThrow(); expect(f.document).toEqual(before);
}

describe('frame addition admits unique cel identities and exposures', () => {
  it('refuses an existing cel ID instead of overwriting artwork in another frame', () => {
    const f = fixture(); f.operation.cels[0].id = f.cel.id; refuses(f);
  });
  it('refuses duplicate new cel IDs even across different layers', () => {
    const f = fixture(); f.operation.cels[1].id = f.operation.cels[0].id; refuses(f);
  });
  it('refuses two differently named cels for the same layer and new frame', () => {
    const f = fixture(); f.operation.cels[1].layerId = f.operation.cels[0].layerId; refuses(f);
  });
  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__', 'missing-layer'])('refuses the missing layer %s', (id) => {
    const f = fixture(); f.operation.cels[0].layerId = id; refuses(f);
  });
  it('refuses an unpersistable __proto__ cel ID', () => {
    const f = fixture(); f.operation.cels[0].id = '__proto__'; refuses(f);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty'])('admits a new authored %s cel with exact artwork and Undo', (id) => {
    const f = fixture(); f.operation.cels[0].id = id;
    const result = apply(f.document, f.operation); const sprite = spriteOf(result.document as PixelDocument);
    expect(Object.hasOwn(sprite.cels, id)).toBe(true); expect(readPixel(sprite.cels[id], 1, 2)).toBe(4);
    expect(sprite.cels[f.cel.id]).toEqual(f.cel); migrateDocument(structuredClone(result.document));
    const restored = spriteOf(applyTransaction(result.document, result.inverse).document as PixelDocument);
    expect(restored.frameIds).toEqual(f.sprite.frameIds); expect(restored.frames).toEqual(f.sprite.frames); expect(restored.cels).toEqual(f.sprite.cels);
  });
  it('resolves a supported forward link after all new cels have been installed', () => {
    const f = fixture(); const [first, second] = f.operation.cels;
    first.linkedToCelId = second.id; first.chunks = {};
    const result = apply(f.document, f.operation); const sprite = spriteOf(result.document as PixelDocument);
    expect(readPixel(resolvePixelCel(sprite, first.id)!, 1, 2)).toBe(6);
    migrateDocument(structuredClone(result.document));
    const restored = spriteOf(applyTransaction(result.document, result.inverse).document as PixelDocument);
    expect(restored.cels).toEqual(f.sprite.cels);
  });
});
