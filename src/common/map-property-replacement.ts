import { PropertiesInputSchema, type CanvasOperation, type PixelTilemap } from '@aidraw/core';

type MapPropertyReplacement = Extract<CanvasOperation, { kind: 'pixel.tilemap.properties.replace' | 'pixel.asset.replace' }>;

/** Preserve the complete-map fallback when prior scalar metadata lacks a strict inverse. */
export function mapPropertyReplacementOperation(map: PixelTilemap, properties: PixelTilemap['properties']): MapPropertyReplacement {
  if (PropertiesInputSchema.safeParse(map.properties).success) return { kind: 'pixel.tilemap.properties.replace', mapId: map.id, properties, expectedRevision: map.revision };
  const asset = structuredClone(map); asset.properties = structuredClone(properties);
  return { kind: 'pixel.asset.replace', asset, expectedRevision: map.revision };
}
