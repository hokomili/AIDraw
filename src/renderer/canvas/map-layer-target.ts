import type { PixelTilemap, TilemapLayer } from '@aidraw/core';
import { composedVisibleTilemapLayers, type ComposedTilemapLayer } from '../../common/tilemap-layer-composition';

function writableAncestry(map: PixelTilemap, layer: TilemapLayer): boolean {
  const visited = new Set<string>();
  let current: TilemapLayer | undefined = layer;
  while (current) {
    if (visited.has(current.id) || !current.visible || current.locked) return false;
    visited.add(current.id);
    if (!current.parentId) return true;
    current = map.layers[current.parentId];
    if (!current || current.type !== 'group') return false;
  }
  return false;
}

/** An explicit map-layer selection never redirects painting to another layer. */
export function resolveWritableMapTileLayer(
  map: PixelTilemap,
  selectedEntityId: string | undefined,
  visibleLayers: readonly ComposedTilemapLayer[] = composedVisibleTilemapLayers(map),
): ComposedTilemapLayer | undefined {
  const selected = selectedEntityId ? map.layers[selectedEntityId] : undefined;
  return visibleLayers.find((entry) => (
    (!selected || entry.layer.id === selected.id)
    && entry.layer.type === 'tile'
    && writableAncestry(map, entry.layer)
  ));
}
