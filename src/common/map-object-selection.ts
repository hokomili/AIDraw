import type { CanvasOperation, MapObject, PixelTilemap, TilemapLayer } from '@aidraw/core';

/** A renderer selection visit; the reference also retires work from an earlier visit. */
export interface MapObjectSelection {
  readonly documentId: string;
  readonly mapId: string;
  readonly layerId: string;
  readonly objectId: string;
}

export function sameMapObjectSelection(left: MapObjectSelection | undefined, right: MapObjectSelection): boolean {
  return Boolean(left && left.documentId === right.documentId && left.mapId === right.mapId && left.layerId === right.layerId && left.objectId === right.objectId);
}

function ownsMapObjectSelection(owner: MapObjectSelection, documentId: string, map: PixelTilemap, selected: string | undefined): boolean {
  return owner.documentId === documentId && owner.mapId === map.id && owner.objectId === selected;
}

/** Legacy IDs identify an object only when no layer or second object shares the ID. */
export function resolveMapObjectSelection(documentId: string, map: PixelTilemap, selected: string | undefined, owner?: MapObjectSelection): { layerId: string; object: MapObject } | undefined {
  if (!selected) return;
  if (owner && !ownsMapObjectSelection(owner, documentId, map, selected)) return;
  if (!owner && Object.hasOwn(map.layers, selected)) return;
  let result: { layerId: string; object: MapObject } | undefined;
  for (const [layerId, layer] of Object.entries(map.layers)) {
    if (layer.type !== 'object' || layer.id !== layerId || (owner && layerId !== owner.layerId)) continue;
    for (const object of layer.objects ?? []) {
      if (object.id !== selected) continue;
      if (result) return;
      result = { layerId, object };
    }
  }
  return result;
}

/** Retain the exact layer context while a removed/created object's snapshot is pending. */
export function mapObjectSelectionLayer(documentId: string, map: PixelTilemap, selected: string | undefined, owner?: MapObjectSelection): TilemapLayer | undefined {
  if (owner) {
    if (!ownsMapObjectSelection(owner, documentId, map, selected) || !Object.hasOwn(map.layers, owner.layerId)) return;
    const layer = map.layers[owner.layerId];
    return layer.type === 'object' && layer.id === owner.layerId ? layer : undefined;
  }
  if (selected && Object.hasOwn(map.layers, selected)) return map.layers[selected];
  const found = resolveMapObjectSelection(documentId, map, selected);
  return found ? map.layers[found.layerId] : undefined;
}

/** Follow explicit deletion targets; a compact caller can retain the original asset argument. */
export function mapObjectSelectionRemovedByDeletion(documentId: string, map: PixelTilemap, owner: MapObjectSelection, operations: readonly CanvasOperation[]): boolean {
  if (owner.documentId !== documentId || owner.mapId !== map.id) return false;
  let currentMap = map;
  for (const operation of operations) {
    if (operation.kind === 'pixel.asset.delete' && operation.assetId === owner.mapId) return true;
    if (operation.kind === 'pixel.asset.replace' && operation.asset.id === owner.mapId) {
      if (operation.asset.type !== 'tilemap' || !resolveMapObjectSelection(documentId, operation.asset, owner.objectId, owner)) return true;
      currentMap = operation.asset;
    }
    if (operation.kind === 'pixel.tilemap.objects.replace' && operation.mapId === owner.mapId && operation.layerId === owner.layerId && !operation.objects.some(object => object.id === owner.objectId)) return true;
    if (operation.kind === 'pixel.layer.delete' && operation.assetId === owner.mapId) {
      const seen = new Set<string>();
      let id: string | undefined = owner.layerId;
      while (id && !seen.has(id) && Object.hasOwn(currentMap.layers, id)) {
        if (id === operation.layerId) return true;
        seen.add(id); id = currentMap.layers[id].parentId;
      }
    }
  }
  return false;
}
