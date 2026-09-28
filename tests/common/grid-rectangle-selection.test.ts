import { describe, expect, it } from 'vitest';
import { combineGridSelection, MAX_GRID_SELECTION_CELLS, rasterizeGridRectangle } from '../../src/common/grid-selection';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';

describe('bounded rectangle selections', () => {
  it('preserves exact row-major cells for reversed and negative infinite-map drags', () => {
    expect(rasterizeGridRectangle({ x: 1, y: 0 }, { x: -1, y: -1 })).toEqual([
      { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 }, { x: -1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 },
    ]);
  });

  it('clips an enormous finite drag before allocation and omits fully off-canvas selections', () => {
    expect(rasterizeGridRectangle({ x: -Number.MAX_SAFE_INTEGER, y: -Number.MAX_SAFE_INTEGER }, { x: Number.MAX_SAFE_INTEGER, y: Number.MAX_SAFE_INTEGER }, { width: 3, height: 2 })).toEqual([
      { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 },
    ]);
    expect(rasterizeGridRectangle({ x: -4, y: -4 }, { x: -1, y: 2 }, { width: 3, height: 2 })).toEqual([]);
  });

  it('admits exactly one million cells and refuses larger candidate areas before rasterizing', () => {
    const exact = rasterizeGridRectangle({ x: -100, y: -200 }, { x: 899, y: 799 });
    expect(exact).toHaveLength(MAX_GRID_SELECTION_CELLS); expect(pixelSelectionBounds(exact)).toEqual({ x: -100, y: -200, width: 1000, height: 1000 });
    expect(() => rasterizeGridRectangle({ x: 0, y: 0 }, { x: 1000, y: 999 })).toThrow(/one million/);
    expect(() => rasterizeGridRectangle({ x: -Number.MAX_SAFE_INTEGER, y: 0 }, { x: Number.MAX_SAFE_INTEGER, y: 0 })).toThrow(/one million/);
    expect(() => combineGridSelection([], [...exact, { x: 900, y: 800 }], 'replace')).toThrow(/one million/);
  });

  it('rejects unsafe coordinates and invalid finite canvas extents', () => {
    for (const invalid of [Number.NaN, Infinity, -Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => rasterizeGridRectangle({ x: invalid, y: 0 }, { x: 1, y: 1 })).toThrow(/safe integers/);
      expect(() => rasterizeGridRectangle({ x: 0, y: 0 }, { x: 1, y: invalid })).toThrow(/safe integers/);
    }
    for (const invalid of [Number.NaN, Infinity, 0, -1, 1.5]) expect(() => rasterizeGridRectangle({ x: 0, y: 0 }, { x: 1, y: 1 }, { width: invalid, height: 1 })).toThrow(/bounds/);
  });
});
