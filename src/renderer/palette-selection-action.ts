import type { CanvasOperation, PixelDocument } from '@aidraw/core';
import type { useEditorStore } from './store';

type PaletteState = Pick<ReturnType<typeof useEditorStore.getState>, 'snapshot' | 'pixelIndex' | 'primaryColor' | 'selectedTool' | 'canvasAnimation' | 'apply' | 'notify'>;
interface PaletteActionHost {
  getState(): PaletteState;
  subscribe(listener: (state: PaletteState) => void): () => void;
  isCurrent(): boolean;
}

/** Canonical success permits UI follow-up only while the original palette choice still owns it. */
export async function applyPaletteSelectionEdit(host: PaletteActionHost, document: PixelDocument, index: number, label: string, operations: CanvasOperation[], onConfirmed: () => void): Promise<boolean> {
  const initial = host.getState();
  if (!host.isCurrent() || initial.snapshot?.activeDocumentId !== document.id || !Object.is(initial.pixelIndex, index)) return false;
  const color = initial.primaryColor; const tool = initial.selectedTool; const frameId = initial.canvasAnimation?.activeFrameId;
  let current = true;
  const matches = (state: PaletteState) => {
    const live = state.snapshot?.activeDocument;
    return host.isCurrent() && live?.kind === 'pixel' && live.id === document.id && live.activeAssetId === document.activeAssetId
      && (live.revision === document.revision || live.revision === document.revision + 1)
      && Object.is(state.pixelIndex, index) && state.primaryColor === color && state.selectedTool === tool && state.canvasAnimation?.activeFrameId === frameId;
  };
  const unsubscribe = host.subscribe((state) => { if (!matches(state)) current = false; });
  try {
    const committed = await initial.apply(label, operations, document.id, document.revision);
    if (committed && current && matches(host.getState())) onConfirmed();
    return committed;
  } catch {
    if (host.isCurrent() && host.getState().snapshot?.activeDocumentId === document.id) initial.notify('The palette edit could not be confirmed. Check the palette before trying again.', 'warning');
    return false;
  } finally {
    unsubscribe();
  }
}
