import { describe, expect, it } from 'vitest';
import {
  CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument,
  migrateDocument, nowIso, pixelAnimationFrames, pixelAnimationSequence,
  type AnimationTag, type PixelDocument,
} from '@aidraw/core';

function spriteOf(document: PixelDocument) {
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return sprite;
}
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = spriteOf(document);
  const frame = sprite.frames[sprite.frameIds[0]]; const cel = Object.values(sprite.cels)[0];
  sprite.frameIds = ['a', 'b', 'c', 'd', 'e'];
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...frame, id, name: `Frame ${id}`, durationMs: 50 + index * 10 }]));
  sprite.cels = Object.fromEntries(sprite.frameIds.map((id) => [`cel-${id}`, { ...cel, id: `cel-${id}`, frameId: id }]));
  const tag = (id: string, fromFrameId: string, toFrameId: string, direction: AnimationTag['direction'] = 'forward'): AnimationTag => ({ id, name: id, fromFrameId, toFrameId, direction, color: '#123456' });
  sprite.tags = [tag('middle', 'b', 'd'), tag('overlap', 'c', 'e'), tag('single', 'c', 'c'), tag('reverse', 'b', 'd', 'reverse'), tag('pingpong', 'b', 'd', 'ping-pong'), tag('all', 'a', 'e')];
  migrateDocument(structuredClone(document));
  return { document, sprite };
}

describe('frame deletion retains only surviving animation-tag members', () => {
  it.each(['a', 'b', 'c', 'd', 'e'])('deletes frame %s without expanding any range, with exact Undo and Redo', (frameId) => {
    const f = fixture(); const before = structuredClone(f.document);
    const expected = f.sprite.tags.flatMap((tag) => {
      const members = pixelAnimationFrames(f.sprite, tag.id).filter((id) => id !== frameId);
      return members.length ? [{ tag: { ...tag, fromFrameId: members[0], toFrameId: members.at(-1)! }, members }] : [];
    });
    const transaction = CanvasTransactionSchema.parse({
      id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id,
      actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete frame',
      operations: [{ kind: 'pixel.frame.delete', spriteId: f.sprite.id, frameId, expectedRevision: f.sprite.revision }],
    });
    const deleted = applyTransaction(f.document, transaction); const sprite = spriteOf(deleted.document as PixelDocument);
    expect(sprite.tags).toEqual(expected.map(({ tag }) => tag));
    for (const { tag, members } of expected) {
      expect(pixelAnimationFrames(sprite, tag.id)).toEqual(members);
      const sequence = tag.direction === 'reverse' ? [...members].reverse() : tag.direction === 'ping-pong' && members.length > 2 ? [...members, ...members.slice(1, -1).reverse()] : members;
      expect(pixelAnimationSequence(sprite, tag.id)).toEqual(sequence);
    }
    migrateDocument(structuredClone(deleted.document)); expect(f.document).toEqual(before);
    const undo = applyTransaction(deleted.document, deleted.inverse); const restored = spriteOf(undo.document as PixelDocument);
    expect(restored.frameIds).toEqual(f.sprite.frameIds); expect(restored.frames).toEqual(f.sprite.frames); expect(restored.cels).toEqual(f.sprite.cels); expect(restored.tags).toEqual(f.sprite.tags);
    const redo = spriteOf(applyTransaction(undo.document, undo.inverse).document as PixelDocument);
    expect(redo.frameIds).toEqual(sprite.frameIds); expect(redo.tags).toEqual(sprite.tags); expect(redo.cels).toEqual(sprite.cels);
  });
});
