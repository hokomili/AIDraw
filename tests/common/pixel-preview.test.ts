import { describe, expect, it } from 'vitest';
import { assertPixelPreviewWork, mergePixelPreviewPoints, pixelPreviewLineLength } from '../../src/common/pixel-preview';

describe('bounded pixel preview expansion', () => {
  it('counts exact line samples and rejects unsafe or oversized paths before rasterization', () => {
    expect(pixelPreviewLineLength({ x: -3, y: 9 }, { x: 4, y: 5 })).toBe(8);
    expect(pixelPreviewLineLength({ x: 999999, y: 0 }, { x: 0, y: 0 })).toBe(1000000);
    expect(() => pixelPreviewLineLength({ x: 1000000, y: 0 }, { x: 0, y: 0 })).toThrow(/too large/);
    for (const x of [NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => pixelPreviewLineLength({ x, y: 0 }, { x: 0, y: 0 })).toThrow(/safe integers/);
  });

  it('bounds authored expansions before clipping or deduplication', () => {
    expect(() => assertPixelPreviewWork(1000000)).not.toThrow();
    for (const cells of [1000001, 16 * 65536, 4 * 4 * 65536, NaN, Infinity, -1, 0.5]) expect(() => assertPixelPreviewWork(cells)).toThrow(/too large/);
  });

  it('preserves first coordinate order and final values without changing input samples', () => {
    const current = [{ x: -1, y: 2, index: 3 }, { x: 0, y: 2, index: 5 }];
    const incoming = [{ x: -1, y: 2, index: 7 }, { x: 4, y: 2, index: 9 }];
    expect(mergePixelPreviewPoints(current, incoming)).toEqual([incoming[0], current[1], incoming[1]]);
    expect(current[0].index).toBe(3); expect(incoming).toHaveLength(2);
  });

  it('allows an overlapping replacement at the cell ceiling and refuses a new cell atomically', () => {
    const current = Array.from({ length: 1000000 }, (_, x) => ({ x, y: 0, gid: 0xa0000001 }));
    const replacement = { x: 999999, y: 0, gid: 0xe0000002 };
    const merged = mergePixelPreviewPoints(current, [replacement]); expect(merged).toHaveLength(1000000); expect(merged.at(-1)).toBe(replacement);
    expect(() => mergePixelPreviewPoints(current, [{ ...replacement, x: 1000000 }])).toThrow(/too large/);
    expect(current.at(-1)?.gid).toBe(0xa0000001);
  });
});
