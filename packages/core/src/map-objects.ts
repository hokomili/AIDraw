import type { PixelTilemap, TilemapLayer } from './model';

/** Require the exact object layer and its complete writable group ancestry. */
export function requireWritableMapObjectLayer(map: PixelTilemap, layerId: string): TilemapLayer {
  if (!Object.hasOwn(map.layers, layerId)) throw new Error(`Object layer ${layerId} no longer exists.`);
  const layer = map.layers[layerId];
  if (layer.type !== 'object') throw new Error(`Layer ${layerId} is not an object layer.`);
  const visited = new Set<string>();
  let current = layer;
  while (true) {
    if (visited.has(current.id)) throw new Error(`Layer ${layerId} has a cyclic group ancestry.`);
    visited.add(current.id);
    if (!current.visible) throw new Error(`Layer “${current.name}” is hidden. Show it before editing tile objects.`);
    if (current.locked) throw new Error(`Layer “${current.name}” is locked. Unlock it before editing tile objects.`);
    if (!current.parentId) break;
    if (!Object.hasOwn(map.layers, current.parentId)) throw new Error(`Layer ${layerId} references a missing parent group.`);
    current = map.layers[current.parentId];
    if (current.type !== 'group') throw new Error(`Layer ${layerId} has a non-group parent.`);
  }
  return layer;
}
