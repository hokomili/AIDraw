/** Atlas selection shares the stored index; resolve a paint slot without rewriting that choice. */
export function paletteSelectionIndex(index: number, paletteLength: number): number {
  if (Number.isInteger(index) && index >= 0 && index < paletteLength) return index;
  return paletteLength > 1 ? 1 : 0;
}
