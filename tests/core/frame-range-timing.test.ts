import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, migrateDocument, nowIso, type CanvasOperation, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';

function apply(document: PixelDocument, operations: CanvasOperation[]) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Timing', createdAt: nowIso(), operations });
}
function fixture() {
  const original = createPixelDocument('sprite'); const sprite = original.pixelAssets[original.activeAssetId] as PixelSprite;
  const copy = duplicatePixelFrame(sprite, sprite.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
  const document = apply(original, [{ kind: 'pixel.frame.add', spriteId: sprite.id, ...copy }]).document as PixelDocument;
  const current = document.pixelAssets[sprite.id] as PixelSprite;
  const operation: Extract<CanvasOperation, { kind: 'pixel.frames.timing.replace' }> = { kind: 'pixel.frames.timing.replace', spriteId: sprite.id, frames: [{ frameId: current.frameIds[0], durationMs: 125 }, { frameId: current.frameIds[1], durationMs: 225 }], expectedRevision: current.revision };
  return { document, sprite: current, operation };
}

describe('compact canonical frame timing', () => {
  it('changes only the addressed timing fields and maintains bounded schema-valid inverses', () => {
    const f = fixture(); const source = structuredClone(f.document); const result = apply(f.document, [f.operation]);
    const changed = (result.document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite;
    expect(changed.frameIds.map((id) => changed.frames[id].durationMs)).toEqual([125, 225]);
    expect(changed.cels).toEqual(f.sprite.cels); expect(changed.layers).toEqual(f.sprite.layers); expect(changed.tags).toEqual(f.sprite.tags);
    expect(changed.frameIds.map((id) => changed.frames[id].revision)).toEqual(f.sprite.frameIds.map((id) => f.sprite.frames[id].revision + 1));
    expect(result.inverse.operations.every((operation) => CanvasOperationSchema.safeParse(operation).success)).toBe(true);
    const undone = applyTransaction(result.document, result.inverse); const restored = (undone.document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite;
    expect(restored.frameIds.map((id) => restored.frames[id].durationMs)).toEqual([100, 100]);
    const redone = (applyTransaction(undone.document, undone.inverse).document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite;
    expect(redone.frameIds.map((id) => redone.frames[id].durationMs)).toEqual([125, 225]);
    expect(() => migrateDocument(structuredClone(result.document))).not.toThrow(); expect(f.document).toEqual(source);
  });
  it('rebases sequential same-sprite timing operations for Undo and Redo', () => {
    const f = fixture(); const first = { ...f.operation, frames: [f.operation.frames[0]] }; const second = { ...f.operation, frames: [f.operation.frames[1]], expectedRevision: f.sprite.revision + 1 };
    const result = apply(f.document, [first, second]); const undone = applyTransaction(result.document, result.inverse); const redone = applyTransaction(undone.document, undone.inverse);
    expect(((undone.document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite).frameIds.map((id) => ((undone.document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite).frames[id].durationMs)).toEqual([100, 100]);
    const current = (redone.document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite; expect(current.frameIds.map((id) => current.frames[id].durationMs)).toEqual([125, 225]);
  });
  it.each(['empty', 'duplicate', 'missing', 'fractional', 'overlong', 'stale'] as const)('atomically refuses %s input even through the direct kernel', (kind) => {
    const f = fixture(); const operation = structuredClone(f.operation); const before = structuredClone(f.document);
    if (kind === 'empty') operation.frames = [];
    if (kind === 'duplicate') operation.frames[1].frameId = operation.frames[0].frameId;
    if (kind === 'missing') operation.frames[1].frameId = 'constructor';
    if (kind === 'fractional') operation.frames[1].durationMs = 1.5;
    if (kind === 'overlong') operation.frames[1].durationMs = 60_001;
    if (kind === 'stale') operation.expectedRevision = 0;
    expect(() => apply(f.document, [{ kind: 'document.rename', name: 'Must not apply' }, operation])).toThrow(); expect(f.document).toEqual(before);
  });
  it('publishes a closed bounded payload and refuses duplicate IDs and extra fields', () => {
    const f = fixture(); expect(CanvasOperationSchema.safeParse(f.operation).success).toBe(true);
    for (const operation of [{ ...f.operation, extra: true }, { ...f.operation, frames: [{ ...f.operation.frames[0], name: 'Unused' }] }, { ...f.operation, frames: [f.operation.frames[0], f.operation.frames[0]] }, { ...f.operation, frames: Array.from({ length: 10_001 }, (_, i) => ({ frameId: `frame-${i}`, durationMs: 100 })) }]) expect(CanvasOperationSchema.safeParse(operation).success).toBe(false);
  });
});
