import { describe, expect, it } from 'vitest';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, type ShapeObject, type Transform } from '@aidraw/core';
import { illustrationToSvg } from '../../src/main/export-document';
import { importEditableSvg } from '../../src/main/svg-import';
import { renderIllustration } from '../../src/main/render-document';

describe('SVG export canonical affine geometry', () => {
  it.each<Pick<Transform, 'rotation' | 'scaleX' | 'scaleY' | 'skewX' | 'skewY'>>([
    { rotation: 31, scaleX: -1.5, scaleY: 0.75, skewX: 7, skewY: 3 },
    { rotation: 0, scaleX: 0.7, scaleY: 1.8, skewX: 8, skewY: -3 },
    { rotation: -20, scaleX: 1, scaleY: -1, skewX: -9, skewY: 12 },
    { rotation: 31, scaleX: -1.5, scaleY: 0.75, skewX: 0, skewY: 0 },
  ])('preserves every native-rendered pixel for %j', async (value) => {
    const document = createIllustrationDocument('Skewed SVG geometry');
    document.artboard = { ...document.artboard, width: 240, height: 180, background: null };
    const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!;
    if (layer.type !== 'vector') throw new Error('Expected vector layer');
    const object: ShapeObject = {
      id: 'transformed', name: 'Transformed', layerId: layer.id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id,
      visible: true, locked: false, opacity: 0.75, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM, x: 130, y: 90, ...value },
      type: 'shape', shape: 'rectangle', width: 60, height: 30, cornerRadius: 0, fill: { kind: 'solid', color: '#167ac6' },
      stroke: { paint: { kind: 'solid', color: '#dd3311' }, width: 3, opacity: 0.8, lineCap: 'round', lineJoin: 'round', dash: [] },
    };
    document.objects[object.id] = object; layer.objectIds = [object.id];
    const before = structuredClone(document);
    const imported = importEditableSvg(illustrationToSvg(document), 'Round trip').document;
    const originalCanvas = await renderIllustration(document); const importedCanvas = await renderIllustration(imported);
    const original = Buffer.from(originalCanvas.getContext('2d').getImageData(0, 0, 240, 180).data);
    const actual = Buffer.from(importedCanvas.getContext('2d').getImageData(0, 0, 240, 180).data);
    expect(actual.equals(original)).toBe(true);
    expect(document).toEqual(before);
    originalCanvas.width = 1; originalCanvas.height = 1; importedCanvas.width = 1; importedCanvas.height = 1;

    const opaque = structuredClone(document); const solid = opaque.objects[object.id];
    if (solid.type !== 'shape') throw new Error('Expected shape');
    solid.opacity = 1; solid.stroke.opacity = 1;
    const expectedCanvas = await renderIllustration(opaque);
    const external = createCanvas(240, 180);
    external.getContext('2d').drawImage(await loadImage(Buffer.from(illustrationToSvg(opaque))), 0, 0);
    expect(Buffer.from(external.getContext('2d').getImageData(0, 0, 240, 180).data).equals(Buffer.from(expectedCanvas.getContext('2d').getImageData(0, 0, 240, 180).data))).toBe(true);
    external.width = 1; external.height = 1; expectedCanvas.width = 1; expectedCanvas.height = 1;
  });
});
