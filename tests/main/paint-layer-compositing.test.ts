import { describe, expect, it } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, type RasterStroke, type ShapeObject } from '@aidraw/core';
import { materializePaintTiles } from '../../src/main/persistence';
import { renderIllustration, renderIllustrationRegion } from '../../src/main/render-document';

describe('paint erasure stays inside its layer', () => {
  it.each([null, '#fffdf7'])('preserves lower artwork before cache creation and through appended erasure (%s background)', async (background) => {
    const document = createIllustrationDocument('Layered eraser');
    document.artboard = { ...document.artboard, width: 32, height: 32, background };
    const vector = Object.values(document.layers).find((layer) => layer.type === 'vector')!;
    const paint = Object.values(document.layers).find((layer) => layer.type === 'paint')!;
    if (vector.type !== 'vector' || paint.type !== 'paint') throw new Error('Expected layers');
    const rectangle: ShapeObject = { id: 'red-underlay', name: 'Red underlay', layerId: vector.id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM, x: 2, y: 2 }, type: 'shape', shape: 'rectangle', width: 28, height: 28, fill: { kind: 'solid', color: '#ff0000' }, stroke: { paint: { kind: 'none' }, width: 1, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
    document.objects[rectangle.id] = rectangle; vector.objectIds = [rectangle.id];
    document.layerIds = [vector.id, paint.id];
    const stroke = (id: string, x: number, size: number, mode: RasterStroke['mode']): RasterStroke => ({ id, actorId: HUMAN_ACTOR.id, points: [{ x, y: 16, pressure: 1 }], color: '#0000ff', size, opacity: 1, hardness: 1, flow: 1, mode, preset: mode === 'erase' ? 'eraser' : 'hard-round' });
    paint.strokes = [stroke('blue', 16, 24, 'paint'), stroke('erase-center', 16, 8, 'erase')];
    const originalObjects = structuredClone(document.objects);
    const originalStrokes = structuredClone(paint.strokes);
    const render = async () => {
      const full = await renderIllustration(document);
      const region = { x: 7, y: 7, width: 18, height: 18 };
      const regional = await renderIllustrationRegion(document, region);
      expect(Buffer.from(regional.getContext('2d').getImageData(0, 0, 18, 18).data).equals(Buffer.from(full.getContext('2d').getImageData(7, 7, 18, 18).data))).toBe(true);
      return full.getContext('2d').getImageData(0, 0, 32, 32).data;
    };
    const sample = (data: Uint8ClampedArray, x: number, y: number) => [...data.slice((y * 32 + x) * 4, (y * 32 + x) * 4 + 4)];
    const before = await render();
    expect(sample(before, 16, 16)).toEqual([255, 0, 0, 255]);
    expect(sample(before, 8, 16)).toEqual([0, 0, 255, 255]);
    materializePaintTiles(document);
    expect(Buffer.from(await render()).equals(Buffer.from(before))).toBe(true);
    expect(document.objects).toEqual(originalObjects); expect(paint.strokes).toEqual(originalStrokes);

    paint.strokes.push(stroke('erase-cache-tail', 8, 6, 'erase'));
    const withTail = await render();
    expect(sample(withTail, 8, 16)).toEqual([255, 0, 0, 255]);
    materializePaintTiles(document);
    expect(Buffer.from(await render()).equals(Buffer.from(withTail))).toBe(true);

    const assetId = Object.values(paint.tileAssetIds)[0];
    document.assets[assetId].data = 'invalid-png';
    document.assets[assetId].sha256 = 'f'.repeat(64);
    expect(Buffer.from(await render()).equals(Buffer.from(withTail))).toBe(true);
    expect(document.objects).toEqual(originalObjects);
  });
});
