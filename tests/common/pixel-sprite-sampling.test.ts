import { createCanvas } from '@napi-rs/canvas';
import { createPixelDocument, createPixelSprite, writePixels } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { drawPixelSpriteRegion, drawPixelSpriteSampledRegion, type DrawPixelSpriteRegionOptions } from '../../src/common/pixel-sprite-render';

function fixture() {
  const document = createPixelDocument('project'); const sprite = createPixelSprite('Sample', 8, 6); const frame = sprite.frameIds[0];
  const first = sprite.layers[sprite.layerIds[0]]; const second = { ...first, id: 'second', name: 'Second', opacity: 0.6, blendMode: 'multiply' as const }; sprite.layers.second = second;
  const group = { ...first, id: 'group', name: 'Group', type: 'group' as const, opacity: 0.7, childIds: [first.id, second.id] }; sprite.layers.group = group; sprite.layerIds = ['group']; first.parentId = group.id; second.parentId = group.id;
  const cel = Object.values(sprite.cels)[0]; const other = { ...cel, id: 'other', layerId: second.id, chunks: {} }; sprite.cels.other = other;
  writePixels(cel, Array.from({ length: 48 }, (_, n) => ({ x: n % 8, y: Math.floor(n / 8), index: n % 5 ? 2 : 3 })));
  writePixels(other, Array.from({ length: 24 }, (_, n) => ({ x: n % 8, y: Math.floor(n / 8), index: 4 })));
  sprite.frames.linked = { ...sprite.frames[frame], id: 'linked' }; sprite.frameIds.push('linked');
  sprite.cels.linkedFirst = { ...cel, id: 'linkedFirst', frameId: 'linked', linkedToCelId: cel.id, chunks: {} };
  sprite.cels.linkedSecond = { ...other, id: 'linkedSecond', frameId: 'linked', linkedToCelId: other.id, chunks: {} };
  sprite.paletteOverrides.linked = structuredClone(document.palette); sprite.paletteOverrides.linked[2].color = '#ef3855ff'; sprite.paletteOverrides.linked[3].color = '#33aaff80'; sprite.paletteOverrides.linked[4].color = '#88ff8870';
  return { document, sprite, frame: 'linked', cel };
}

describe('bounded sprite nearest-neighbor sampling', () => {
  it.each([
    { source: { x: 0, y: 0, width: 8, height: 6 }, width: 4, height: 3 },
    { source: { x: -1.25, y: 0.5, width: 9, height: 6 }, width: 7, height: 4 },
    { source: { x: 2, y: 1, width: 3, height: 2 }, width: 9, height: 8 },
    { source: { x: 6, y: 4, width: 6, height: 4 }, width: 6, height: 4 },
  ])('matches composited source-pixel centers for %j', ({ source, width, height }) => {
    const f = fixture(); const before = structuredClone(f.sprite); const full = createCanvas(8, 6).getContext('2d');
    drawPixelSpriteRegion(full, f.sprite, f.frame, f.document.palette, { x: 0, y: 0, width: 8, height: 6 });
    const actual = createCanvas(width, height).getContext('2d'); drawPixelSpriteSampledRegion(actual, f.sprite, f.frame, f.document.palette, source, width, height);
    const expected: number[] = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const sx = Math.floor(source.x + (x + 0.5) * source.width / width); const sy = Math.floor(source.y + (y + 0.5) * source.height / height);
      expected.push(...(sx < 0 || sy < 0 || sx >= 8 || sy >= 6 ? [0, 0, 0, 0] : [...full.getImageData(sx, sy, 1, 1).data]));
    }
    expect([...actual.getImageData(0, 0, width, height).data]).toEqual(expected); expect(f.sprite).toEqual(before);
  });
  it('retains layer selection, opacity, tint and replay masking', () => {
    const f = fixture(); const options: DrawPixelSpriteRegionOptions = { onlyLayerId: f.cel.layerId, opacityMultiplier: 0.25, colorForIndex: () => '#8833ffaa', skipPixel: (cel, x) => cel.id === f.cel.id && x >= 4 };
    const source = { x: 0, y: 0, width: 8, height: 6 }; const full = createCanvas(8, 6).getContext('2d'); drawPixelSpriteRegion(full, f.sprite, f.frame, f.document.palette, source, options);
    const actual = createCanvas(4, 3).getContext('2d'); drawPixelSpriteSampledRegion(actual, f.sprite, f.frame, f.document.palette, source, 4, 3, options);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) expect([...actual.getImageData(x, y, 1, 1).data]).toEqual([...full.getImageData(x * 2 + 1, y * 2 + 1, 1, 1).data]);
  });
  it('reads only sampled chunks and reuses a chunk throughout its output row band', () => {
    const document = createPixelDocument('project'); const sprite = createPixelSprite('Sparse large', 8192, 8192); const cel = Object.values(sprite.cels)[0]; writePixels(cel, [{ x: 32, y: 32, index: 2 }]);
    const payload = cel.chunks['1,1']; const read = vi.fn(() => payload); Object.defineProperty(cel.chunks, '1,1', { enumerable: true, get: read });
    Object.defineProperty(cel.chunks, '0,0', { enumerable: true, get: () => { throw new Error('Unsampled payload read'); } });
    const context = createCanvas(8, 8).getContext('2d'); drawPixelSpriteSampledRegion(context, sprite, sprite.frameIds[0], document.palette, { x: 32, y: 32, width: 1, height: 1 }, 8, 8);
    expect(read).toHaveBeenCalledOnce(); expect(context.getImageData(0, 0, 1, 1).data[3]).toBe(255);
  });
  it('skips malformed chunks on request and restores context after a decode error', () => {
    const f = fixture(); (f.cel.chunks as Record<string, unknown>)['0,0'] = { x: 0, y: 0, width: 32, height: 32, data: null };
    const context = createCanvas(1, 1).getContext('2d'); context.globalAlpha = 0.8; const before = context.globalAlpha;
    const source = { x: 0, y: 0, width: 1, height: 1 };
    expect(() => drawPixelSpriteSampledRegion(context, f.sprite, f.frame, f.document.palette, source, 1, 1, { onlyLayerId: f.cel.layerId })).toThrow(); expect(context.globalAlpha).toBe(before);
    drawPixelSpriteSampledRegion(context, f.sprite, f.frame, f.document.palette, source, 1, 1, { onlyLayerId: f.cel.layerId, invalidChunk: 'skip' }); expect(context.getImageData(0, 0, 1, 1).data[3]).toBe(0);
  });
  it('rejects invalid geometry before touching the destination', () => {
    const f = fixture(); const context = createCanvas(1, 1).getContext('2d'); const source = { x: 0, y: 0, width: 1, height: 1 };
    expect(() => drawPixelSpriteSampledRegion(context, f.sprite, f.frame, f.document.palette, source, 0, 1)).toThrow(/dimensions/);
    expect(() => drawPixelSpriteSampledRegion(context, f.sprite, f.frame, f.document.palette, { ...source, x: Infinity }, 1, 1)).toThrow(/geometry/);
    expect(() => drawPixelSpriteSampledRegion(context, f.sprite, f.frame, f.document.palette, source, 1, 1, { opacityMultiplier: 2 })).toThrow(/opacity/);
  });
});
