import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, canvasOperationInputJsonSchema, createId, createPixelDocument, duplicatePixelFrame, migrateDocument, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';

function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frameIds[0];
  for (let index = 1; index < 4; index++) {
    const duplicate = duplicatePixelFrame(sprite, first, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
    sprite.frameIds.push(duplicate.frame.id); sprite.frames[duplicate.frame.id] = duplicate.frame;
    for (const cel of duplicate.cels) sprite.cels[cel.id] = cel;
  }
  sprite.tags = [{ id: 'crossed', name: 'Crossed endpoints', color: '#123456', direction: 'reverse', fromFrameId: sprite.frameIds[1], toFrameId: sprite.frameIds[2] }, { id: 'nested', name: 'Singleton', color: '#abcdef', direction: 'forward', fromFrameId: first, toFrameId: first }];
  return { document, sprite };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Move frames', createdAt: nowIso(), operations }; }
function observed(document: PixelDocument) { return document.pixelAssets[document.activeAssetId] as PixelSprite; }

describe('compact canonical frame movement', () => {
  it.each(['left', 'right'] as const)('moves %s, repairs crossed endpoint IDs and restores exact metadata through its compact inverse', (direction) => {
    const f = fixture(); const frameId = f.sprite.frameIds[direction === 'left' ? 2 : 1];
    const result = applyTransaction(f.document, tx(f.document, [{ kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId, direction, expectedRevision: f.sprite.revision }]));
    const moved = observed(result.document as PixelDocument);
    expect(moved.frameIds).toEqual([f.sprite.frameIds[0], f.sprite.frameIds[2], f.sprite.frameIds[1], f.sprite.frameIds[3]]);
    expect(moved.tags).toEqual([{ ...f.sprite.tags[0], fromFrameId: f.sprite.tags[0].toFrameId, toFrameId: f.sprite.tags[0].fromFrameId }, f.sprite.tags[1]]);
    expect(moved.frames).toEqual(f.sprite.frames); expect(moved.cels).toEqual(f.sprite.cels); expect(moved.paletteOverrides).toEqual(f.sprite.paletteOverrides);
    expect(result.inverse.operations).toEqual([{ kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId, direction: direction === 'left' ? 'right' : 'left', expectedRevision: moved.revision }]);
    const undone = applyTransaction(result.document, result.inverse); const restored = observed(undone.document as PixelDocument);
    expect(restored).toEqual({ ...f.sprite, revision: restored.revision, updatedAt: restored.updatedAt });
    const redone = applyTransaction(undone.document, undone.inverse); const recovered = migrateDocument(structuredClone(redone.document)) as PixelDocument;
    expect(recovered).toEqual(redone.document); expect(observed(recovered).frameIds).toEqual(moved.frameIds);
  });

  it.each(['missing', 'left-edge', 'right-edge', 'direction', 'revision', 'missing-revision', 'asset'] as const)('refuses %s before canonical mutation', (condition) => {
    const f = fixture(); const before = structuredClone(f.document);
    const operation: any = { kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId: f.sprite.frameIds[1], direction: 'right', expectedRevision: f.sprite.revision };
    if (condition === 'missing') operation.frameId = 'absent';
    if (condition === 'left-edge') { operation.frameId = f.sprite.frameIds[0]; operation.direction = 'left'; }
    if (condition === 'right-edge') operation.frameId = f.sprite.frameIds.at(-1);
    if (condition === 'direction') operation.direction = 'diagonal';
    if (condition === 'revision') operation.expectedRevision++;
    if (condition === 'missing-revision') delete operation.expectedRevision;
    if (condition === 'asset') operation.spriteId = 'absent';
    expect(() => applyTransaction(f.document, tx(f.document, [operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it('rebases adjacent inverse steps within one transaction without touching frame records', () => {
    const f = fixture(); const frameId = f.sprite.frameIds[0];
    const result = applyTransaction(f.document, tx(f.document, [0, 1].map((step) => ({ kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId, direction: 'right', expectedRevision: f.sprite.revision + step }))));
    expect(observed(result.document as PixelDocument).frameIds).toEqual([f.sprite.frameIds[1], f.sprite.frameIds[2], frameId, f.sprite.frameIds[3]]);
    const restored = observed(applyTransaction(result.document, result.inverse).document as PixelDocument);
    expect(restored).toEqual({ ...f.sprite, revision: restored.revision, updatedAt: restored.updatedAt });
  });

  it('keeps the existing closed public frame-move shape and required observed revision', () => {
    const f = fixture(); const operation = { kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId: f.sprite.frameIds[1], direction: 'right', expectedRevision: 0 };
    const schema = canvasOperationInputJsonSchema('pixel.frame.move'); const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate(operation)).toBe(true); expect(CanvasOperationSchema.safeParse(operation).success).toBe(true);
    for (const invalid of [{ ...operation, expectedRevision: undefined }, { ...operation, expectedRevision: -1 }, { ...operation, direction: 'up' }, { ...operation, surprise: true }, { ...operation, frameId: '' }]) {
      expect(validate(invalid)).toBe(false); expect(CanvasOperationSchema.safeParse(invalid).success).toBe(false);
    }
    expect(schema.additionalProperties).toBe(false); expect(new Set(schema.required)).toEqual(new Set(['kind', 'spriteId', 'frameId', 'direction', 'expectedRevision']));
  });
});
