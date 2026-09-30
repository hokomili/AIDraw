import { MapObjectsInputSchema, requireWritableMapObjectLayer, type CanvasOperation, type MapObject, type PixelTilemap } from '@aidraw/core';

type MapObjectReplacement = Extract<CanvasOperation, { kind: 'pixel.tilemap.objects.replace' | 'pixel.asset.replace' }>;

/** Use the compact delta only when its prior array has an exact strict inverse. */
export function mapObjectReplacementOperation(map: PixelTilemap, layerId: string, objects: MapObject[]): MapObjectReplacement {
  const layer = requireWritableMapObjectLayer(map, layerId);
  if (MapObjectsInputSchema.safeParse(layer.objects).success) return { kind: 'pixel.tilemap.objects.replace', mapId: map.id, layerId, objects, expectedRevision: map.revision };
  const asset = structuredClone(map); asset.layers[layerId].objects = structuredClone(objects);
  return { kind: 'pixel.asset.replace', asset, expectedRevision: map.revision };
}
