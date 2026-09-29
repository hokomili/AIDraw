import { describe, expect, it } from 'vitest';
import { createIllustrationDocument, createPixelDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, writePixels, type ShapeObject } from '@aidraw/core';
import { decompressFrames, parseGIF } from 'gifuct-js';
import UPNG from 'upng-js';
import { exportDocument } from '../../src/main/export-document';
import { decodeApng } from '../../src/main/apng';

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
function encodedGifDelays(bytes: Uint8Array) { return parseGIF(Uint8Array.from(bytes).buffer).frames.flatMap((frame) => 'gce' in frame ? [frame.gce.delay * 10] : []); }

describe('GIF export fidelity feedback', () => {
  it.each([1, 17])('reports the encoded rounding of a %s ms sprite frame and retains APNG timing', async (durationMs) => {
    const { document, sprite, cel } = pixelFixture(1);
    sprite.frames[sprite.frameIds[0]].durationMs = durationMs;
    const gif = await exportDocument(document, 'gif');
    expect(encodedGifDelays(gif.data)).toEqual([durationMs === 1 ? 0 : 20]);
    expect(gif.report.warnings).toContainEqual(expect.stringMatching(/GIF rounded 1 frame delay.*10 ms/));
    if (durationMs === 1) expect(gif.report.warnings.join(' ')).toMatch(/0 ms.*viewers/);
    // UPNG emits a static PNG for one frame; use a real animation for timing.
    sprite.frameIds.push('apng-control');
    sprite.frames['apng-control'] = { ...sprite.frames[sprite.frameIds[0]], id: 'apng-control', durationMs: 100 };
    sprite.cels['apng-control-cel'] = { ...structuredClone(cel), id: 'apng-control-cel', frameId: 'apng-control', chunks: {} };
    writePixels(sprite.cels['apng-control-cel'], [{ x: 0, y: 0, index: 2 }]);
    const apng = await exportDocument(document, 'apng');
    expect(UPNG.decode(Uint8Array.from(apng.data).buffer).frames.map((frame) => frame.delay)).toEqual([durationMs, 100]);
    expect(apng.report.warnings).not.toContainEqual(expect.stringMatching(/GIF/));
    expect(sprite.frames[sprite.frameIds[0]].durationMs).toBe(durationMs);
  });

  it('reports illustration sample rounding alongside its existing rasterization message', async () => {
    const document = illustrationFixture(); document.animation.framesPerSecond = 24;
    const gif = await exportDocument(document, 'gif');
    expect(encodedGifDelays(gif.data)).toEqual([40, 40, 20]);
    expect(gif.report.warnings[0]).toMatch(/Rasterized 3 illustration frames/);
    expect(gif.report.warnings).toContainEqual(expect.stringMatching(/GIF rounded 3 frame delays.*10 ms/));
  });

  it.each(['sprite', 'illustration'] as const)('reports the quantized %s color and opacity limitations', async (kind) => {
    const document = kind === 'sprite' ? pixelFixture().document : illustrationFixture();
    const gif = await exportDocument(document, 'gif');
    expect(gif.report.warnings).toContainEqual(expect.stringMatching(/GIF.*quantiz.*partial opacity.*APNG/));
  });

  it('keeps exact eligible tag output free of unrelated rounding and quantization warnings', async () => {
    const { document, sprite, cel } = pixelFixture(1);
    sprite.frames[sprite.frameIds[0]].durationMs = 17;
    sprite.frameIds.push('exact-frame');
    sprite.frames['exact-frame'] = { ...sprite.frames[sprite.frameIds[0]], id: 'exact-frame', durationMs: 120 };
    sprite.cels['exact-cel'] = { ...structuredClone(cel), id: 'exact-cel', frameId: 'exact-frame' };
    sprite.tags = [{ id: 'exact', name: 'Exact', fromFrameId: 'exact-frame', toFrameId: 'exact-frame', direction: 'forward', color: '#ff0000' }];
    const gif = await exportDocument(document, 'gif', { animationTagId: 'exact' });
    expect(encodedGifDelays(gif.data)).toEqual([120]);
    expect(gif.report.warnings).toEqual(['Exported animation tag “Exact” using forward playback.']);
  });
});

describe('illustration exported playback timing', () => {
  it.each(['once', 'loop', 'ping-pong'] as const)('encodes the authored APNG %s repeat count with valid chunk integrity', async (playback) => {
    const document = illustrationFixture(); document.animation = { ...document.animation, durationMs: 200, playback };
    const before = structuredClone(document);
    const artifact = await exportDocument(document, 'apng');
    const decoded = UPNG.decode(Uint8Array.from(artifact.data).buffer);
    expect(decoded.tabs.acTL?.num_plays).toBe(playback === 'once' ? 1 : 0);
    expect(decodeApng(artifact.data)?.frames).toHaveLength(playback === 'ping-pong' ? 4 : 2);
    expect(document).toEqual(before);
  });

  it('retains a valid static PNG when a once animation needs only one sample', async () => {
    const document = illustrationFixture();
    const artifact = await exportDocument(document, 'apng');
    const decoded = UPNG.decode(Uint8Array.from(artifact.data).buffer);
    expect(decoded.tabs.acTL).toBeUndefined();
    expect(decodeApng(artifact.data)).toBeUndefined();
    expect(Array.from(new Uint8Array(UPNG.toRGBA8(decoded)[0]))).toEqual([255, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
  });

  it.each(['once', 'loop'] as const)('retains the authored %s duration at 120 fps', async (playback) => {
    const document = illustrationFixture();
    document.animation = { ...document.animation, durationMs: 25, framesPerSecond: 120, playback };
    const before = structuredClone(document);
    const apng = UPNG.decode(Uint8Array.from((await exportDocument(document, 'apng')).data).buffer);
    expect(apng.frames.map((frame) => frame.delay)).toEqual([8, 9, 8]);
    expect(document).toEqual(before);
  });

  it('exports the turnaround pose and complete ping-pong period in APNG and GIF', async () => {
    const document = illustrationFixture();
    document.artboard = { ...document.artboard, width: 4, background: null };
    document.animation = { ...document.animation, durationMs: 200, framesPerSecond: 10, playback: 'ping-pong' };
    document.animation.keyframeIds.push('end');
    document.animation.keyframes.end = { ...document.animation.keyframes.start, id: 'end', timeMs: 200, transform: { ...IDENTITY_TRANSFORM, x: 2 } };
    const before = structuredClone(document);
    const apng = UPNG.decode(Uint8Array.from((await exportDocument(document, 'apng')).data).buffer);
    const gif = decode((await exportDocument(document, 'gif')).data);
    const expected = [0, 1, 2, 1].map((x) => {
      const pixels = Array(16).fill(0); pixels.splice(x * 4, 4, 255, 0, 0, 255); return pixels;
    });
    expect(apng.frames.map((frame) => frame.delay)).toEqual([100, 100, 100, 100]);
    expect(gif.map((frame) => frame.delay)).toEqual([100, 100, 100, 100]);
    expect(UPNG.toRGBA8(apng).map((frame) => Array.from(new Uint8Array(frame)))).toEqual(expected);
    expect(gif.map((frame) => Array.from(frame.patch))).toEqual(expected);
    expect(document).toEqual(before);
  });
});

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
