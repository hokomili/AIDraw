import { resolveMapObjectSelection } from '../common/map-object-selection';
import { createId, type CollisionShape, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { mapObjectLayerWriteError } from './map-object-editing';
import { mapObjectReplacementOperation } from '../common/map-object-replacement';
import type { useEditorStore } from './store';

type CreationState = Pick<ReturnType<typeof useEditorStore.getState>, 'snapshot' | 'selectedMapObjectOwner' | 'selectedEntityIds' | 'selectedTool' | 'canvasAnimation' | 'apply' | 'notify' | 'setSelectedMapObject'>;
interface CreationHost {
  getState(): CreationState;
  subscribe(listener: (state: CreationState) => void): () => void;
}
export interface MapObjectCreationLifetime {
  mounted: boolean;
  pending: boolean;
  retire?: () => void;
}

/** Create on the observed map, then follow the new object only while its initiating choice remains current. */
export async function createSelectedMapObject(host: CreationHost, lifetime: MapObjectCreationLifetime, document: PixelDocument, map: PixelTilemap, layerId: string, type: CollisionShape['type'], onCurrentCommit?: (objectId: string) => void): Promise<boolean> {
  const initial = host.getState();
  const scopeMatches = (state: CreationState) => {
    const live = state.snapshot?.activeDocument;
    return lifetime.mounted && live?.kind === 'pixel' && live.id === document.id && live.activeAssetId === map.id;
  };
  if (lifetime.pending || !scopeMatches(initial) || initial.snapshot?.activeDocument?.revision !== document.revision) return false;
  const active = initial.snapshot.activeDocument;
  if (active.kind !== 'pixel' || active.pixelAssets[map.id]?.revision !== map.revision) return false;
  const error = mapObjectLayerWriteError(map, layerId);
  if (error) { initial.notify(error, 'warning'); return false; }
  const layer = map.layers[layerId];
  if (layer?.type !== 'object') return false;
  const selected = initial.selectedEntityIds.at(-1);
  if (initial.selectedMapObjectOwner ? resolveMapObjectSelection(document.id, map, selected, initial.selectedMapObjectOwner)?.layerId !== layerId : selected !== layerId && resolveMapObjectSelection(document.id, map, selected)?.layerId !== layerId) return false;
  const object: CollisionShape = {
    id: createId('map-object'), type, x: 0, y: 0, width: map.tileWidth, height: map.tileHeight,
    ...(type === 'polygon' || type === 'polyline' ? { points: [{ x: 0, y: 0 }, { x: map.tileWidth, y: 0 }, { x: map.tileWidth, y: map.tileHeight }, { x: 0, y: map.tileHeight }] } : {}),
    properties: {},
  };
  const objects = [...(layer.objects ?? []), object];
  const selection = initial.selectedEntityIds; const selectionOwner = initial.selectedMapObjectOwner; const tool = initial.selectedTool; const frame = initial.canvasAnimation?.activeFrameId;
  const matches = (state: CreationState) => scopeMatches(state) && state.selectedEntityIds === selection && state.selectedMapObjectOwner === selectionOwner && state.selectedTool === tool && state.canvasAnimation?.activeFrameId === frame
    && (state.snapshot?.activeDocument?.revision === document.revision || state.snapshot?.activeDocument?.revision === document.revision + 1);
  let owned = true;
  const unsubscribe = host.subscribe((state) => { if (!matches(state)) owned = false; });
  lifetime.retire = () => { owned = false; unsubscribe(); };
  lifetime.pending = true;
  try {
    const committed = await initial.apply('Add map object', [mapObjectReplacementOperation(map, layerId, objects)], document.id, document.revision);
    if (committed && owned && matches(host.getState())) { initial.setSelectedMapObject({ documentId: document.id, mapId: map.id, layerId, objectId: object.id }); onCurrentCommit?.(object.id); }
    return committed;
  } catch {
    if (scopeMatches(host.getState())) initial.notify('The new map object could not be confirmed. Check the map before adding it again.', 'warning');
    return false;
  } finally { unsubscribe(); lifetime.retire = undefined; lifetime.pending = false; }
}
