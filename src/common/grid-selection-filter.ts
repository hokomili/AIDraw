import type { PixelSelectionPoint } from './pixel-selection';

/** Selection arrays are immutable; weak keys retire indexes with their source selection. */
export function createGridSelectionFilter() {
  const indexes = new WeakMap<readonly PixelSelectionPoint[], ReadonlySet<string>>();
  return <T extends PixelSelectionPoint>(points: readonly T[], selection: readonly PixelSelectionPoint[]): T[] => {
    let index = indexes.get(selection);
    if (!index) {
      const cells = new Set<string>();
      for (const { x, y } of selection) if (Number.isInteger(x) && Number.isInteger(y)) cells.add(`${x},${y}`);
      index = cells; indexes.set(selection, index);
    }
    return points.filter(({ x, y }) => Number.isInteger(x) && Number.isInteger(y) && index.has(`${x},${y}`));
  };
}
