import { describe, expect, it } from 'vitest';
import { pixelSelectionBounds, transformPixelSelection } from '../../src/common/pixel-selection';
import { scaleGridSelection, transformGridSelection } from '../../src/common/grid-selection';

const rectangle = (width: number, height: number, left = 0, top = 0) => Array.from({ length: width * height }, (_, index) => ({ x: left + index % width, y: top + Math.floor(index / width) }));

describe('large selection geometry without function argument limits', () => {
  it('measures one million selected cells, ignores noninteger points and retains negative origins', () => {
    const points = rectangle(1000, 1000, -500, -100);
    points.push({ x: Number.NaN, y: 0 }, { x: Number.POSITIVE_INFINITY, y: 1 }, { x: 0, y: 0.5 }, { x: -500, y: -100 });
    expect(pixelSelectionBounds(points)).toEqual({ x: -500, y: -100, width: 1000, height: 1000 });
    expect(pixelSelectionBounds([{ x: 0.5, y: 1 }, { x: 0, y: Number.NaN }])).toBeUndefined();
    expect(pixelSelectionBounds([])).toBeUndefined();
  });

  it('flips 262144 selected pixels with every palette value and destination preserved', () => {
    const points = rectangle(512, 512); const read = (x: number, y: number) => (x + y * 3) % 255 + 1;
    const result = transformPixelSelection(points, read, 'flip-horizontal', { width: 512, height: 512 });
    expect(result.sourceBounds).toEqual({ x: 0, y: 0, width: 512, height: 512 }); expect(result.destinationBounds).toEqual(result.sourceBounds);
    expect(result.selection).toHaveLength(points.length); expect(result.changes).toHaveLength(points.length); expect(result.dropped).toBe(0);
    expect(result.changes.every((entry) => entry.index === read(511 - entry.x, entry.y))).toBe(true);
    expect(points[0]).toEqual({ x: 0, y: 0 }); expect(points.at(-1)).toEqual({ x: 511, y: 511 });
  });

  it('rotates 262144 map cells with exact unsigned GIDs and full destination coverage', () => {
    const points = rectangle(512, 512); const read = (x: number, y: number) => (0xa0000000 | (y * 512 + x + 1)) >>> 0;
    const result = transformGridSelection(points, read, 'rotate-clockwise', undefined, {}, 0);
    expect(result.selection).toHaveLength(points.length); expect(result.changes).toHaveLength(points.length); expect(result.dropped).toBe(0);
    expect(pixelSelectionBounds(result.selection)).toEqual({ x: 0, y: 0, width: 512, height: 512 });
    expect(result.changes.every((entry) => entry.value === read(entry.y, 511 - entry.x))).toBe(true);
  });

  it('scales 200000 cells with exact clipping counts and sampled source values', () => {
    const points = rectangle(500, 400); const read = (x: number, y: number) => y * 500 + x + 1;
    const result = scaleGridSelection(points, read, 2, 1, { width: 600, height: 400 }, 0);
    expect(result.selection).toHaveLength(240000); expect(result.changes).toHaveLength(240000); expect(result.dropped).toBe(160000);
    expect(pixelSelectionBounds(result.selection)).toEqual({ x: 0, y: 0, width: 600, height: 400 });
    expect(result.changes.every((entry) => entry.value === read(Math.floor(entry.x / 2), entry.y))).toBe(true);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('rejects scale factor %s before reading or clearing cells', (factor) => {
    let reads = 0;
    for (const [x, y] of [[factor, 1], [1, factor]]) expect(() => scaleGridSelection([{ x: 0, y: 0 }], () => { reads += 1; return 7; }, x, y, undefined, 0)).toThrow(/scale factors/);
    expect(reads).toBe(0);
  });
});
