import { describe, expect, it } from 'vitest';
import {
  createPixelDocument,
  deletePixelAnimationTag,
  duplicatePixelFrame,
  pixelAnimationFrames,
  pixelAnimationSequence,
  pixelAnimationTagSpans,
  pixelAnimationTagsForFrame,
  pixelCelForFrame,
  pixelRawCelForFrame,
  readPixel,
  reorderPixelFrame,
  resolvePixelCel,
  setPixelCelLinked,
  setPixelFrameCelsLinked,
  setPixelFramePaletteOverride,
  upsertPixelAnimationTag,
  writePixels,
  type DuplicatedPixelFrame,
  type PixelSprite,
} from '@aidraw/core';

function spriteFixture(): PixelSprite {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return sprite;
}

function installFrame(sprite: PixelSprite, duplicate: DuplicatedPixelFrame): void {
  sprite.frames[duplicate.frame.id] = duplicate.frame;
  sprite.frameIds.splice(duplicate.index, 0, duplicate.frame.id);
  for (const cel of duplicate.cels) sprite.cels[cel.id] = cel;
}

function deterministicIds(...ids: string[]) {
  let index = 0;
  return () => ids[index++] ?? `generated-${index}`;
}

describe('pixel animation kernel', () => {
  it('duplicates hidden and locked pixel layers inside nested groups with independent resolved cels', () => {
    const sprite = spriteFixture();
    const layerId = sprite.layerIds[0];
    const layer = sprite.layers[layerId];
    const sourceFrameId = sprite.frameIds[0];
    sprite.frames[sourceFrameId].durationMs = 80;
    const sourceCel = pixelCelForFrame(sprite, layerId, sourceFrameId)!;
    writePixels(sourceCel, [{ x: 14, y: 12, index: 1 }]);
    sprite.layers.outer = { ...layer, id: 'outer', type: 'group', childIds: ['inner'], visible: false };
    sprite.layers.inner = { ...layer, id: 'inner', type: 'group', parentId: 'outer', childIds: [layerId], locked: true };
    layer.parentId = 'inner';
    sprite.layerIds = ['outer'];
    const before = structuredClone(sprite);
    const duplicate = duplicatePixelFrame(sprite, sourceFrameId, { actorId: 'human', timestamp: '2026-09-10T00:00:00.000Z' });
    expect(sprite).toEqual(before);
    expect(duplicate.frame.durationMs).toBe(80);
    expect(duplicate.cels).toHaveLength(1);
    const cel = duplicate.cels[0];
    expect(cel).toMatchObject({ layerId, frameId: duplicate.frame.id, chunks: sourceCel.chunks });
    expect(cel.id).not.toBe(sourceCel.id);
    expect(cel.linkedToCelId).toBeUndefined();
    writePixels(cel, [{ x: 14, y: 12, index: 2 }]);
    expect(readPixel(sourceCel, 14, 12)).toBe(1);
  });

  it('keeps disjoint, overlapping, nested, and identical tag ranges independent in stable order', () => {
    const sprite = spriteFixture();
    const sourceFrame = sprite.frames[sprite.frameIds[0]];
    sprite.frameIds = ['frame-1', 'frame-2', 'frame-3', 'frame-4', 'frame-5'];
    sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...structuredClone(sourceFrame), id, name: `Frame ${index + 1}`, durationMs: 80 + index * 10 }]));
    sprite.tags = [
      { id: 'disjoint', name: 'Shared', fromFrameId: 'frame-4', toFrameId: 'frame-5', direction: 'forward', color: '#ff6b7a' },
      { id: 'overlap', name: 'Shared', fromFrameId: 'frame-1', toFrameId: 'frame-3', direction: 'reverse', color: '#31a6a0' },
      { id: 'nested', name: 'Nested', fromFrameId: 'frame-2', toFrameId: 'frame-3', direction: 'ping-pong', color: '#8268dd' },
      { id: 'identical', name: 'Identical', fromFrameId: 'frame-2', toFrameId: 'frame-3', direction: 'forward', color: '#d27c36' },
    ];
    const before = JSON.stringify(sprite);

    expect(pixelAnimationTagSpans(sprite).map((span) => ({
      id: span.tag.id, order: span.order, fromIndex: span.fromIndex, toIndex: span.toIndex, frameCount: span.frameCount,
    }))).toEqual([
      { id: 'disjoint', order: 0, fromIndex: 3, toIndex: 4, frameCount: 2 },
      { id: 'overlap', order: 1, fromIndex: 0, toIndex: 2, frameCount: 3 },
      { id: 'nested', order: 2, fromIndex: 1, toIndex: 2, frameCount: 2 },
      { id: 'identical', order: 3, fromIndex: 1, toIndex: 2, frameCount: 2 },
    ]);
    expect(pixelAnimationTagsForFrame(sprite, 'frame-2').map((span) => span.tag.id)).toEqual(['overlap', 'nested', 'identical']);
    expect(pixelAnimationTagsForFrame(sprite, 'frame-4').map((span) => span.tag.id)).toEqual(['disjoint']);
    expect(pixelAnimationSequence(sprite, 'overlap')).toEqual(['frame-3', 'frame-2', 'frame-1']);
    expect(pixelAnimationSequence(sprite, 'nested')).toEqual(['frame-2', 'frame-3']);
    expect(pixelAnimationSequence(sprite, 'identical')).toEqual(['frame-2', 'frame-3']);
    const inserted = structuredClone(sprite);
    inserted.frameIds.splice(2, 0, 'frame-inserted');
    inserted.frames['frame-inserted'] = { ...structuredClone(sourceFrame), id: 'frame-inserted', name: 'Inserted frame' };
    expect(pixelAnimationFrames(inserted, 'overlap')).toEqual(['frame-1', 'frame-2', 'frame-inserted', 'frame-3']);
    expect(pixelAnimationTagsForFrame(inserted, 'frame-inserted').map((span) => span.tag.id)).toEqual(['overlap', 'nested', 'identical']);
    expect(() => pixelAnimationFrames(sprite, 'missing')).toThrow('Animation tag missing does not exist.');
    expect(() => pixelAnimationTagsForFrame(sprite, 'missing')).toThrow('Frame missing does not exist.');
    expect(JSON.stringify(sprite)).toBe(before);
  });

  it('duplicates resolved pixels and links or unlinks cels without losing indexed content', () => {
    const sprite = spriteFixture();
    const layerId = sprite.layerIds[0];
    const firstFrameId = sprite.frameIds[0];
    const firstCel = pixelCelForFrame(sprite, layerId, firstFrameId)!;
    writePixels(firstCel, [{ x: 3, y: 4, index: 5 }]);

    const duplicate = duplicatePixelFrame(sprite, firstFrameId, {
      actorId: 'agent-animation', timestamp: '2026-08-04T00:00:00.000Z', createId: deterministicIds('frame-two', 'cel-two'),
    });
    installFrame(sprite, duplicate);
    expect(readPixel(pixelCelForFrame(sprite, layerId, 'frame-two')!, 3, 4)).toBe(5);

    const linked = setPixelFrameCelsLinked(sprite, 'frame-two', true);
    const rawLinked = Object.values(linked.cels).find((cel) => cel.frameId === 'frame-two')!;
    expect(rawLinked.linkedToCelId).toBe(firstCel.id);
    expect(rawLinked.chunks).toEqual({});
    writePixels(linked.cels[firstCel.id], [{ x: 3, y: 4, index: 7 }]);
    expect(readPixel(pixelCelForFrame(linked, layerId, 'frame-two')!, 3, 4)).toBe(7);

    const unlinked = setPixelFrameCelsLinked(linked, 'frame-two', false);
    const rawUnlinked = Object.values(unlinked.cels).find((cel) => cel.frameId === 'frame-two')!;
    expect(rawUnlinked.linkedToCelId).toBeUndefined();
    writePixels(unlinked.cels[firstCel.id], [{ x: 3, y: 4, index: 2 }]);
    expect(readPixel(rawUnlinked, 3, 4)).toBe(7);
  });

  it('links or snapshots one layer/frame exposure without changing sibling cels', () => {
    const sprite = spriteFixture();
    const firstLayerId = sprite.layerIds[0];
    const firstFrameId = sprite.frameIds[0];
    const firstCel = pixelRawCelForFrame(sprite, firstLayerId, firstFrameId)!;
    const secondLayer = { ...structuredClone(sprite.layers[firstLayerId]), id: 'layer-two', name: 'Layer two' };
    const secondCel = { ...structuredClone(firstCel), id: 'cel-layer-two', name: 'Layer two · Frame 1', layerId: secondLayer.id };
    sprite.layers[secondLayer.id] = secondLayer;
    sprite.layerIds.push(secondLayer.id);
    sprite.cels[secondCel.id] = secondCel;
    writePixels(firstCel, [{ x: 1, y: 1, index: 3 }]);
    writePixels(secondCel, [{ x: 2, y: 2, index: 6 }]);
    const duplicate = duplicatePixelFrame(sprite, firstFrameId, { actorId: 'agent-animation', timestamp: '2026-08-04T00:00:00.000Z', createId: deterministicIds('frame-two', 'cel-one-two', 'cel-two-two') });
    installFrame(sprite, duplicate);

    const linked = setPixelCelLinked(sprite, firstLayerId, 'frame-two', true);
    expect(pixelRawCelForFrame(linked, firstLayerId, 'frame-two')).toMatchObject({ linkedToCelId: firstCel.id, chunks: {} });
    expect(pixelRawCelForFrame(linked, secondLayer.id, 'frame-two')).toEqual(pixelRawCelForFrame(sprite, secondLayer.id, 'frame-two'));
    expect(pixelRawCelForFrame(sprite, firstLayerId, 'frame-two')?.linkedToCelId).toBeUndefined();
    writePixels(linked.cels[firstCel.id], [{ x: 1, y: 1, index: 7 }]);
    expect(readPixel(pixelCelForFrame(linked, firstLayerId, 'frame-two')!, 1, 1)).toBe(7);
    expect(readPixel(pixelCelForFrame(linked, secondLayer.id, 'frame-two')!, 2, 2)).toBe(6);

    const unlinked = setPixelCelLinked(linked, firstLayerId, 'frame-two', false);
    expect(pixelRawCelForFrame(unlinked, firstLayerId, 'frame-two')?.linkedToCelId).toBeUndefined();
    writePixels(unlinked.cels[firstCel.id], [{ x: 1, y: 1, index: 2 }]);
    expect(readPixel(pixelCelForFrame(unlinked, firstLayerId, 'frame-two')!, 1, 1)).toBe(7);
    expect(() => setPixelCelLinked(sprite, firstLayerId, firstFrameId, true)).toThrow(/first frame/);
    expect(() => setPixelCelLinked(sprite, 'missing', firstFrameId, true)).toThrow(/does not exist/);
  });

  it('keeps tag ranges ordered when frames move and exposes the exact tagged sequence', () => {
    const sprite = spriteFixture();
    const first = sprite.frameIds[0];
    const duplicate = duplicatePixelFrame(sprite, first, {
      actorId: 'agent-animation', timestamp: '2026-08-04T00:00:00.000Z', createId: deterministicIds('frame-two', 'cel-two'),
    });
    installFrame(sprite, duplicate);
    const tagged = upsertPixelAnimationTag(sprite, { id: 'walk', name: ' Walk ', fromFrameId: first, toFrameId: 'frame-two', direction: 'ping-pong', color: '#31a6a0' });
    const moved = reorderPixelFrame(tagged, first, 1);
    expect(moved.frameIds).toEqual(['frame-two', first]);
    expect(moved.tags[0]).toMatchObject({ name: 'Walk', fromFrameId: 'frame-two', toFrameId: first });
    expect(pixelAnimationFrames(moved, 'walk')).toEqual(['frame-two', first]);
    expect(() => reorderPixelFrame(moved, first, 1)).toThrow(/edge/);
  });

  it('upserts and deletes tags and frame palettes without mutating the source sprite', () => {
    const sprite = spriteFixture();
    const frameId = sprite.frameIds[0];
    const tag = { id: 'idle', name: 'Idle', fromFrameId: frameId, toFrameId: frameId, direction: 'forward' as const, color: '#123456' };
    const tagged = upsertPixelAnimationTag(sprite, tag);
    const edited = upsertPixelAnimationTag(tagged, { ...tag, name: 'Idle blink', direction: 'reverse' });
    expect(sprite.tags).toHaveLength(0);
    expect(edited.tags).toEqual([{ ...tag, name: 'Idle blink', direction: 'reverse' }]);
    expect(deletePixelAnimationTag(edited, tag.id).tags).toEqual([]);

    const palette = [{ id: 'transparent', name: 'Transparent', color: '#00000000' }, { id: 'ink', name: 'Ink', color: '#123456' }];
    const overridden = setPixelFramePaletteOverride(sprite, frameId, palette);
    palette[1].color = '#ffffff';
    expect(overridden.paletteOverrides[frameId][1].color).toBe('#123456');
    expect(setPixelFramePaletteOverride(overridden, frameId).paletteOverrides[frameId]).toBeUndefined();
  });

  it('rejects malformed ranges, first-frame links, missing references, and link cycles', () => {
    const sprite = spriteFixture();
    const frameId = sprite.frameIds[0];
    expect(() => setPixelFrameCelsLinked(sprite, frameId, true)).toThrow(/first frame/);
    expect(() => upsertPixelAnimationTag(sprite, { id: 'bad', name: 'Bad', fromFrameId: 'missing', toFrameId: frameId, direction: 'forward', color: '#123456' })).toThrow(/range/);
    expect(() => setPixelFramePaletteOverride(sprite, 'missing', [])).toThrow(/does not exist/);
    const cel = Object.values(sprite.cels)[0];
    cel.linkedToCelId = cel.id;
    expect(resolvePixelCel(sprite, cel.id)).toBeUndefined();
  });
});
