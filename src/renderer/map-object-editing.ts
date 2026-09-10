import type { CollisionShape, PixelTilemap } from '@aidraw/core';
import { requireWritableTileObjectLayer } from '../common/tile-object-authoring';

/** Type changes retain authored geometry; they do not invent an outline. */
export function mapObjectTypeError(object: CollisionShape, type: CollisionShape['type'], creationAction = '+ Object'): string | undefined {
  if ((type === 'polygon' || type === 'polyline') && (object.points?.length ?? 0) < 2) {
    return `Requires existing points. Use ${creationAction} to create a new polygon or polyline.`;
  }
  if ((type === 'rectangle' || type === 'ellipse') && (object.width === undefined || object.height === undefined)) {
    return `Requires width and height. Set both dimensions or use ${creationAction} to create a new shape.`;
  }
  return undefined;
}

export function changeMapObjectType(object: CollisionShape, type: CollisionShape['type'], creationAction = '+ Object'): CollisionShape {
  const error = mapObjectTypeError(object, type, creationAction);
  if (error) throw new Error(error);
  return { ...object, type };
}

export function mapObjectLayerWriteError(map: PixelTilemap, layerId: string): string | undefined {
  try {
    requireWritableTileObjectLayer(map, layerId);
    return undefined;
  } catch {
    return 'Map objects require a visible, unlocked object layer and valid, visible, unlocked parent groups.';
  }
}
