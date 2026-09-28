import {
  HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, nowIso, pixelCelForFrame,
  readPixel, setPixelFrameCelsLinked, writePixels, type CanvasOperation, type PixelDocument, type PixelLayer,
} from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { planSpriteFrameCelLink, spriteFrameCelLinkBlockReason } from '../../src/common/sprite-frame-cel-link';

function fixture() {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const layer = sprite.layers[sprite.layerIds[0]];
  const group: PixelLayer = { ...layer, id: 'group', name: 'Group', type: 'group', childIds: [layer.id] };
  layer.parentId = group.id; sprite.layers[group.id] = group;
  const otherLayer: PixelLayer = { ...layer, id: 'other-layer', name: 'Other pixels', parentId: undefined };
  sprite.layers[otherLayer.id] = otherLayer; sprite.layerIds = [group.id, otherLayer.id];
  const source = pixelCelForFrame(sprite, layer.id, sprite.frameIds[0])!;
  writePixels(source, [{ x: 2, y: 3, index: 5 }]);
  const otherCel = { ...structuredClone(source), id: 'other-source', layerId: otherLayer.id };
  sprite.cels[otherCel.id] = otherCel; writePixels(otherCel, [{ x: 2, y: 3, index: 7 }]);
  const duplicate = duplicatePixelFrame(sprite, sprite.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
  sprite.frameIds.push(duplicate.frame.id); sprite.frames[duplicate.frame.id] = duplicate.frame;
  for (const cel of duplicate.cels) sprite.cels[cel.id] = cel;
  writePixels(pixelCelForFrame(sprite, layer.id, duplicate.frame.id)!, [{ x: 2, y: 3, index: 9 }]);
  writePixels(pixelCelForFrame(sprite, otherLayer.id, duplicate.frame.id)!, [{ x: 2, y: 3, index: 11 }]);
  return { document, sprite, group, layer, otherLayer, frameId: duplicate.frame.id };
}

function apply(document: PixelDocument, operations: CanvasOperation[]) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Frame cels', createdAt: nowIso(), operations });
}

describe('whole-frame human cel linking', () => {
  it.each(['locked-leaf', 'hidden-leaf', 'locked-parent', 'hidden-parent', 'missing-parent', 'detached', 'cycle'] as const)('refuses every cel atomically for %s ancestry', (condition) => {
    const f = fixture();
    if (condition === 'locked-leaf') f.layer.locked = true;
    if (condition === 'hidden-leaf') f.layer.visible = false;
    if (condition === 'locked-parent') f.group.locked = true;
    if (condition === 'hidden-parent') f.group.visible = false;
    if (condition === 'missing-parent') f.layer.parentId = 'missing';
    if (condition === 'detached') f.sprite.layerIds = [f.otherLayer.id];
    if (condition === 'cycle') { f.group.parentId = f.group.id; f.group.childIds!.push(f.group.id); }
    const before = structuredClone(f.document);
    expect(spriteFrameCelLinkBlockReason(f.sprite, f.frameId, true)).toMatch(/every affected pixel layer/);
    expect(() => planSpriteFrameCelLink(f.sprite, f.frameId, true)).toThrow(/every affected pixel layer/);
    expect(f.document).toEqual(before);
    expect(readPixel(pixelCelForFrame(f.sprite, f.otherLayer.id, f.frameId)!, 2, 3)).toBe(11);
  });

  it('protects unlinking as well and leaves the graph intact', () => {
    const f = fixture(); const linked = setPixelFrameCelsLinked(f.sprite, f.frameId, true);
    linked.layers[f.group.id].locked = true;
    const before = structuredClone(linked);
    expect(() => planSpriteFrameCelLink(linked, f.frameId, false)).toThrow(/every affected pixel layer/);
    expect(linked).toEqual(before);
  });

  it('links all writable cels in one undoable operation and snapshots exact resolved pixels on unlink', () => {
    const f = fixture();
    expect(spriteFrameCelLinkBlockReason(f.sprite, f.frameId, true)).toBeUndefined();
    const operation = planSpriteFrameCelLink(f.sprite, f.frameId, true);
    const result = apply(f.document, [operation]);
    const document = result.document as PixelDocument;
    const sprite = document.pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(readPixel(pixelCelForFrame(sprite, f.layer.id, f.frameId)!, 2, 3)).toBe(5);
    expect(readPixel(pixelCelForFrame(sprite, f.otherLayer.id, f.frameId)!, 2, 3)).toBe(7);
    const undone = applyTransaction(result.document, result.inverse);
    expect((undone.document as PixelDocument).pixelAssets[f.sprite.id]).toMatchObject({ cels: f.sprite.cels });
    const redone = applyTransaction(undone.document, undone.inverse);
    expect((redone.document as PixelDocument).pixelAssets[f.sprite.id]).toMatchObject({ cels: sprite.cels });
    const unlinked = apply(document, [planSpriteFrameCelLink(sprite, f.frameId, false)]).document as PixelDocument;
    const unlinkedSprite = unlinked.pixelAssets[f.sprite.id]; if (unlinkedSprite.type !== 'sprite') throw new Error('Expected sprite');
    for (const [layerId, index] of [[f.layer.id, 5], [f.otherLayer.id, 7]] as const) {
      const cel = pixelCelForFrame(unlinkedSprite, layerId, f.frameId)!;
      expect(cel.linkedToCelId).toBeUndefined(); expect(readPixel(cel, 2, 3)).toBe(index);
    }
  });

  it.each(['lock', 'hide'] as const)('rejects a queued whole-frame operation after a parent %s', (change) => {
    const f = fixture(); const operation = planSpriteFrameCelLink(f.sprite, f.frameId, true);
    const changed = structuredClone(f.sprite);
    if (change === 'lock') changed.layers[f.group.id].locked = true; else changed.layers[f.group.id].visible = false;
    const intervening = apply(f.document, [{ kind: 'pixel.asset.replace', asset: changed, expectedRevision: f.sprite.revision }]).document as PixelDocument;
    const before = structuredClone(intervening);
    expect(() => apply(intervening, [operation])).toThrow('Revision conflict for Sprite 1');
    expect(intervening).toEqual(before);
  });

  it('explains unavailable frame/first-frame/empty cases without creating a no-op transaction', () => {
    const f = fixture();
    expect(() => planSpriteFrameCelLink(f.sprite, 'missing', false)).toThrow(/no longer available/);
    expect(() => planSpriteFrameCelLink(f.sprite, f.sprite.frameIds[0], true)).toThrow(/first frame/);
    f.sprite.cels = {};
    expect(() => planSpriteFrameCelLink(f.sprite, f.frameId, false)).toThrow(/no cel exposures/);
  });
});
