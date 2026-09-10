import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, validateDocument, type ShapeObject } from '@aidraw/core';
import { illustrationToSvg } from '../../src/main/export-document';
import { importEditableSvg } from '../../src/main/svg-import';
import { renderIllustration } from '../../src/main/render-document';
import { importDocument } from '../../src/main/import-document';

function fixture(styled = false) {
  const document = createIllustrationDocument('Editable arrow');
  document.artboard = { ...document.artboard, width: 240, height: 180, background: null };
  const layer = Object.values(document.layers).find((value) => value.type === 'vector')!;
  if (layer.type !== 'vector') throw new Error('Expected vector layer');
  const arrow: ShapeObject = {
    id: 'arrow', name: 'Arrow', layerId: layer.id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id,
    visible: true, locked: false, opacity: styled ? 0.6 : 1, blendMode: 'normal',
    transform: { ...IDENTITY_TRANSFORM, x: 40, y: 40, rotation: styled ? 20 : 0 },
    type: 'shape', shape: 'arrow', width: 120, height: 45, fill: { kind: 'none' },
    stroke: { paint: styled ? { kind: 'linear-gradient', x1: 0, y1: 0, x2: 120, y2: 45, stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] } : { kind: 'solid', color: '#167ac6' }, width: styled ? 7 : 3, opacity: styled ? 0.7 : 1, lineCap: 'round', lineJoin: 'round', dash: styled ? [7, 3] : [] },
  };
  document.objects[arrow.id] = arrow; layer.objectIds = [arrow.id];
  return { document, arrow };
}

async function pixels(document: ReturnType<typeof fixture>['document']) {
  const canvas = await renderIllustration(document);
  const result = Buffer.from(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
  canvas.width = 1; canvas.height = 1;
  return result;
}

describe('canonical arrow SVG round trip', () => {
  it.each([false, true])('retains one editable arrow and exact native pixels (styled=%s)', async (styled) => {
    const { document, arrow } = fixture(styled); const before = structuredClone(document);
    const source = illustrationToSvg(document);
    const imported = importEditableSvg(source, 'Reopened arrow').document;
    expect(() => validateDocument(imported)).not.toThrow();
    const arrows = Object.values(imported.objects).filter((object) => object.type === 'shape' && object.shape === 'arrow');
    expect(arrows).toHaveLength(1);
    expect(arrows[0]).toMatchObject({ width: arrow.width, height: arrow.height, stroke: arrow.stroke, fill: arrow.fill, opacity: arrow.opacity });
    expect((await pixels(imported)).equals(await pixels(document))).toBe(true);
    expect(document).toEqual(before);
  });

  it('rejects invalid arrow metadata and altered geometry without admitting compound paths', () => {
    const { document } = fixture(); const source = illustrationToSvg(document);
    const path = /d="([^"]+)"\/>/.exec(source)![1];
    for (const changed of [
      source.replace('data-aidraw-arrow="1"', 'data-aidraw-arrow="2"'),
      source.replace(' data-aidraw-arrow-width="120"', ''),
      source.replace('data-aidraw-arrow-width="120"', 'data-aidraw-arrow-width="NaN"'),
      source.replace('data-aidraw-arrow-height="45"', 'data-aidraw-arrow-height="-1"'),
      source.replace('data-aidraw-arrow-height="45"', 'data-aidraw-arrow-height="1000001"'),
      source.replace('data-aidraw-arrow-stroke-width="3"', 'data-aidraw-arrow-stroke-width="4"'),
      source.replace('stroke-width="3"', 'stroke-width="4"'),
      source.replace(path, `${path} M 1 1 L 20 20`),
      source.replace(path, 'M 0 0 L 120 45 M 1 1 L 20 20'),
      source.replace(path, path.replace('M 0 0', 'M 0.0000001 0')),
      source.replace(path, path.replace('L 120 45', 'L 0x78 45')),
      source.replace(path, ''),
      source.replace(/ data-aidraw-arrow[^=]*="[^"]*"/g, ''),
      source.replace(`d="${path}"/>`, `d="${path}"><animate attributeName="d"/></path>`),
    ]) expect(() => importEditableSvg(changed, 'Invalid arrow')).toThrow('canonical illustration limits');
  });

  it('tolerates only machine-rounding differences in computed arrow-head coordinates', async () => {
    const { document } = fixture(); const source = illustrationToSvg(document);
    const path = /d="([^"]+)"\/>/.exec(source)![1]; const tokens = path.split(' ');
    tokens[10] = String(Number(tokens[10]) + Number.EPSILON * Math.abs(Number(tokens[10])));
    const imported = importEditableSvg(source.replace(path, tokens.join(' ')), 'Rounded arrow').document;
    expect((await pixels(imported)).equals(await pixels(document))).toBe(true);
  });

  it('retains clipping on an arrow and accepts its zero-area geometry when used as a mask', async () => {
    const { document, arrow } = fixture();
    const mask: ShapeObject = { ...structuredClone(arrow), id: 'mask', shape: 'rectangle', width: 90, height: 90, visible: false, fill: { kind: 'solid', color: '#000000' } };
    document.objects = { mask, arrow: { ...arrow, maskObjectId: mask.id } };
    const clipped = importEditableSvg(illustrationToSvg(document), 'Clipped arrow').document;
    expect((await pixels(clipped)).equals(await pixels(document))).toBe(true);
    document.objects = { arrow: { ...arrow, visible: false }, mask: { ...mask, visible: true, maskObjectId: arrow.id } };
    const layer = document.layers[arrow.layerId]; if (layer.type !== 'vector') throw new Error('Expected vector');
    layer.objectIds = ['arrow', 'mask'];
    const arrowMask = importEditableSvg(illustrationToSvg(document), 'Arrow mask').document;
    expect((await pixels(arrowMask)).equals(await pixels(document))).toBe(true);
  });

  it('imports the exported SVG through the production file adapter', async () => {
    const { document } = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-arrow-svg-'));
    try {
      const file = join(root, 'arrow.svg'); await writeFile(file, illustrationToSvg(document));
      const result = await importDocument(file); expect(result.documents).toHaveLength(1);
      const imported = result.documents[0]; if (imported.kind !== 'illustration') throw new Error('Expected illustration');
      expect((await pixels(imported)).equals(await pixels(document))).toBe(true);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
