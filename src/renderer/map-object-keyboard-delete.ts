import { resolveMapObjectSelection, type MapObjectSelection } from '../common/map-object-selection';
import { requireWritableMapObjectLayer, type CanvasOperation, type PixelTilemap } from '@aidraw/core';
import { mapObjectReplacementOperation } from '../common/map-object-replacement';
import { runCurrentPixelLockAction } from '../common/pixel-gesture';
import type { PixelSelectionAction } from '../common/pixel-selection-action';

interface MapObjectDeleteContext {
  map: PixelTilemap | undefined;
  tool: string;
  selectedEntityId: string | undefined;
  documentId: string;
  selectionOwner?: MapObjectSelection;
  sourceCurrent: () => boolean;
  beginAction: () => PixelSelectionAction;
  isCurrent: (action: PixelSelectionAction, committed?: boolean) => boolean;
  acquireLock: (mapId: string) => Promise<{ acquired: boolean; lockId?: string; reason?: string }>;
  apply: (operation: CanvasOperation, documentRevision: number) => Promise<boolean>;
  releaseLock: (lockId: string) => Promise<unknown>;
  selectLayer: (layerId: string) => void;
  notify: (message: string, kind: 'warning') => void;
}

/** Resolve one layer-local object before the focused canvas admits deletion. */
export function prepareMapObjectKeyboardDelete(context: MapObjectDeleteContext): (() => Promise<void>) | undefined {
  const { map, selectedEntityId } = context;
  if (!map || context.tool !== 'select' || !context.sourceCurrent()) return;
  let target: ReturnType<typeof resolveMapObjectSelection>;
  try {
    target = resolveMapObjectSelection(context.documentId, map, selectedEntityId, context.selectionOwner);
    if (!target) {
      if (!context.selectionOwner && selectedEntityId && Object.hasOwn(map.layers, selectedEntityId)) return;
      if (selectedEntityId && Object.values(map.layers).some(layer => layer.type === 'object' && layer.objects?.some(object => object.id === selectedEntityId))) throw new Error('The map-object selection is ambiguous.');
      return;
    }
    let root = requireWritableMapObjectLayer(map, target.layerId);
    while (root.parentId) root = map.layers[root.parentId];
    if (!map.layerIds.includes(root.id)) throw new Error('The selected map object is outside the map layer tree.');
  } catch (error) {
    const message = (error instanceof Error ? error.message : 'The selected map object is not writable.') + ' Nothing was deleted.';
    return async () => { if (context.sourceCurrent()) context.notify(message, 'warning'); };
  }
  const { layerId, object } = target;
  return async () => {
    if (!context.sourceCurrent()) return;
    const action = context.beginAction();
    if (!context.isCurrent(action)) return;
    const operation = mapObjectReplacementOperation(map, layerId, (map.layers[layerId].objects ?? []).filter(entry => entry !== object));
    const lock = context.acquireLock(map.id).then(result => {
      if (!result.acquired && context.isCurrent(action)) context.notify(result.reason ?? 'The map-object lock is unavailable. Nothing was deleted.', 'warning');
      return result;
    });
    const committed = await runCurrentPixelLockAction(lock, () => context.isCurrent(action), () => context.apply(operation, action.context.documentRevision), context.releaseLock);
    if (committed && context.isCurrent(action, true)) context.selectLayer(layerId);
  };
}
