import type { MapObjectSelection } from '../common/map-object-selection';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PixelAsset, PixelDocument } from '@aidraw/core';
import { useEditorStore } from './store';

interface FocusRequest {
  owner: { active: boolean; scope: string };
  documentRevision: number;
  assetRevision: number;
  layerId: string;
  button: HTMLButtonElement;
  objectId?: string;
  selection?: string[];
  selectionOwner?: MapObjectSelection;
  tool: ReturnType<typeof useEditorStore.getState>['selectedTool'];
  frame?: string;
  active: boolean;
  dispose(): void;
}
export type MapObjectCreationFocusCompletion = ((objectId: string) => void) & { dispose(): void };

/** Follow only a confirmed creation whose initiating focused control still owns focus. */
export function useMapObjectCreationFocus(document: PixelDocument, asset: PixelAsset | undefined, selected: string | undefined, objectButtons: RefObject<Map<string, HTMLButtonElement>>, creationButton: RefObject<HTMLButtonElement | null>, selectedOwner?: MapObjectSelection) {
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
    const focus = pending.button.ownerDocument.activeElement;
    const sourceFocus = pending.button.isConnected ? focus === pending.button : focus === pending.button.ownerDocument.body;
    if (!pending.active || !pending.owner.active || pending.owner !== lifetime.current || !sourceFocus || asset?.type !== 'tilemap' || layer?.type !== 'object' || selected !== pending.objectId || state.selectedEntityId !== pending.objectId || state.selectedEntityIds !== pending.selection || state.selectedMapObjectOwner !== pending.selectionOwner
      || state.selectedTool !== pending.tool || state.canvasAnimation?.activeFrameId !== pending.frame || live?.kind !== 'pixel' || live.id !== document.id || live.activeAssetId !== asset.id) { pending.dispose(); return; }
    // Confirmation can select the new ID before its snapshot makes a row exist.
    if (document.revision === pending.documentRevision && asset.revision === pending.assetRevision) return;
    if (document.revision !== pending.documentRevision + 1 || asset.revision !== pending.assetRevision + 1 || live.revision !== document.revision || !layer.objects?.some((object) => object.id === pending.objectId)) { pending.dispose(); return; }
    const target = objectButtons.current.get(pending.objectId!);
    pending.dispose();
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [document, asset, selected, scope, objectButtons, creationButton, selectedOwner, version]);
  return (layerId: string, button: HTMLButtonElement): MapObjectCreationFocusCompletion | undefined => {
    const owner = lifetime.current;
    if (!owner?.active || owner.scope !== scope || asset?.type !== 'tilemap' || creationButton.current !== button || !button.isConnected || button.ownerDocument.activeElement !== button) return;
    const state = useEditorStore.getState(); let unsubscribe: (() => void) | undefined;
    const sourceMatches = () => {
      const current = useEditorStore.getState(); const live = current.snapshot?.activeDocument;
      const map = live?.kind === 'pixel' && Object.hasOwn(live.pixelAssets, asset.id) ? live.pixelAssets[asset.id] : undefined;
      return current.selectedEntityId === pending.objectId && current.selectedEntityIds === pending.selection && current.selectedMapObjectOwner === pending.selectionOwner && current.selectedTool === pending.tool && current.canvasAnimation?.activeFrameId === pending.frame
        && live?.kind === 'pixel' && live.id === document.id && live.activeAssetId === asset.id && map?.type === 'tilemap'
        && ((live.revision === document.revision && map.revision === asset.revision) || (live.revision === document.revision + 1 && map.revision === asset.revision + 1));
    };
    const onBlur = (event: FocusEvent) => {
      // Selecting a confirmed ID before its snapshot can remove this editor.
      if (!event.relatedTarget && creationButton.current !== button && pending.objectId && sourceMatches()) return;
      pending.dispose();
    };
    const onFocus = (event: FocusEvent) => { if (event.target !== button) pending.dispose(); };
    const dispose = () => { if (!pending.active) return; pending.active = false; button.removeEventListener('blur', onBlur); button.ownerDocument.removeEventListener('focusin', onFocus); unsubscribe?.(); cleanups.current.delete(dispose); if (request.current === pending) request.current = undefined; };
    const pending: FocusRequest = { owner, documentRevision: document.revision, assetRevision: asset.revision, layerId, button, tool: state.selectedTool, frame: state.canvasAnimation?.activeFrameId, active: true, dispose };
    button.addEventListener('blur', onBlur); button.ownerDocument.addEventListener('focusin', onFocus); cleanups.current.add(dispose);
    return Object.assign((objectId: string) => {
      if (!owner.active || !pending.active || pending.objectId) return;
      pending.objectId = objectId; pending.selection = useEditorStore.getState().selectedEntityIds; pending.selectionOwner = useEditorStore.getState().selectedMapObjectOwner;
      if (!sourceMatches()) { dispose(); return; }
      unsubscribe = useEditorStore.subscribe(() => { if (!sourceMatches()) dispose(); });
      request.current?.dispose(); request.current = pending; setVersion((value) => value + 1);
    }, { dispose: () => { if (request.current !== pending) dispose(); } });
  };
}
