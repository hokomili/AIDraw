import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AIDrawDocument } from '@aidraw/core';
import { createSelectedPixelLayer, type PixelLayerCreationLifetime } from './pixel-layer-creation';
import { useEditorStore } from './store';

interface CreationOwner extends PixelLayerCreationLifetime { scope: string }
interface FocusRequest {
  owner: CreationOwner;
  source: HTMLButtonElement;
  layerId?: string;
  documentRevision: number;
  assetRevision: number;
  selection?: string[];
  active: boolean;
  dispose(): void;
  matches(): boolean;
}

/** Own the Add control through confirmation and the corresponding layer-row render. */
export function usePixelLayerCreation(document: AIDrawDocument, enabled: boolean, buttons: RefObject<Map<string, HTMLButtonElement>>) {
  const asset = document.kind === 'pixel' ? document.pixelAssets[document.activeAssetId] : undefined;
  const scope = JSON.stringify([document.id, asset?.id, asset?.type, enabled]);
  const lifetime = useRef<CreationOwner | undefined>(undefined);
  const requests = useRef(new Set<FocusRequest>());
  const request = useRef<FocusRequest | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    const owner: CreationOwner = { scope, mounted: enabled, pending: false }; lifetime.current = owner; setPending(false);
    const ownedRequests = requests.current;
    return () => { owner.mounted = false; owner.retire?.(); for (const focus of ownedRequests) if (focus.owner === owner) focus.dispose(); if (lifetime.current === owner) lifetime.current = undefined; };
  }, [scope, enabled]);
  useLayoutEffect(() => {
    const focus = request.current;
    if (!focus) return;
    if (!focus.active || !focus.owner.mounted || lifetime.current !== focus.owner || !focus.matches()) { focus.dispose(); return; }
    if (document.kind !== 'pixel' || !asset || asset.type === 'tileset') { focus.dispose(); return; }
    if (document.revision === focus.documentRevision && asset.revision === focus.assetRevision) return;
    if (document.revision !== focus.documentRevision + 1 || asset.revision !== focus.assetRevision + 1) { focus.dispose(); return; }
    // A reply may precede the snapshot. Focus only the exact committed row.
    const target = buttons.current.get(focus.layerId!);
    if (!Object.hasOwn(asset.layers, focus.layerId!) || !target?.isConnected) { focus.dispose(); return; }
    focus.dispose(); target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [document, asset, buttons, version]);

  const addLayer = async (kind: 'pixel' | 'tile' | 'object' | 'group', source?: HTMLButtonElement) => {
    const owner = lifetime.current;
    if (!owner?.mounted || owner.scope !== scope || owner.pending || document.kind !== 'pixel' || !asset || asset.type === 'tileset') return false;
    const initial = useEditorStore.getState(); const tool = initial.selectedTool; const frame = initial.canvasAnimation?.activeFrameId; const panel = initial.rightPanel;
    let focus: FocusRequest | undefined; let unsubscribe: (() => void) | undefined;
    if (source?.isConnected && source.ownerDocument.activeElement === source) {
      const dispose = () => { if (!focus?.active) return; focus.active = false; source.removeEventListener('blur', onBlur); source.ownerDocument.removeEventListener('focusin', onFocus); unsubscribe?.(); requests.current.delete(focus); if (request.current === focus) request.current = undefined; };
      const onBlur = () => { owner.retire?.(); dispose(); };
      const onFocus = (event: FocusEvent) => { if (event.target !== source) { owner.retire?.(); dispose(); } };
      focus = { owner, source, documentRevision: document.revision, assetRevision: asset.revision, active: true, dispose, matches: () => {
        const state = useEditorStore.getState(); const live = state.snapshot?.activeDocument;
        const current = live?.kind === 'pixel' && Object.hasOwn(live.pixelAssets, asset.id) ? live.pixelAssets[asset.id] : undefined;
        return owner.mounted && lifetime.current === owner && source.isConnected && source.ownerDocument.activeElement === source && state.selectedEntityIds === focus!.selection && state.selectedEntityId === focus!.layerId
          && state.selectedTool === tool && state.canvasAnimation?.activeFrameId === frame && state.rightPanel === panel && !state.workspaceLayoutPreferences.inspectorCollapsed
          && live?.kind === 'pixel' && live.id === document.id && live.activeAssetId === asset.id && current?.type === asset.type
          && ((live.revision === document.revision && current.revision === asset.revision) || (live.revision === document.revision + 1 && current.revision === asset.revision + 1 && Object.hasOwn(current.layers, focus!.layerId!)));
      } };
      source.addEventListener('blur', onBlur); source.ownerDocument.addEventListener('focusin', onFocus); requests.current.add(focus);
    }
    setPending(true);
    try {
      return await createSelectedPixelLayer(useEditorStore, owner, document, asset, kind, layerId => {
        if (!focus?.active || !owner.mounted) return;
        focus.layerId = layerId; focus.selection = useEditorStore.getState().selectedEntityIds;
        if (!focus.matches()) { focus.dispose(); return; }
        unsubscribe = useEditorStore.subscribe(() => { if (!focus!.matches()) focus!.dispose(); });
        request.current?.dispose(); request.current = focus; setVersion(value => value + 1);
      });
    } finally { if (request.current !== focus) focus?.dispose(); if (lifetime.current === owner) setPending(false); }
  };
  return { addLayer, pending };
}
