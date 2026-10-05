import { placePixelStamp, validatePixelStamp, wrapPixelPoints, type PixelStamp } from '@aidraw/core';
import { expandSpriteSymmetry, type EffectiveSpriteSymmetry } from './sprite-symmetry';

const MAX_STAMP_ANCHOR = 16_777_216;

export function parsePixelStampAnchor(value: string): { x: number; y: number } | undefined {
  const match = value.trim().match(/^([+-]?\d+)\s*,\s*([+-]?\d+)$/);
  if (!match) return undefined;
  const x = Number(match[1]), y = Number(match[2]);
  return Number.isInteger(x) && Number.isInteger(y) && Math.abs(x) <= MAX_STAMP_ANCHOR && Math.abs(y) <= MAX_STAMP_ANCHOR ? { x, y } : undefined;
}

export function planPixelStampPlacement(stamp: PixelStamp, anchor: { x: number; y: number }, size: { width: number; height: number }, wrap: boolean, symmetry: EffectiveSpriteSymmetry): Array<{ x: number; y: number; index: number }> {
  validatePixelStamp(stamp);
  if (!Number.isInteger(anchor.x) || !Number.isInteger(anchor.y) || Math.abs(anchor.x) > MAX_STAMP_ANCHOR || Math.abs(anchor.y) > MAX_STAMP_ANCHOR) throw new Error('Enter whole X, Y coordinates between -16777216 and 16777216.');
  if (!Number.isInteger(size.width) || !Number.isInteger(size.height) || size.width < 1 || size.height < 1 || size.width > 8192 || size.height > 8192) throw new Error('The sprite size is unavailable.');
  const authored = placePixelStamp(stamp, anchor.x, anchor.y, wrap ? undefined : size).changes;
  const reflected = expandSpriteSymmetry(authored, symmetry);
  const addressed = wrap ? wrapPixelPoints(reflected, size.width, size.height) : reflected.filter(cell => cell.x >= 0 && cell.y >= 0 && cell.x < size.width && cell.y < size.height);
  return [...new Map(addressed.map(cell => [`${cell.x},${cell.y}`, cell])).values()];
}
