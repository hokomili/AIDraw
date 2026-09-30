import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelTileset, nowIso, readPixel, type CanvasOperation, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { captureSpriteFrameRangeTiming, planSpriteFrameRangeTiming } from '../../src/common/sprite-frame-range-timing';

function fixture(count = 4) {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frames[sprite.frameIds[0]];
  const cel = Object.values(sprite.cels)[0];
  for (let index = 1; index < count; index += 1) {
    const id = createId('frame');
    sprite.frameIds.push(id); sprite.frames[id] = { ...first, id, name: `Frame ${index + 1}`, durationMs: 100 + index * 50 };
    const celId = createId('cel');
    sprite.cels[celId] = { ...cel, id: celId, frameId: id, chunks: {}, linkedToCelId: index === 1 ? cel.id : undefined };
  }
  sprite.tags = [{ id: 'walk', name: 'Walk', fromFrameId: sprite.frameIds[1], toFrameId: sprite.frameIds.at(-1)!, color: '#123456', direction: 'ping-pong' }];
  sprite.paletteOverrides[sprite.frameIds[1]] = structuredClone(document.palette);
  return { document, sprite, draft: captureSpriteFrameRangeTiming(sprite), cel };
}
function apply(document: PixelDocument, operation: CanvasOperation, expectedDocumentRevision?: number) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Range timing', createdAt: nowIso(), operations: [operation], expectedDocumentRevision });
}
function content(value: any): any {
  if (Array.isArray(value)) return value.map(content);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'revision' && key !== 'updatedAt').map(([key, entry]) => [key, content(entry)]));
}

describe('sprite frame range timing', () => {
  it.each([1, 60_000])('retimes only the inclusive range to %i ms with one exact-content Undo and Redo', (durationMs) => {
    const f = fixture(); const before = structuredClone(f.document);
    const plan = planSpriteFrameRangeTiming(f.document, f.draft, { fromIndex: 1, toIndex: 2, durationMs });
    expect(plan.changedFrameCount).toBe(2);
    const result = apply(f.document, plan.operation!, plan.expectedDocumentRevision);
    const changed = (result.document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite;
    expect(changed.frameIds.map((id) => changed.frames[id].durationMs)).toEqual([100, durationMs, durationMs, 250]);
    expect(changed.cels).toEqual(f.sprite.cels); expect(changed.paletteOverrides).toEqual(f.sprite.paletteOverrides);
    expect(changed.layers).toEqual(f.sprite.layers); expect(changed.tags).toEqual(f.sprite.tags);
    expect(changed.frameIds.map((id) => changed.frames[id].name)).toEqual(f.sprite.frameIds.map((id) => f.sprite.frames[id].name));
    const undone = applyTransaction(result.document, result.inverse);
    const restored = (undone.document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite;
    expect(content(restored)).toEqual(content(f.sprite));
    const redone = (applyTransaction(undone.document, undone.inverse).document as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite;
    expect(content(redone)).toEqual(content(changed));
    expect(f.document).toEqual(before);
  });

  it('covers more than 256 frames with one existing canonical operation and skips unchanged timing', () => {
    const f = fixture(300); const input = { fromIndex: 0, toIndex: 299, durationMs: 100 };
    const plan = planSpriteFrameRangeTiming(f.document, f.draft, input);
    expect(plan.changedFrameCount).toBe(299);
    const changed = apply(f.document, plan.operation!, plan.expectedDocumentRevision).document as PixelDocument;
    const sprite = changed.pixelAssets[f.sprite.id] as PixelSprite;
    expect(sprite.frameIds.every((id) => sprite.frames[id].durationMs === 100)).toBe(true);
    expect(planSpriteFrameRangeTiming(changed, captureSpriteFrameRangeTiming(sprite), input)).toMatchObject({ changedFrameCount: 0, operation: undefined });
  });

  it.each([{ fromIndex: -1 }, { fromIndex: 1.5 }, { toIndex: 4 }, { toIndex: -1 }, { durationMs: 0 }, { durationMs: 60_001 }, { durationMs: 1.5 }, { durationMs: NaN }])('refuses invalid input without changing the source: %j', (patch) => {
    const f = fixture(); const before = structuredClone(f.document);
    expect(() => planSpriteFrameRangeTiming(f.document, f.draft, { fromIndex: 0, toIndex: 3, durationMs: 200, ...patch })).toThrow(/Choose|Use/);
    expect(f.document).toEqual(before);
  });

  it.each(['order', 'insert', 'delete', 'timing'] as const)('refuses changed reviewed %s before mutation', (kind) => {
    const f = fixture(); const next = structuredClone(f.sprite);
    if (kind === 'order') next.frameIds.reverse();
    if (kind === 'insert') { const id = createId('frame'); next.frameIds.push(id); next.frames[id] = { ...next.frames[next.frameIds[0]], id }; }
    if (kind === 'delete') next.frameIds.pop();
    if (kind === 'timing') next.frames[next.frameIds[1]].durationMs = 500;
    const changed = { ...f.document, pixelAssets: { ...f.document.pixelAssets, [f.sprite.id]: next } };
    expect(() => planSpriteFrameRangeTiming(changed, f.draft, { fromIndex: 1, toIndex: 2, durationMs: 200 })).toThrow(/changed/);
  });

  it('preserves newer artwork, frame names and timing outside the range, then refuses a queued race', () => {
    const f = fixture();
    const painted = apply(f.document, { kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: f.cel.id, changes: [{ x: 1, y: 1, index: 7 }], expectedRevision: f.cel.revision }).document as PixelDocument;
    const sprite = painted.pixelAssets[f.sprite.id] as PixelSprite;
    const changed = structuredClone(sprite); changed.frames[changed.frameIds[0]].durationMs = 450; changed.frames[changed.frameIds[1]].name = 'Agent name';
    const latest = apply(painted, { kind: 'pixel.asset.replace', asset: changed, expectedRevision: sprite.revision }).document as PixelDocument;
    const plan = planSpriteFrameRangeTiming(latest, f.draft, { fromIndex: 1, toIndex: 2, durationMs: 333 });
    const result = apply(latest, plan.operation!, plan.expectedDocumentRevision).document as PixelDocument;
    const resultSprite = result.pixelAssets[f.sprite.id] as PixelSprite;
    expect(readPixel(resultSprite.cels[f.cel.id], 1, 1)).toBe(7);
    expect(resultSprite.frames[resultSprite.frameIds[0]].durationMs).toBe(450);
    expect(resultSprite.frames[resultSprite.frameIds[1]].name).toBe('Agent name');
    expect(() => apply(result, plan.operation!, plan.expectedDocumentRevision)).toThrow(/Document revision changed/);
  });

  it('requires the exact active sprite and refuses another active asset, including its tileset', () => {
    const f = fixture(); const tileset = createPixelTileset('Tiles', f.sprite.id);
    f.document.pixelAssets[tileset.id] = tileset; f.document.activeAssetId = tileset.id;
    expect(() => planSpriteFrameRangeTiming(f.document, f.draft, { fromIndex: 0, toIndex: 3, durationMs: 200 })).toThrow(/active sprite changed/);
    f.document.activeAssetId = 'missing';
    expect(() => planSpriteFrameRangeTiming(f.document, f.draft, { fromIndex: 0, toIndex: 3, durationMs: 200 })).toThrow(/active sprite changed/);
  });
});
