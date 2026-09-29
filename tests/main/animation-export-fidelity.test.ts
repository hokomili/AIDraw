import { describe, expect, it } from 'vitest';
import { createIllustrationDocument, createPixelDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, writePixels, type ShapeObject } from '@aidraw/core';
import { decompressFrames, parseGIF } from 'gifuct-js';
import { exportDocument } from '../../src/main/export-document';

function pixelFixture(opacity = 0.75, transparent = false) {
  const document = createPixelDocument('sprite', 'GIF palette ownership');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  sprite.width = 3; sprite.height = 1;
  sprite.layers[sprite.layerIds[0]].opacity = opacity;
  document.palette[1].color = '#ff0000'; document.palette[2].color = '#00ff00';
  const cel = Object.values(sprite.cels)[0];
  writePixels(cel, [{ x: 0, y: 0, index: 1 }, { x: 1, y: 0, index: 2 }, { x: 2, y: 0, index: transparent ? 0 : 1 }]);
  return { document, sprite, cel };
}

function illustrationFixture() {
  const document = createIllustrationDocument('Opaque GIF');
  document.artboard = { ...document.artboard, width: 3, height: 1, background: '#ffffff' };
  document.animation = { ...document.animation, durationMs: 100, framesPerSecond: 10, playback: 'once' };
  const layer = document.layerIds.map((id) => document.layers[id]).find((entry) => entry.type === 'vector')!;
  if (layer.type !== 'vector') throw new Error('Expected vector layer');
  const timestamp = nowIso();
  const shape: ShapeObject = { id: 'red', revision: 0, name: 'Red', createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, layerId: layer.id, type: 'shape', shape: 'rectangle', width: 1, height: 1, transform: { ...IDENTITY_TRANSFORM }, visible: true, locked: false, opacity: 1, blendMode: 'normal', fill: { kind: 'solid', color: '#ff0000' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects[shape.id] = shape; layer.objectIds.push(shape.id);
  document.animation.keyframeIds = ['start'];
  document.animation.keyframes = { start: { id: 'start', revision: 0, name: 'Start', createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, objectId: shape.id, timeMs: 0, transform: { ...IDENTITY_TRANSFORM }, opacity: 1, visible: true, easing: 'linear' } };
  return document;
}

function decode(bytes: Uint8Array) { return decompressFrames(parseGIF(Uint8Array.from(bytes).buffer), true); }

describe('GIF quantized palette transparency', () => {
  it('retains every visible quantized sprite color when the palette has no transparent entry', async () => {
    const { document } = pixelFixture(); const before = structuredClone(document);
    const frames = decode((await exportDocument(document, 'gif')).data);
    expect(Array.from(frames[0].patch)).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 255, 0, 0, 255]);
    expect(frames[0].disposalType).toBe(2);
    expect(document).toEqual(before);
  });

  it('retains an opaque illustration background and shape without making one color transparent', async () => {
    const document = illustrationFixture(); const before = structuredClone(document);
    const frames = decode((await exportDocument(document, 'gif')).data);
    expect(Array.from(frames[0].patch)).toEqual([255, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
    expect(frames[0].disposalType).toBe(2);
    expect(document).toEqual(before);
  });

  it.each([0.75, 1])('retains transparent pixels and visible colors at layer opacity %s', async (opacity) => {
    const { document } = pixelFixture(opacity, true);
    const frames = decode((await exportDocument(document, 'gif')).data);
    expect(Array.from(frames[0].patch)).toEqual([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0]);
    expect(frames[0].disposalType).toBe(2);
  });

  it('uses each local palette transparency flag while retaining full-frame disposal', async () => {
    const { document, sprite, cel } = pixelFixture();
    sprite.frameIds.push('transparent-frame');
    sprite.frames['transparent-frame'] = { ...sprite.frames[sprite.frameIds[0]], id: 'transparent-frame', durationMs: 140 };
    sprite.cels['transparent-cel'] = { ...structuredClone(cel), id: 'transparent-cel', frameId: 'transparent-frame', chunks: {} };
    writePixels(sprite.cels['transparent-cel'], [{ x: 1, y: 0, index: 2 }]);
    const frames = decode((await exportDocument(document, 'gif')).data);
    expect(frames.map((frame) => Array.from(frame.patch).filter((_, index) => index % 4 === 3))).toEqual([[255, 255, 255], [0, 255, 0]]);
    expect(frames.map((frame) => frame.disposalType)).toEqual([2, 2]);
    expect(frames.map((frame) => frame.delay)).toEqual([100, 140]);
  });
});
