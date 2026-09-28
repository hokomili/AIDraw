import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { planSpriteFrameDuration, spriteFrameDurationDraftError } from '../../src/common/sprite-frame-duration';

function fixture() {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const frame = sprite.frames[sprite.frameIds[0]];
  const draft = { frameId: frame.id, frameRevision: frame.revision, durationMs: frame.durationMs };
  return { document, sprite, frame, draft };
}
function apply(document: PixelDocument, operations: CanvasOperation[], expectedDocumentRevision?: number) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Frame duration', createdAt: nowIso(), operations, expectedDocumentRevision });
}

describe('frame duration drafts', () => {
  it.each([1, 60_000])('commits the %i ms boundary and exactly restores frame contents on Undo', (durationMs) => {
    const f = fixture(); const before = structuredClone(f.document);
    const plan = planSpriteFrameDuration(f.document, f.sprite.id, f.draft, durationMs);
    const result = apply(f.document, [plan.operation!], plan.expectedDocumentRevision);
    const changed = (result.document as PixelDocument).pixelAssets[f.sprite.id]; if (changed.type !== 'sprite') throw new Error('Expected sprite');
    expect(changed.frames[f.frame.id].durationMs).toBe(durationMs);
    expect(changed.frames[f.frame.id].name).toBe(f.frame.name);
    const undone = applyTransaction(result.document, result.inverse);
    const restored = (undone.document as PixelDocument).pixelAssets[f.sprite.id]; if (restored.type !== 'sprite') throw new Error('Expected sprite');
    expect(restored.frames[f.frame.id]).toMatchObject({ ...f.frame, revision: restored.frames[f.frame.id].revision, updatedAt: restored.frames[f.frame.id].updatedAt });
    expect(f.document).toEqual(before);
  });

  it('refuses an old open draft after another frame update', () => {
    const f = fixture();
    const changed = apply(f.document, [{ kind: 'pixel.frame.replace', spriteId: f.sprite.id, frame: { ...f.frame, durationMs: 250 }, expectedRevision: f.frame.revision }]).document as PixelDocument;
    const before = structuredClone(changed);
    expect(() => planSpriteFrameDuration(changed, f.sprite.id, f.draft, 400)).toThrow(/changed while its duration editor was open/);
    expect(changed).toEqual(before);
  });

  it('detects changed duration even when an asset replacement preserves the nested frame revision', () => {
    const f = fixture(); const next = structuredClone(f.sprite); next.frames[f.frame.id].durationMs = 250;
    const changed = apply(f.document, [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: f.sprite.revision }]).document as PixelDocument;
    const sprite = changed.pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(sprite.frames[f.frame.id].revision).toBe(f.draft.frameRevision);
    expect(() => planSpriteFrameDuration(changed, f.sprite.id, f.draft, 400)).toThrow(/changed while its duration editor was open/);
  });

  it('allows unrelated pixels edited while the dialog was open and binds the live revision at submission', () => {
    const f = fixture(); const cel = Object.values(f.sprite.cels)[0];
    const changed = apply(f.document, [{ kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: cel.id, changes: [{ x: 2, y: 3, index: 7 }], expectedRevision: cel.revision }]).document as PixelDocument;
    const plan = planSpriteFrameDuration(changed, f.sprite.id, f.draft, 400);
    expect(plan.expectedDocumentRevision).toBe(changed.revision);
    expect(() => apply(changed, [plan.operation!], plan.expectedDocumentRevision)).not.toThrow();
  });

  it('rejects a queued replacement race even when the nested frame revision still matches', () => {
    const f = fixture(); const plan = planSpriteFrameDuration(f.document, f.sprite.id, f.draft, 400);
    const next = structuredClone(f.sprite); next.frames[f.frame.id].durationMs = 250;
    const changed = apply(f.document, [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: f.sprite.revision }]).document as PixelDocument;
    const before = structuredClone(changed);
    expect(() => apply(changed, [plan.operation!], plan.expectedDocumentRevision)).toThrow(/Document revision changed/);
    expect(changed).toEqual(before);
  });

  it.each([0, 60_001, 1.5, NaN, Infinity])('refuses invalid duration %s without changing the document', (durationMs) => {
    const f = fixture(); const before = structuredClone(f.document);
    expect(() => planSpriteFrameDuration(f.document, f.sprite.id, f.draft, durationMs)).toThrow(/whole number/);
    expect(f.document).toEqual(before);
  });

  it('requires the exact active sprite and a current frame, and omits a no-change transaction', () => {
    const f = fixture();
    expect(planSpriteFrameDuration(f.document, f.sprite.id, f.draft, f.frame.durationMs).operation).toBeUndefined();
    expect(spriteFrameDurationDraftError(undefined, f.draft)).toMatch(/no longer available/);
    expect(() => planSpriteFrameDuration(f.document, f.sprite.id, { ...f.draft, frameId: 'missing' }, 400)).toThrow(/no longer available/);
    f.document.activeAssetId = 'other-sprite';
    expect(() => planSpriteFrameDuration(f.document, f.sprite.id, f.draft, 400)).toThrow(/active sprite changed/);
  });
});
