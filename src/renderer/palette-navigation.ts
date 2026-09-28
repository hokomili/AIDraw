/** Bounded navigation over a row-major palette using its displayed column count. */
export function paletteNavigationIndex(key: string, index: number, count: number, columns: number): number | undefined {
  if (!Number.isInteger(count) || count <= 0 || !Number.isInteger(index) || index < 0 || index >= count || !Number.isInteger(columns) || columns <= 0) return undefined;
  switch (key) {
    case 'ArrowLeft': return Math.max(0, index - 1);
    case 'ArrowRight': return Math.min(count - 1, index + 1);
    case 'ArrowUp': return index < columns ? index : index - columns;
    case 'ArrowDown': return Math.floor(index / columns) === Math.floor((count - 1) / columns) ? index : Math.min(count - 1, index + columns);
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return undefined;
  }
}
