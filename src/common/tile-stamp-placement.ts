import { CanvasOperationSchema, placeTileStamp, type TileStamp } from '@aidraw/core';
import { parsePixelStampAnchor } from './pixel-stamp-placement';

export const parseTileStampAnchor = parsePixelStampAnchor;

export function planTileStampPlacement(stamp: TileStamp, anchor: { x: number; y: number }, map: { width: number; height: number; infinite: boolean }): ReturnType<typeof placeTileStamp> {
  if (!CanvasOperationSchema.safeParse({ kind: 'pixel.tile-stamps.replace', stamps: [stamp] }).success) throw new Error('The saved stamp is invalid. Reimport a valid map stamp.');
  if (!parseTileStampAnchor(`${anchor.x},${anchor.y}`)) throw new Error('Enter whole X, Y tile coordinates between -16777216 and 16777216.');
  if (!Number.isInteger(map.width) || !Number.isInteger(map.height) || map.width < 1 || map.height < 1 || map.width > 16_777_216 || map.height > 16_777_216 || typeof map.infinite !== 'boolean') throw new Error('The map dimensions are unavailable.');
  const placed = placeTileStamp(stamp, anchor.x, anchor.y, map.infinite ? undefined : map);
  if (!CanvasOperationSchema.safeParse({ kind: 'pixel.tilemap.set', mapId: 'preview-map', layerId: 'preview-layer', expectedRevision: 0, changes: placed.changes }).success) throw new Error('The stamp footprint exceeds the supported tile coordinate bounds. Move the anchor inward.');
  return placed;
}
