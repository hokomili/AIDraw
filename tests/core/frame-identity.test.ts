import { describe, expect, it } from 'vitest';
import {
  CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument,
  duplicatePixelFrame, migrateDocument, nowIso, setPixelFramePaletteOverride,
  type CanvasOperation, type PixelDocument,
} from '@aidraw/core';

function spriteOf(document: PixelDocument) {
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return sprite;
}
function apply(document: PixelDocument, operation: CanvasOperation) {
  return applyTransaction(document, CanvasTransactionSchema.parse({
    id: createId('tx'), clientOperationId: createId('op'), documentId: document.id,
    actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Edit frame', operations: [operation],
  }));
}
function fixture() {
  const initial = createPixelDocument('sprite'); const initialSprite = spriteOf(initial);
  const duplicate = duplicatePixelFrame(initialSprite, initialSprite.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
  const document = apply(initial, { kind: 'pixel.frame.add', spriteId: initialSprite.id, ...duplicate }).document as PixelDocument;
  return { document, sprite: spriteOf(document) };
}

describe('sprite frame commands require authored record identities', () => {
  it.each(['constructor', 'toString', 'hasOwnProperty'])('adds and reversibly edits a real frame named %s', (id) => {
    const f = fixture(); const source = structuredClone(f.document);
    const duplicate = duplicatePixelFrame(f.sprite, f.sprite.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso(), createId: (prefix) => prefix === 'frame' ? id : createId(prefix) });
    const added = apply(f.document, { kind: 'pixel.frame.add', spriteId: f.sprite.id, ...duplicate, expectedRevision: f.sprite.revision });
    const sprite = spriteOf(added.document as PixelDocument);
    expect(Object.hasOwn(sprite.frames, id)).toBe(true); expect(sprite.frameIds).toContain(id);
    migrateDocument(structuredClone(added.document));
    expect(() => apply(added.document as PixelDocument, { kind: 'pixel.frame.add', spriteId: sprite.id, ...duplicate })).toThrow(/already exists/);
    const edited = apply(added.document as PixelDocument, { kind: 'pixel.frame.replace', spriteId: sprite.id, frame: { ...sprite.frames[id], durationMs: 123 }, expectedRevision: sprite.frames[id].revision });
    expect(spriteOf(edited.document as PixelDocument).frames[id].durationMs).toBe(123);
    const removed = apply(edited.document as PixelDocument, { kind: 'pixel.frame.delete', spriteId: sprite.id, frameId: id });
    expect(spriteOf(removed.document as PixelDocument).frameIds).not.toContain(id);
    const undo = applyTransaction(removed.document, removed.inverse); const restored = spriteOf(undo.document as PixelDocument);
    expect(restored.frames[id].durationMs).toBe(123); migrateDocument(structuredClone(undo.document));
    const unadded = spriteOf(applyTransaction(added.document, added.inverse).document as PixelDocument);
    expect(unadded.frameIds).toEqual(f.sprite.frameIds); expect(unadded.frames).toEqual(f.sprite.frames); expect(f.document).toEqual(source);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])('refuses deletion of a missing %s frame without removing the last frame', (frameId) => {
    const f = fixture(); const before = structuredClone(f.document);
    expect(() => apply(f.document, { kind: 'pixel.frame.delete', spriteId: f.sprite.id, frameId })).toThrow(/does not exist/);
    expect(f.document).toEqual(before);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])('refuses replacement of a missing %s frame', (id) => {
    const f = fixture(); const before = structuredClone(f.document);
    expect(() => apply(f.document, { kind: 'pixel.frame.replace', spriteId: f.sprite.id, frame: { ...f.sprite.frames[f.sprite.frameIds[0]], id } })).toThrow();
    expect(f.document).toEqual(before);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])('refuses a palette override for a missing %s frame', (id) => {
    const f = fixture(); const before = structuredClone(f.sprite);
    expect(() => setPixelFramePaletteOverride(f.sprite, id, f.document.palette)).toThrow(/does not exist/);
    expect(() => setPixelFramePaletteOverride(f.sprite, id)).toThrow(/does not exist/);
    expect(f.sprite).toEqual(before);
  });

  it('keeps refusing the __proto__ frame key that the current record schema cannot retain', () => {
    const f = fixture();
    const duplicate = duplicatePixelFrame(f.sprite, f.sprite.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso(), createId: (prefix) => prefix === 'frame' ? '__proto__' : createId(prefix) });
    expect(() => apply(f.document, { kind: 'pixel.frame.add', spriteId: f.sprite.id, ...duplicate })).toThrow();
  });
});
