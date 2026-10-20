import type { MapObjectSelection } from '../common/map-object-selection';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PixelAsset, PixelDocument } from '@aidraw/core';
import { useEditorStore } from './store';

interface FocusRequest {
  owner: { active: boolean; scope: string };
  documentRevision: number;
  assetRevision: number;
  layerId: string;
  objectId: string;
  index: number;
  button: HTMLButtonElement;
  selection?: string;
  selectionOwner?: MapObjectSelection;
  tool: ReturnType<typeof useEditorStore.getState>['selectedTool'];
  frame?: string;
  focused: boolean;
  disposeBlur(): void;
}
export type MapObjectDeletionFocusCompletion = (() => void) & { dispose(): void };

/** Recover only the focus lost by a confirmed deletion that still owns its UI choice. */
export function useMapObjectDeletionFocus(document: PixelDocument, asset: PixelAsset | undefined, selected: string | undefined, objectButtons: RefObject<Map<string, HTMLButtonElement>>, layerButtons: RefObject<Map<string, HTMLButtonElement>>, selectedOwner?: MapObjectSelection) {
  const scope = JSON.stringify([document.id, asset?.id, asset?.type]);
  const lifetime = useRef<FocusRequest['owner'] | undefined>(undefined);
  const request = useRef<FocusRequest | undefined>(undefined);
  const cleanups = useRef(new Set<() => void>());
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    const pendingCleanups = cleanups.current; const owner = { active: true, scope }; lifetime.current = owner;
    return () => { owner.active = false; if (lifetime.current === owner) lifetime.current = undefined; request.current = undefined; for (const cleanup of pendingCleanups) cleanup(); };
  }, [scope]);
  useLayoutEffect(() => {
    const pending = request.current;
    if (!pending) return;
    const state = useEditorStore.getState(); const live = state.snapshot?.activeDocument;
    const layer = asset?.type === 'tilemap' && Object.hasOwn(asset.layers, pending.layerId) ? asset.layers[pending.layerId] : undefined;
    if (!pending.owner.active || pending.owner !== lifetime.current || !pending.focused || asset?.type !== 'tilemap' || layer?.type !== 'object' || selected !== pending.selection || state.selectedEntityId !== pending.selection || state.selectedMapObjectOwner !== pending.selectionOwner
      || state.selectedTool !== pending.tool || state.canvasAnimation?.activeFrameId !== pending.frame || live?.kind !== 'pixel' || live.id !== document.id || live.activeAssetId !== asset.id) { request.current = undefined; pending.disposeBlur(); return; }
    // A commit reply may precede the corresponding renderer snapshot. Keep the
    // request only while that exact observed source still has focus.
    if (document.revision === pending.documentRevision && asset.revision === pending.assetRevision && pending.button.isConnected && pending.button.ownerDocument.activeElement === pending.button) return;
    request.current = undefined;
    pending.disposeBlur();
    if (document.revision !== pending.documentRevision + 1 || asset.revision !== pending.assetRevision + 1 || live.revision !== document.revision
      || pending.button.isConnected || pending.button.ownerDocument.activeElement !== pending.button.ownerDocument.body) return;
    const objects = layer.objects ?? [];
    if (objects.some((object) => object.id === pending.objectId)) return;
    const nextId = objects.find((object) => object.id === selected)?.id ?? objects[Math.max(0, Math.min(pending.index, objects.length - 1))]?.id;
    const target = nextId ? objectButtons.current.get(nextId) : layerButtons.current.get(layer.id);
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [document, asset, selected, scope, objectButtons, layerButtons, selectedOwner, version]);
  return (layerId: string, objectId: string, button: HTMLButtonElement): MapObjectDeletionFocusCompletion | undefined => {
    const owner = lifetime.current;
    if (!owner?.active || owner.scope !== scope || asset?.type !== 'tilemap' || !button.isConnected || button.ownerDocument.activeElement !== button) return;
    const layer = Object.hasOwn(asset.layers, layerId) ? asset.layers[layerId] : undefined;
    const index = layer?.type === 'object' ? layer.objects?.findIndex((object) => object.id === objectId) ?? -1 : -1;
    if (index < 0) return;
    const state = useEditorStore.getState();
    let disposed = false;
    const onBlur = (event: FocusEvent) => {
      if (!button.isConnected) return;
      const live = useEditorStore.getState().snapshot?.activeDocument;
      const currentMap = live?.kind === 'pixel' && Object.hasOwn(live.pixelAssets, asset.id) ? live.pixelAssets[asset.id] : undefined;
      const currentLayer = currentMap?.type === 'tilemap' && Object.hasOwn(currentMap.layers, layerId) ? currentMap.layers[layerId] : undefined;
      // Chromium can blur a removed control before marking it disconnected.
      // A connected destination is a later focus choice; a destination-less
      // blur is ours only after the exact deletion snapshot is observable.
      const ownRemoval = live?.id === document.id && live.revision === document.revision + 1 && currentMap?.revision === asset.revision + 1
        && currentLayer?.type === 'object' && !currentLayer.objects?.some((object) => object.id === objectId);
      if (event.relatedTarget || !ownRemoval) pending.focused = false;
    };
    const disposeBlur = () => { if (!disposed) { disposed = true; pending.focused = false; button.removeEventListener('blur', onBlur); cleanups.current.delete(disposeBlur); } };
    const pending: FocusRequest = { owner, documentRevision: document.revision, assetRevision: asset.revision, layerId, objectId, index, button, selection: state.selectedEntityId === objectId ? layerId : state.selectedEntityId, selectionOwner: state.selectedEntityId === objectId ? undefined : state.selectedMapObjectOwner, tool: state.selectedTool, frame: state.canvasAnimation?.activeFrameId, focused: true, disposeBlur };
    button.addEventListener('blur', onBlur); cleanups.current.add(disposeBlur);
    return Object.assign(() => { if (owner.active && pending.focused) { request.current = pending; setVersion((value) => value + 1); } }, { dispose: () => { if (request.current !== pending) disposeBlur(); } });
  };
}
