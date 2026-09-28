/** Change RGB without discarding an imported palette color's stored alpha. */
export function paletteColorWithRgb(current: string, rgb: string, index: number): string {
  return rgb + (index === 0 ? '00' : current.length === 9 ? current.slice(7) : '');
}
