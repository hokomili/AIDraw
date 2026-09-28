import { MAX_BITMAP_TEXT_CELLS, bitmapTextCells, type BitmapFont } from '@aidraw/core';
import { describe, expect, it } from 'vitest';

function font(width: number, height: number, advance = width, ink = '#'): BitmapFont {
  return { id: 'budget-font', name: 'Budget font', lineHeight: height, glyphs: { A: { width, advance, rows: Array.from({ length: height }, () => ink.repeat(width)) }, B: { width: 1, advance: 1, rows: ['#'] } } };
}

describe('bitmap text allocation budget', () => {
  it('rejects a valid maximum glyph, scale and text length before expanding billions of cells', () => {
    const source = font(64, 64); const original = structuredClone(source);
    expect(() => bitmapTextCells(source, 'A'.repeat(2_000), { scale: 16 })).toThrow(/1,000,000 scaled ink cells/);
    expect(source).toEqual(original);
  });

  it('admits exactly one million placements and rejects one additional ink cell', () => {
    const source = font(40, 25);
    const points = bitmapTextCells(source, 'A'.repeat(1_000));
    expect(points).toHaveLength(MAX_BITMAP_TEXT_CELLS);
    expect(points[0]).toEqual({ x: 0, y: 0 }); expect(points.at(-1)).toEqual({ x: 39_999, y: 24 });
    expect(() => bitmapTextCells(source, 'A'.repeat(1_000) + 'B')).toThrow(/scaled ink cells/);
  });

  it('counts overlapping and off-canvas authored ink before deduplication or clipping', () => {
    expect(() => bitmapTextCells(font(64, 64, 1), 'A'.repeat(245), { x: -8_192, y: -8_192 })).toThrow(/scaled ink cells/);
  });

  it('allows large empty glyphs without charging their transparent footprint as ink', () => {
    expect(bitmapTextCells(font(64, 64, 64, '.'), 'A'.repeat(2_000), { scale: 16 })).toEqual([]);
  });

  it('retains exact deduplicated cells and insertion order for overlapping aligned glyphs', () => {
    expect(bitmapTextCells(font(2, 2, 1), 'AA', { x: 10, align: 'center' })).toEqual([
      { x: 9, y: 0 }, { x: 10, y: 0 }, { x: 9, y: 1 }, { x: 10, y: 1 }, { x: 11, y: 0 }, { x: 11, y: 1 },
    ]);
  });
});
