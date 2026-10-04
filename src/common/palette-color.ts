/** Change RGB without discarding the color's optional stored alpha. */
export function colorWithRgb(current: string, rgb: string): string {
  return rgb + (current.length === 9 ? current.slice(7) : '');
}

/** Palette slot zero remains transparent even when the imported value was not. */
export function paletteColorWithRgb(current: string, rgb: string, index: number): string {
  return index === 0 ? rgb + '00' : colorWithRgb(current, rgb);
}

/** Return the exact stored alpha byte; RGB colors are opaque and slot zero is protected. */
export function paletteAlphaByte(color: string, index: number): number {
  return index === 0 ? 0 : color.length === 9 ? Number.parseInt(color.slice(7), 16) : 255;
}

/** Change only alpha, preserving exact spelling for an unchanged nonzero palette color. */
export function paletteColorWithAlpha(current: string, alpha: number, index: number): string {
  if (!Number.isInteger(alpha) || alpha < 0 || alpha > 255) throw new Error('Palette alpha must be a whole value from 0 to 255');
  if (index === 0) return current.slice(0, 7) + '00';
  if (paletteAlphaByte(current, index) === alpha) return current;
  return current.slice(0, 7) + (alpha === 255 ? '' : alpha.toString(16).padStart(2, '0'));
}
