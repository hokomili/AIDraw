import type { CanvasOperation, PixelDocument } from '@aidraw/core';
import type { useEditorStore } from './store';

type DeletionState = Pick<ReturnType<typeof useEditorStore.getState>, 'snapshot' | 'selectedEntityId' | 'selectedTool' | 'canvasAnimation' | 'apply' | 'notify' | 'setSelectedEntity'>;
interface DeletionHost {
  getState(): DeletionState;
  subscribe(listener: (state: DeletionState) => void): () => void;
  isCurrent(): boolean;
  onCurrentCommit?(): void;
}

/** Move selection only after a confirmed deletion still owns the initiating UI choice. */
export async function applyPixelDeletionSelection(host: DeletionHost, document: PixelDocument, label: string, operations: CanvasOperation[], removedIds: ReadonlySet<string>, fallback?: string): Promise<boolean> {
  const initial = host.getState();
  const selected = initial.selectedEntityId; const tool = initial.selectedTool; const frame = initial.canvasAnimation?.activeFrameId;
  const scopeMatches = (state: DeletionState) => {
    const live = state.snapshot?.activeDocument;
    return host.isCurrent() && live?.kind === 'pixel' && live.id === document.id && live.activeAssetId === document.activeAssetId;
  };
  if (!scopeMatches(initial)) return false;
  const matches = (state: DeletionState) => scopeMatches(state)
    && state.selectedEntityId === selected && state.selectedTool === tool && state.canvasAnimation?.activeFrameId === frame
    && (state.snapshot?.activeDocument?.revision === document.revision || state.snapshot?.activeDocument?.revision === document.revision + 1);
  let current = matches(initial);
  const unsubscribe = host.subscribe((state) => { if (!matches(state)) current = false; });
  try {
    const committed = await initial.apply(label, operations, document.id, document.revision);
    if (committed && current && matches(host.getState())) {
      if (selected && removedIds.has(selected)) initial.setSelectedEntity(fallback);
      host.onCurrentCommit?.();
    }
    return committed;
  } catch {
    if (scopeMatches(host.getState())) initial.notify('The deletion could not be confirmed. Check the current layers before trying again.', 'warning');
    return false;
  } finally { unsubscribe(); }
}
