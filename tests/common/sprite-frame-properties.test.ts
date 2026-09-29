import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, readPixel, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { planSpriteFrameProperties } from '../../src/common/sprite-frame-properties';

function fixture() {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const frame = sprite.frames[sprite.frameIds[0]];
  const draft = { frameId: frame.id, frameRevision: frame.revision, durationMs: frame.durationMs, name: frame.name };
  return { document, sprite, frame, draft };
}
function apply(document: PixelDocument, operations: CanvasOperation[], expectedDocumentRevision?: number) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Frame properties', createdAt: nowIso(), operations, expectedDocumentRevision });
}

describe('confirmed frame properties', () => {
  it.each([1, 60_000])('changes name and %i ms timing in one transaction with exact content Undo', (durationMs) => {
    const f = fixture(); const before = structuredClone(f.document);
    const plan = planSpriteFrameProperties(f.document, f.sprite.id, f.draft, { name: '  呼吸 ✨  ', durationMs });
    const result = apply(f.document, [plan.operation!], plan.expectedDocumentRevision);
    const changed = (result.document as PixelDocument).pixelAssets[f.sprite.id]; if (changed.type !== 'sprite') throw new Error('Expected sprite');
    expect(changed.frames[f.frame.id]).toMatchObject({ name: '呼吸 ✨', durationMs });
    expect(changed.frameIds).toEqual(f.sprite.frameIds); expect(changed.cels).toEqual(f.sprite.cels);
    const restored = (applyTransaction(result.document, result.inverse).document as PixelDocument).pixelAssets[f.sprite.id]; if (restored.type !== 'sprite') throw new Error('Expected sprite');
    expect(restored.frames[f.frame.id]).toEqual({ ...f.frame, revision: restored.frames[f.frame.id].revision, updatedAt: restored.frames[f.frame.id].updatedAt });
    expect(f.document).toEqual(before);
  });

  it.each([{ name: '' }, { name: '   ' }, { name: 'x'.repeat(201) }, { durationMs: 0 }, { durationMs: 60_001 }, { durationMs: 1.5 }, { durationMs: NaN }])('refuses invalid values without changing the source: %j', (patch) => {
    const f = fixture(); const before = structuredClone(f.document);
    expect(() => planSpriteFrameProperties(f.document, f.sprite.id, f.draft, { name: 'Run', durationMs: 200, ...patch })).toThrow(/Use a/);
    expect(f.document).toEqual(before);
  });

  it.each([{ name: 'Agent rename' }, { durationMs: 250 }])('detects a whole-asset edit that retained the nested frame revision: %j', (patch) => {
    const f = fixture(); const asset = structuredClone(f.sprite); Object.assign(asset.frames[f.frame.id], patch);
    const changed = apply(f.document, [{ kind: 'pixel.asset.replace', asset, expectedRevision: f.sprite.revision }]).document as PixelDocument;
    const sprite = changed.pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(sprite.frames[f.frame.id].revision).toBe(f.draft.frameRevision);
    expect(() => planSpriteFrameProperties(changed, f.sprite.id, f.draft, { name: 'Human rename', durationMs: 400 })).toThrow(/changed while its editor was open/);
  });

  it('admits unrelated artwork then rejects a later queued document race', () => {
    const f = fixture(); const cel = Object.values(f.sprite.cels)[0];
    const changed = apply(f.document, [{ kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: cel.id, changes: [{ x: 2, y: 3, index: 7 }], expectedRevision: cel.revision }]).document as PixelDocument;
    const plan = planSpriteFrameProperties(changed, f.sprite.id, f.draft, { name: 'Run', durationMs: 200 });
    const result = apply(changed, [plan.operation!], plan.expectedDocumentRevision);
    const sprite = (result.document as PixelDocument).pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(readPixel(sprite.cels[cel.id], 2, 3)).toBe(7);
    expect(() => apply(result.document as PixelDocument, [plan.operation!], plan.expectedDocumentRevision)).toThrow(/Document revision changed/);
  });

  it('allows either field alone, admits the maximum name, and suppresses unchanged history', () => {
    const f = fixture();
    expect(planSpriteFrameProperties(f.document, f.sprite.id, f.draft, f.frame).operation).toBeUndefined();
    expect(planSpriteFrameProperties(f.document, f.sprite.id, f.draft, { name: ` ${f.frame.name} `, durationMs: f.frame.durationMs }).operation).toBeUndefined();
    const named = planSpriteFrameProperties(f.document, f.sprite.id, f.draft, { name: 'x'.repeat(200), durationMs: f.frame.durationMs });
    expect(named.operation).toMatchObject({ frame: { name: 'x'.repeat(200), durationMs: f.frame.durationMs } });
    const timed = planSpriteFrameProperties(f.document, f.sprite.id, f.draft, { name: f.frame.name, durationMs: 201 });
    expect(timed.operation).toMatchObject({ frame: { name: f.frame.name, durationMs: 201 } });
  });

  it('requires the reviewed revision, exact available frame and active sprite', () => {
    const f = fixture();
    expect(() => planSpriteFrameProperties(f.document, f.sprite.id, { ...f.draft, frameRevision: -1 }, f.frame)).toThrow(/changed while/);
    expect(() => planSpriteFrameProperties(f.document, f.sprite.id, { ...f.draft, frameId: 'missing' }, f.frame)).toThrow(/no longer available/);
    f.document.activeAssetId = 'other';
    expect(() => planSpriteFrameProperties(f.document, f.sprite.id, f.draft, f.frame)).toThrow(/active sprite changed/);
  });
});
