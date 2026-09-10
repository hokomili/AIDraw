import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPsd } from 'ag-psd';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, type IllustrationLayer, type ShapeObject } from '@aidraw/core';
import { MAX_PSD_LAYER_RECORDS } from '@common/psd-limits';
import { exportDocument } from '@main/export-document';
import { importDocument } from '@main/import-document';
import * as renderer from '@main/render-document';

describe('PSD illustration background fidelity', () => {
  it.each([
    { background: '#ffffff', rgba: [255, 255, 255, 255], artwork: false },
    { background: '#12345680', rgba: [18, 52, 86, 128], artwork: false },
    { background: '#ffffff', rgba: [255, 255, 255, 255], artwork: true },
    { background: '#12345680', rgba: [18, 52, 86, 128], artwork: true },
    { background: null, rgba: [0, 0, 0, 0], artwork: true },
  ])('retains every pixel over two editable cycles for %j', async ({ background, rgba, artwork }) => {
    const document = createIllustrationDocument('PSD background');
    document.artboard = { ...document.artboard, width: 16, height: 16, background };
    if (artwork) {
      const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!;
      if (layer.type !== 'vector') throw new Error('Expected vector layer');
      const timestamp = nowIso();
      const object: ShapeObject = {
        id: 'red-square', name: 'Red square', layerId: layer.id, revision: 0,
        createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id,
        visible: true, locked: false, opacity: 1, blendMode: 'normal',
        transform: { ...IDENTITY_TRANSFORM, x: 4, y: 4 },
        type: 'shape', shape: 'rectangle', width: 8, height: 8, cornerRadius: 0,
        fill: { kind: 'solid', color: '#ff0000' },
        stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'butt', lineJoin: 'miter', dash: [] },
      };
      document.objects[object.id] = object; layer.objectIds.push(object.id);
    }
    const before = structuredClone(document);
    const expected = Buffer.alloc(16 * 16 * 4);
    for (let y = 0; y < 16; y += 1) for (let x = 0; x < 16; x += 1) {
      expected.set(artwork && x >= 4 && x < 12 && y >= 4 && y < 12 ? [255, 0, 0, 255] : rgba, (y * 16 + x) * 4);
    }
    const source = await renderer.renderIllustration(document);
    expect(Buffer.from(source.getContext('2d').getImageData(0, 0, 16, 16).data).equals(expected)).toBe(true);
    source.width = 1; source.height = 1;
    const directory = await mkdtemp(join(tmpdir(), 'aidraw-psd-background-'));
    try {
      let current = document;
      for (let cycle = 0; cycle < 2; cycle += 1) {
        const input = structuredClone(current);
        const artifact = await exportDocument(current, 'psd');
        const decoded = readPsd(artifact.data, { useImageData: true, logMissingFeatures: false });
        expect(Buffer.from(decoded.imageData!.data).equals(expected)).toBe(true);
        expect(current).toEqual(input);
        const path = join(directory, `cycle-${cycle}.psd`); await writeFile(path, artifact.data);
        const imported = (await importDocument(path, false)).documents[0];
        if (imported.kind !== 'illustration') throw new Error('Expected illustration');
        const canvas = await renderer.renderIllustration(imported);
        const actual = Buffer.from(canvas.getContext('2d').getImageData(0, 0, 16, 16).data);
        expect(actual.equals(expected)).toBe(true);
        canvas.width = 1; canvas.height = 1;
        current = imported;
      }
      expect(document).toEqual(before);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });

  it('counts the background raster before allocating a layer canvas', async () => {
    const document = createIllustrationDocument('PSD background raster budget');
    document.artboard = { ...document.artboard, width: 8_192, height: 8_192, background: '#ffffff' };
    document.layerIds = [document.layerIds.find((id) => document.layers[id].type === 'vector')!];
    const render = vi.spyOn(renderer, 'renderIllustrationLayerSource').mockRejectedValue(new Error('Unexpected layer allocation'));
    try {
      await expect(exportDocument(document, 'psd')).rejects.toThrow(/64-megapixel expanded safety budget/);
      expect(render).not.toHaveBeenCalled();
    } finally { render.mockRestore(); }
  });

  it('counts the background record before serializing an otherwise full PSD tree', async () => {
    const document = createIllustrationDocument('PSD background record budget');
    document.artboard = { ...document.artboard, width: 1, height: 1, background: '#ffffff' };
    document.layers = {}; document.layerIds = [];
    const timestamp = nowIso();
    for (let index = 0; index < MAX_PSD_LAYER_RECORDS; index += 1) {
      const id = `empty-group-${index}`;
      const layer: IllustrationLayer = { id, revision: 0, name: id, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, type: 'group', childIds: [], visible: true, locked: false, opacity: 1, blendMode: 'normal' };
      document.layers[id] = layer; document.layerIds.push(id);
    }
    await expect(exportDocument(document, 'psd')).rejects.toThrow(/2,048-layer safety limit/);
  });
});
