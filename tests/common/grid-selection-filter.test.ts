import { describe, expect, it } from 'vitest';
import { createGridSelectionFilter } from '../../src/common/grid-selection-filter';

describe('cached grid selection membership', () => {
  it('preserves point order, repeated samples, attributes and object identity for exact selected coordinates', () => {
    const filter = createGridSelectionFilter();
    const selected = [{ x: -2, y: 8 }, { x: 12, y: -1 }, { x: -2, y: 8 }];
    const points = [{ x: 12, y: -1, index: 7 }, { x: 1, y: 2, index: 9 }, { x: -2, y: 8, index: 11 }, { x: 12, y: -1, index: 13 }];
    const result = filter(points, selected);
    expect(result).toEqual([points[0], points[2], points[3]]); expect(result[0]).toBe(points[0]); expect(result[1]).toBe(points[2]);
    expect(points).toHaveLength(4); expect(selected).toHaveLength(3);
  });

  it('uses a new immutable selection immediately and handles a previous selection revisited later', () => {
    const filter = createGridSelectionFilter(); const point = { x: 1, y: 1 };
    const first = [point]; const second = [{ x: 2, y: 2 }];
    expect(filter([point], first)).toEqual([point]); expect(filter([point], second)).toEqual([]);
    expect(filter([point], first)).toEqual([point]); expect(filter([point], [])).toEqual([]);
  });

  it('builds an index once per source selection without rereading its coordinates for later samples', () => {
    let reads = 0; const selected = Array.from({ length: 20000 }, (_, x) => ({ get x() { reads += 1; return x; }, y: -4 }));
    const filter = createGridSelectionFilter(); const points = [{ x: 0, y: -4 }, { x: 19999, y: -4 }, { x: 20000, y: -4 }];
    expect(filter(points, selected)).toEqual(points.slice(0, 2)); expect(reads).toBe(20000);
    expect(filter(points, selected)).toEqual(points.slice(0, 2)); expect(reads).toBe(20000);
    expect(filter(points, [...selected])).toEqual(points.slice(0, 2)); expect(reads).toBe(40000);
  });

  it('shares integer selection normalization, including negative zero and invalid-cell refusal', () => {
    const filter = createGridSelectionFilter();
    const points = [{ x: -0, y: 0 }, { x: 1.5, y: 2 }, { x: NaN, y: 2 }, { x: Infinity, y: 2 }];
    expect(filter(points, [{ x: 0, y: 0 }, ...points.slice(1)])).toEqual([points[0]]);
  });
});
