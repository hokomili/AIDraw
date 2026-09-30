import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, canvasOperationInputJsonSchema, createId, createPixelDocument, migrateDocument, nowIso, writePixels, type AnimationTag, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';

function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frameIds[0]; const second = 'tag-second'; const third = 'tag-third';
  for (const id of [second, third]) { sprite.frameIds.push(id); sprite.frames[id] = { ...sprite.frames[first], id }; }
  const cel = Object.values(sprite.cels)[0]; writePixels(cel, [{ x: 2, y: 3, index: 1 }]);
  for (const frameId of [second, third]) sprite.cels[`${frameId}-cel`] = { ...cel, id: `${frameId}-cel`, frameId, chunks: {}, linkedToCelId: cel.id };
  sprite.paletteOverrides[first] = structuredClone(document.palette);
  const tag: AnimationTag = { id: 'middle', name: 'Same name', fromFrameId: first, toFrameId: third, direction: 'forward', color: '#12345680' };
  sprite.tags = [{ ...tag, id: 'first' }, { ...tag }, { ...tag, id: 'last', fromFrameId: second }];
  const operation: Extract<CanvasOperation, { kind: 'pixel.animation.tag.replace' }> = { kind: 'pixel.animation.tag.replace', spriteId: sprite.id, tagId: tag.id, tag: { ...tag, name: ' Edited ', fromFrameId: second, direction: 'ping-pong', color: '#abcdef' }, expectedRevision: sprite.revision };
  return { document, sprite, tag, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Tag metadata', createdAt: nowIso(), operations }; }
function spriteOf(document: unknown): PixelSprite { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; }

describe('compact canonical animation tag replacement', () => {
  it.each(['add', 'edit', 'delete'] as const)('restores exact %s metadata and authored position without touching artwork or frames', (action) => {
    const f = fixture(); if (action === 'add') { f.operation.tagId = 'new-tag'; f.operation.tag!.id = 'new-tag'; f.operation.index = 1; }
    if (action === 'delete') delete f.operation.tag;
    const before = structuredClone(f.document); const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = spriteOf(result.document);
    if (action === 'delete') expect(changed.tags).toEqual([f.sprite.tags[0], f.sprite.tags[2]]);
    else expect(changed.tags).toEqual(action === 'add' ? [f.sprite.tags[0], { ...f.operation.tag!, name: 'Edited' }, f.sprite.tags[1], f.sprite.tags[2]] : [f.sprite.tags[0], { ...f.operation.tag!, name: 'Edited' }, f.sprite.tags[2]]);
    expect(changed).toEqual({ ...f.sprite, tags: changed.tags, revision: f.sprite.revision + 1, updatedAt: changed.updatedAt });
    expect(result.inverse.operations).toEqual([{ kind: 'pixel.animation.tag.replace', spriteId: f.sprite.id, tagId: f.operation.tagId, tag: action === 'add' ? undefined : f.tag, index: action === 'add' ? undefined : 1, expectedRevision: changed.revision }]);
    expect(result.inverse.operations.every((operation) => CanvasOperationSchema.safeParse(operation).success)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(result.inverse))).toBeLessThan(2_000);
    const undone = applyTransaction(result.document, result.inverse); const restored = spriteOf(undone.document);
    expect(restored).toEqual({ ...f.sprite, revision: restored.revision, updatedAt: restored.updatedAt });
    const redone = applyTransaction(undone.document, undone.inverse); expect(spriteOf(redone.document).tags).toEqual(changed.tags);
    expect(migrateDocument(structuredClone(redone.document))).toEqual(redone.document); expect(f.document).toEqual(before);
  });

  it.each(['constructor', '__proto__'] as const)('retains an exact %s ID and duplicate names', (id) => {
    const f = fixture(); f.operation.tagId = id; f.operation.tag = { ...f.tag, id };
    const result = applyTransaction(f.document, tx(f.document, [f.operation]));
    expect(spriteOf(result.document).tags).toEqual([...f.sprite.tags, { ...f.tag, id }]);
    expect(spriteOf(applyTransaction(result.document, result.inverse).document).tags).toEqual(f.sprite.tags);
  });

  it.each(['missing-sprite', 'missing-revision', 'stale', 'negative', 'missing-delete', 'delete-index', 'tag-id', 'name', 'long-name', 'direction', 'color', 'missing-from', 'missing-to', 'reversed', 'negative-index', 'fractional-index', 'distant-index', 'existing-index', 'extra-field', 'null-tag'] as const)('refuses %s before any transaction mutation', (condition) => {
    const f = fixture(); const operation: any = structuredClone(f.operation); const before = structuredClone(f.document);
    if (condition === 'missing-sprite') operation.spriteId = 'absent';
    if (condition === 'missing-revision') delete operation.expectedRevision;
    if (condition === 'stale') operation.expectedRevision++;
    if (condition === 'negative') operation.expectedRevision = -1;
    if (condition === 'missing-delete') { delete operation.tag; operation.tagId = 'absent'; }
    if (condition === 'delete-index') { delete operation.tag; operation.index = 1; }
    if (condition === 'tag-id') operation.tag.id = 'other';
    if (condition === 'name') operation.tag.name = ' ';
    if (condition === 'long-name') operation.tag.name = 'a'.repeat(201);
    if (condition === 'direction') operation.tag.direction = 'sideways';
    if (condition === 'color') operation.tag.color = 'red';
    if (condition === 'missing-from') operation.tag.fromFrameId = 'absent';
    if (condition === 'missing-to') operation.tag.toFrameId = 'absent';
    if (condition === 'reversed') { operation.tag.fromFrameId = f.sprite.frameIds[2]; operation.tag.toFrameId = f.sprite.frameIds[0]; }
    if (condition === 'negative-index') operation.index = -1;
    if (condition === 'fractional-index') operation.index = 1.5;
    if (condition === 'distant-index') operation.index = 4;
    if (condition === 'existing-index') operation.index = 2;
    if (condition === 'extra-field') operation.tag.extra = true;
    if (condition === 'null-tag') operation.tag = null;
    expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must not apply' }, operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it('refuses insertion beyond the 10,000-tag limit without changing the document', () => {
    const f = fixture(); f.sprite.tags = Array.from({ length: 10_000 }, (_, i) => ({ ...f.tag, id: `tag-${i}` }));
    f.operation.tagId = 'new-tag'; f.operation.tag!.id = 'new-tag'; const before = structuredClone(f.document);
    expect(() => applyTransaction(f.document, tx(f.document, [f.operation]))).toThrow(/10,000/); expect(f.document).toEqual(before);
  });

  it('rebases sequential edit/delete/insert inverses with exact original tag order', () => {
    const f = fixture(); const result = applyTransaction(f.document, tx(f.document, [f.operation, { ...f.operation, tag: undefined, expectedRevision: f.sprite.revision + 1 }, { ...f.operation, tagId: 'new-tag', tag: { ...f.tag, id: 'new-tag' }, index: 0, expectedRevision: f.sprite.revision + 2 }]));
    const restored = spriteOf(applyTransaction(result.document, result.inverse).document); expect(restored.tags).toEqual(f.sprite.tags); expect(restored.cels).toEqual(f.sprite.cels);
  });

  it('serves a closed metadata-only schema with required sprite revision and bounded insertion index', () => {
    const f = fixture(); const schema = canvasOperationInputJsonSchema(f.operation.kind); const validate = new Ajv2020({ strict: false }).compile(schema);
    for (const operation of [f.operation, { ...f.operation, tag: undefined }, { ...f.operation, index: 1 }]) { expect(validate(operation)).toBe(true); expect(CanvasOperationSchema.safeParse(operation).success).toBe(true); }
    for (const operation of [{ ...f.operation, extra: true }, { ...f.operation, expectedRevision: undefined }, { ...f.operation, index: -1 }, { ...f.operation, index: 10_000 }, { ...f.operation, tag: null }, { ...f.operation, tag: { ...f.operation.tag, extra: true } }]) { expect(validate(operation)).toBe(false); expect(CanvasOperationSchema.safeParse(operation).success).toBe(false); }
    expect(schema.additionalProperties).toBe(false); expect(new Set(schema.required)).toEqual(new Set(['kind', 'spriteId', 'tagId', 'expectedRevision']));
  });
});
