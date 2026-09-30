import { PixelTilemapGeometryChangesInputSchema, type CanvasOperation, type PixelTilemap, type PixelTilemapGeometryChanges } from '@aidraw/core';

type MapGeometryReplacement = Extract<CanvasOperation, { kind: 'pixel.tilemap.geometry.replace' | 'pixel.asset.replace' }>;

/** Geometry controls retain the complete-map fallback when an addressed prior field cannot be restored strictly. */
export function mapGeometryReplacementOperation(map: PixelTilemap, changes: PixelTilemapGeometryChanges): MapGeometryReplacement {
  const prior = Object.fromEntries(Object.keys(changes).map(field => [field, map[field as keyof PixelTilemapGeometryChanges]]));
  if (PixelTilemapGeometryChangesInputSchema.safeParse(prior).success) return { kind: 'pixel.tilemap.geometry.replace', mapId: map.id, changes, expectedRevision: map.revision };
  const asset = structuredClone(map); Object.assign(asset, changes); return { kind: 'pixel.asset.replace', asset, expectedRevision: map.revision };
}
