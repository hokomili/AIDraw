import { PixelTilemapModeInputSchema, type CanvasOperation, type PixelTilemap, type PixelTilemapMode } from '@aidraw/core';

type MapModeReplacement = Extract<CanvasOperation, { kind: 'pixel.tilemap.mode.replace' | 'pixel.asset.replace' }>;

/** Keep complete-map fallback for prior orientation/storage fields without a strict mode inverse. */
export function mapModeReplacementOperation(map: PixelTilemap, mode: PixelTilemapMode): MapModeReplacement {
  if (PixelTilemapModeInputSchema.safeParse({ orientation: map.orientation, infinite: map.infinite }).success) return { kind: 'pixel.tilemap.mode.replace', mapId: map.id, mode, expectedRevision: map.revision };
  const asset = structuredClone(map); Object.assign(asset, mode); return { kind: 'pixel.asset.replace', asset, expectedRevision: map.revision };
}
