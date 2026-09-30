import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, type AnimationTag, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { animationTagDraftConflict, planAnimationTagDelete, planAnimationTagEdit } from '../../src/common/animation-tag-edit';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

function fixture() {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const fromFrameId = sprite.frameIds[0]; const toFrameId = 'last';
  sprite.frameIds.push(toFrameId); sprite.frames[toFrameId] = { ...sprite.frames[fromFrameId], id: toFrameId };
  const tag: AnimationTag = { id: 'walk', name: 'Walk', fromFrameId, toFrameId, color: '#123456', direction: 'forward' };
  sprite.tags = [structuredClone(tag), { ...tag, id: 'overlap' }];
  return { document, sprite, tag };
}
function apply(document: PixelDocument, operation: CanvasOperation) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Animation tag', createdAt: nowIso(), operations: [operation] });
}

describe('animation tag draft admission', () => {
  it.each(['add', 'edit', 'delete'] as const)('keeps large-artwork %s metadata below canonical transaction capacity', (action) => {
    const f = fixture(); f.sprite.width = 1280; f.sprite.height = 1280;
    const cel = Object.values(f.sprite.cels)[0]; const data = Buffer.alloc(1024, 7).toString('base64');
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
    expect(Buffer.byteLength(JSON.stringify(f.sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    const before = structuredClone(f.document);
    const operation = action === 'delete' ? planAnimationTagDelete(f.sprite, f.tag)
      : planAnimationTagEdit(f.sprite, { ...f.tag, id: action === 'add' ? 'new-tag' : f.tag.id, name: 'Animation edit' }, action === 'edit' ? f.tag : undefined)!;
    const transaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label: 'Animation tag', createdAt: nowIso(), operations: [operation] };
    expect(Buffer.byteLength(JSON.stringify(transaction))).toBeLessThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    const result = applyTransaction(f.document, transaction);
    const changed = (result.document as PixelDocument).pixelAssets[f.sprite.id]; if (changed.type !== 'sprite') throw new Error('Expected sprite');
    expect(changed.cels).toEqual(f.sprite.cels); expect(changed.frames).toEqual(f.sprite.frames); expect(changed.frameIds).toEqual(f.sprite.frameIds);
    const undone = applyTransaction(result.document, result.inverse); expect((undone.document as PixelDocument).pixelAssets[f.sprite.id]).toMatchObject({ tags: f.sprite.tags, cels: f.sprite.cels });
    expect(Buffer.byteLength(JSON.stringify(result.inverse))).toBeLessThan(MAX_TRANSACTION_SERIALIZED_BYTES); expect(f.document).toEqual(before);
  });

  it.each(['name', 'fromFrameId', 'toFrameId', 'direction', 'color', 'removed'] as const)('refuses saving or deleting an observed tag after its %s changes', (field) => {
    const f = fixture(); const current = f.sprite.tags[0];
    if (field === 'removed') f.sprite.tags.shift();
    else if (field === 'name') current.name = 'Agent edit';
    else if (field === 'direction') current.direction = 'reverse';
    else if (field === 'color') current.color = '#abcdef';
    else if (field === 'fromFrameId') current.fromFrameId = current.toFrameId;
    else current.toFrameId = current.fromFrameId;
    const before = structuredClone(f.document);
    expect(animationTagDraftConflict(f.sprite, f.tag, f.tag.id)).toMatch(/changed while its editor was open/);
    expect(() => planAnimationTagEdit(f.sprite, { ...f.tag, name: 'My edit' }, f.tag)).toThrow(/changed while its editor was open/);
    expect(() => planAnimationTagDelete(f.sprite, f.tag)).toThrow(/changed while its editor was open/);
    expect(f.document).toEqual(before);
  });

  it('preserves edits to overlapping/duplicate-named tags and changes only the exact observed tag', () => {
    const f = fixture(); f.sprite.tags[1].color = '#abcdef';
    const operation = planAnimationTagEdit(f.sprite, { ...f.tag, name: '  Run  ', direction: 'ping-pong' }, f.tag)!;
    const result = apply(f.document, operation);
    const sprite = (result.document as PixelDocument).pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(sprite.tags).toEqual([{ ...f.tag, name: 'Run', direction: 'ping-pong' }, f.sprite.tags[1]]);
    const undone = applyTransaction(result.document, result.inverse);
    expect((undone.document as PixelDocument).pixelAssets[f.sprite.id]).toMatchObject({ tags: f.sprite.tags });
  });

  it('deletes exactly the observed ID and Undo restores tag order and contents', () => {
    const f = fixture(); const result = apply(f.document, planAnimationTagDelete(f.sprite, f.tag));
    expect((result.document as PixelDocument).pixelAssets[f.sprite.id]).toMatchObject({ tags: [f.sprite.tags[1]] });
    const undone = applyTransaction(result.document, result.inverse);
    expect((undone.document as PixelDocument).pixelAssets[f.sprite.id]).toMatchObject({ tags: f.sprite.tags });
  });

  it('retains the captured sprite revision against queued changes', () => {
    const f = fixture(); const operation = planAnimationTagEdit(f.sprite, { ...f.tag, name: 'My edit' }, f.tag)!;
    const changed = structuredClone(f.sprite); changed.tags[0].name = 'Agent edit';
    const intervening = apply(f.document, { kind: 'pixel.asset.replace', asset: changed, expectedRevision: f.sprite.revision }).document as PixelDocument;
    const before = structuredClone(intervening);
    expect(() => apply(intervening, operation)).toThrow('Revision conflict for Sprite 1');
    expect(intervening).toEqual(before);
  });

  it('allows a fresh same-named tag but refuses ID collision or retargeting and omits an unchanged edit', () => {
    const f = fixture();
    expect(planAnimationTagEdit(f.sprite, { ...f.tag, name: ' Walk ' }, f.tag)).toBeUndefined();
    expect(() => planAnimationTagEdit(f.sprite, { ...f.tag, id: 'new' })).not.toThrow();
    expect(() => planAnimationTagEdit(f.sprite, f.tag)).toThrow(/ID is already in use/);
    expect(() => planAnimationTagEdit(f.sprite, { ...f.tag, id: 'overlap' }, f.tag)).toThrow(/target changed/);
  });

  it('retains core range/name/color validation without changing source state', () => {
    const f = fixture(); const before = structuredClone(f.document);
    for (const patch of [{ name: '' }, { color: 'invalid' }, { fromFrameId: f.tag.toFrameId, toFrameId: f.tag.fromFrameId }]) {
      expect(() => planAnimationTagEdit(f.sprite, { ...f.tag, ...patch }, f.tag)).toThrow();
    }
    expect(f.document).toEqual(before);
  });
});
