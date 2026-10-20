import { resolveMapObjectSelection, type MapObjectSelection } from '../common/map-object-selection';
import { requireWritableMapObjectLayer, type CanvasOperation, type MapObject, type PixelTilemap } from '@aidraw/core';
import { transformMapObject } from '../common/map-objects';
import { mapObjectReplacementOperation } from '../common/map-object-replacement';
import { runCurrentPixelLockAction } from '../common/pixel-gesture';
import type { PixelSelectionAction } from '../common/pixel-selection-action';

interface MapObjectNudgeContext {
  map: PixelTilemap | undefined;
  tool: string;
  selectedEntityId: string | undefined;
  documentId?: string;
  selectionOwner?: MapObjectSelection;
  sourceCurrent: () => boolean;
  beginAction: () => PixelSelectionAction;
  isCurrent: (action: PixelSelectionAction) => boolean;
  acquireLock: (mapId: string) => Promise<{ acquired: boolean; lockId?: string; reason?: string }>;
  apply: (operation: CanvasOperation, documentRevision: number) => Promise<boolean>;
  releaseLock: (lockId: string) => Promise<unknown>;
  notify: (message: string, kind: 'warning') => void;
}

function selectedMapObject(map: PixelTilemap, selectedEntityId: string | undefined, owner?: MapObjectSelection, documentId = ''): { layerId: string; object: MapObject } | undefined {
  const found = resolveMapObjectSelection(documentId, map, selectedEntityId, owner);
  if (!found) {
    if (selectedEntityId && Object.values(map.layers).some(layer => layer.type === 'object' && layer.objects?.some(object => object.id === selectedEntityId))) throw new Error('The map-object selection is ambiguous.');
    return;
  }
  const layer = requireWritableMapObjectLayer(map, found.layerId);
  let root = layer;
  while (root.parentId) root = map.layers[root.parentId];
  if (!map.layerIds.includes(root.id)) throw new Error('The selected map object is outside the map layer tree.');
  return found;
}

/** Prepare only selection ownership; command work starts after the canvas admits this key. */
export function prepareMapObjectKeyboardNudge(context: MapObjectNudgeContext, offset: { x: number; y: number }): (() => Promise<void>) | undefined {
  const { map } = context;
  if (!map || context.tool !== 'select' || !context.sourceCurrent()) return;
  let target: ReturnType<typeof selectedMapObject>;
  try { target = selectedMapObject(map, context.selectedEntityId, context.selectionOwner, context.documentId); }
  catch (error) {
    const message = `${error instanceof Error ? error.message : 'The selected map object is not writable.'} Nothing was moved.`;
    return async () => { if (context.sourceCurrent()) context.notify(message, 'warning'); };
  }
  if (!target) return;
  const { layerId, object } = target;
  return async () => {
    if (!context.sourceCurrent()) return;
    const action = context.beginAction();
    if (!context.isCurrent(action)) return;
    const layer = map.layers[layerId];
    const moved = transformMapObject(object, 'move', offset);
    const operation = mapObjectReplacementOperation(map, layerId, (layer.objects ?? []).map(entry => entry === object ? moved : entry));
    const lock = context.acquireLock(map.id).then(result => {
      if (!result.acquired && context.isCurrent(action)) context.notify(result.reason ?? 'The map-object lock is unavailable. Nothing was moved.', 'warning');
      return result;
    });
    await runCurrentPixelLockAction(lock, () => context.isCurrent(action), () => context.apply(operation, action.context.documentRevision), context.releaseLock);
  };
}
