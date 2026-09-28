import { MAX_PIXEL_TOOL_CELLS } from '@aidraw/core';
import type { PixelSelectionPoint } from './pixel-selection';

const limitMessage = 'The stroke preview is too large. Use a smaller brush or stamp, or a shorter stroke.';

/** Bound authored expansion before allocating it, including symmetry and overlapping samples. */
export function assertPixelPreviewWork(cells: number): void {
  if (!Number.isSafeInteger(cells) || cells < 0 || cells > MAX_PIXEL_TOOL_CELLS) throw new Error(limitMessage);
}

export function pixelPreviewLineLength(start: PixelSelectionPoint, end: PixelSelectionPoint): number {
  if (![start.x, start.y, end.x, end.y].every(Number.isSafeInteger)) throw new Error('Stroke coordinates must be safe integers.');
  const length = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) + 1;
  assertPixelPreviewWork(length);
  return length;
}

/** Match first-insertion order and last-value wins without concatenating coordinate tuples. */
export function mergePixelPreviewPoints<T extends PixelSelectionPoint>(current: readonly T[], incoming: readonly T[]): T[] {
  const merged = new Map<string, T>();
  for (const points of [current, incoming]) for (const point of points) {
    merged.set(`${point.x},${point.y}`, point);
    if (merged.size > MAX_PIXEL_TOOL_CELLS) throw new Error(limitMessage);
  }
  return [...merged.values()];
}
