import type { PixelDocument, PixelSprite, PixelTilemap } from '@aidraw/core';
import { planNativePixelLayerAddition } from '../common/pixel-layer-add';
import type { useEditorStore } from './store';

type CreationState = Pick<ReturnType<typeof useEditorStore.getState>, 'snapshot' | 'selectedEntityIds' | 'selectedTool' | 'canvasAnimation' | 'rightPanel' | 'workspaceLayoutPreferences' | 'apply' | 'notify' | 'setSelectedEntity'>;
interface CreationHost {
  getState(): CreationState;
  subscribe(listener: (state: CreationState) => void): () => void;
}
export interface PixelLayerCreationLifetime {
  mounted: boolean;
  pending: boolean;
  retire?: () => void;
}

/** Follow a confirmed blank layer only while the initiating editor choice remains current. */
export async function createSelectedPixelLayer(host: CreationHost, lifetime: PixelLayerCreationLifetime, document: PixelDocument, asset: PixelSprite | PixelTilemap, kind: 'pixel' | 'tile' | 'object' | 'group', onCurrentCommit?: (layerId: string) => void): Promise<boolean> {
  const initial = host.getState(); const panel = initial.rightPanel;
  const scopeMatches = (state: CreationState) => {
    const live = state.snapshot?.activeDocument;
    return lifetime.mounted && live?.kind === 'pixel' && live.id === document.id && live.activeAssetId === asset.id && state.rightPanel === panel && !state.workspaceLayoutPreferences.inspectorCollapsed;
  };
  const active = initial.snapshot?.activeDocument;
  if (lifetime.pending || (panel !== 'layers' && panel !== 'animation') || !scopeMatches(initial) || active?.kind !== 'pixel' || active.revision !== document.revision
    || !Object.hasOwn(active.pixelAssets, asset.id) || active.pixelAssets[asset.id]?.type !== asset.type || active.pixelAssets[asset.id]?.revision !== asset.revision) return false;
  if (asset.type === 'sprite' ? kind !== 'pixel' && kind !== 'group' : kind === 'pixel') return false;
  const operation = planNativePixelLayerAddition(asset, kind);
  const selection = initial.selectedEntityIds; const tool = initial.selectedTool; const frame = initial.canvasAnimation?.activeFrameId;
  const matches = (state: CreationState) => {
    if (!scopeMatches(state) || state.selectedEntityIds !== selection || state.selectedTool !== tool || state.canvasAnimation?.activeFrameId !== frame) return false;
    const live = state.snapshot!.activeDocument as PixelDocument;
    const current = Object.hasOwn(live.pixelAssets, asset.id) ? live.pixelAssets[asset.id] : undefined;
    if (current?.type !== asset.type) return false;
    if (live.revision === document.revision && current.revision === asset.revision) return true;
    return live.revision === document.revision + 1 && current.revision === asset.revision + 1 && Object.hasOwn(current.layers, operation.layer.id)
      && current.layerIds.includes(operation.layer.id) && current.layers[operation.layer.id].type === operation.layer.type;
  };
  let owned = true;
  const unsubscribe = host.subscribe(state => { if (!matches(state)) owned = false; });
  lifetime.pending = true; lifetime.retire = () => { owned = false; unsubscribe(); };
  try {
    const committed = await initial.apply('Add pixel layer', [operation], document.id, document.revision);
    if (committed && owned && matches(host.getState())) { unsubscribe(); initial.setSelectedEntity(operation.layer.id); onCurrentCommit?.(operation.layer.id); }
    return committed;
  } catch {
    if (scopeMatches(host.getState())) initial.notify('The new layer could not be confirmed. Check the layer list before adding it again.', 'warning');
    return false;
  } finally { unsubscribe(); lifetime.retire = undefined; lifetime.pending = false; }
}
