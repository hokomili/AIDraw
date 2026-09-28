/** Change RGB without discarding the color's optional stored alpha. */
export function colorWithRgb(current: string, rgb: string): string {
  return rgb + (current.length === 9 ? current.slice(7) : '');
}

/** Palette slot zero remains transparent even when the imported value was not. */
export function paletteColorWithRgb(current: string, rgb: string, index: number): string {
  return index === 0 ? rgb + '00' : colorWithRgb(current, rgb);
}
