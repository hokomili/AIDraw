import { describe, expect, it } from 'vitest';
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, migrateDocument, nowIso, readPixel, type CanvasOperation, type PixelDocument } from '@aidraw/core';

function spriteOf(document: PixelDocument) {
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return sprite;
}
function apply(document: PixelDocument, operation: CanvasOperation) {
  return applyTransaction(document, CanvasTransactionSchema.parse({
    id: createId('tx'), clientOperationId: createId('op'), documentId: document.id,
    actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Paint cel', operations: [operation],
  }));
}
function operation(spriteId: string, celId: string, region: boolean): CanvasOperation {
  return region
    ? { kind: 'pixel.cel.region', spriteId, celId, runs: [{ x: 1, y: 2, length: 1, index: 4 }] }
    : { kind: 'pixel.cel.set', spriteId, celId, changes: [{ x: 1, y: 2, index: 4 }] };
}

describe('cel writes require authored targets', () => {
  for (const region of [false, true]) {
    it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(`refuses missing %s without touching inherited objects (region: ${region})`, (celId) => {
      const document = createPixelDocument('sprite'); const sprite = spriteOf(document); const before = structuredClone(document);
      const inherited = Reflect.get({}, celId) as object;
      const descriptors = ['chunks', 'revision', 'updatedAt'].map((key) => [key, Object.getOwnPropertyDescriptor(inherited, key)] as const);
      // The predecessor writes these fields on the inherited object. Always
      // restore it in this isolated test worker, including when the assertion fails.
      try {
        expect(() => apply(document, operation(sprite.id, celId, region))).toThrow(/does not exist/);
        for (const [key, descriptor] of descriptors) expect(Object.getOwnPropertyDescriptor(inherited, key)).toEqual(descriptor);
        expect(document).toEqual(before);
      } finally {
        for (const [key, descriptor] of descriptors) {
          if (descriptor) Object.defineProperty(inherited, key, descriptor);
          else Reflect.deleteProperty(inherited, key);
        }
      }
    });

    it.each(['constructor', 'toString', 'hasOwnProperty'])(`paints a real %s cel with exact Undo (region: ${region})`, (id) => {
      const document = createPixelDocument('sprite'); const sprite = spriteOf(document); const cel = Object.values(sprite.cels)[0];
      sprite.cels = Object.fromEntries([[id, { ...cel, id }]]); const before = structuredClone(document);
      const committed = apply(document, operation(sprite.id, id, region)); const result = spriteOf(committed.document as PixelDocument);
      expect(readPixel(result.cels[id], 1, 2)).toBe(4); migrateDocument(structuredClone(committed.document));
      const restored = spriteOf(applyTransaction(committed.document, committed.inverse).document as PixelDocument);
      expect(restored.cels[id].chunks).toEqual(sprite.cels[id].chunks); expect(document).toEqual(before);
    });
  }
});
