import type { CanvasOperation, PixelDocument } from '@aidraw/core';
import type { useEditorStore } from './store';

type PaletteState = Pick<ReturnType<typeof useEditorStore.getState>, 'snapshot' | 'pixelIndex' | 'primaryColor' | 'selectedTool' | 'canvasAnimation' | 'apply' | 'notify'>;
interface PaletteActionHost {
  signal: AbortSignal;
  getState(): PaletteState;
  subscribe(listener: (state: PaletteState) => void): () => void;
  isCurrent(): boolean;
}

/** Canonical success permits UI follow-up only while the original palette choice still owns it. */
export async function applyPaletteSelectionEdit(host: PaletteActionHost, document: PixelDocument, index: number, label: string, operations: CanvasOperation[], onConfirmed: () => void): Promise<boolean> {
  const initial = host.getState();
  if (host.signal.aborted || !host.isCurrent() || initial.snapshot?.activeDocumentId !== document.id || !Object.is(initial.pixelIndex, index)) return false;
  const color = initial.primaryColor; const tool = initial.selectedTool; const frameId = initial.canvasAnimation?.activeFrameId;
  let current = true;
  let completePublication: (() => void) | undefined;
  const matches = (state: PaletteState) => {
    const live = state.snapshot?.activeDocument;
    return !host.signal.aborted && host.isCurrent() && live?.kind === 'pixel' && live.id === document.id && live.activeAssetId === document.activeAssetId
      && (live.revision === document.revision || live.revision === document.revision + 1)
      && Object.is(state.pixelIndex, index) && state.primaryColor === color && state.selectedTool === tool && state.canvasAnimation?.activeFrameId === frameId;
  };
  const unsubscribe = host.subscribe((state) => { if (!matches(state)) current = false; completePublication?.(); });
  const retire = () => { current = false; unsubscribe(); completePublication?.(); };
  host.signal.addEventListener('abort', retire, { once: true });
  try {
    const committed = await initial.apply(label, operations, document.id, document.revision);
    if (committed && current && matches(host.getState())) {
      // The reply and canonical source publication can arrive in either order.
      await new Promise<void>((resolve, reject) => {
        completePublication = () => {
          const state = host.getState();
          if (!current || !matches(state)) { completePublication = undefined; resolve(); return; }
          if (state.snapshot?.activeDocument?.revision !== document.revision + 1) return;
          completePublication = undefined;
          try { onConfirmed(); resolve(); } catch (error) { reject(error); }
        };
        completePublication();
      });
    }
    return committed;
  } catch {
    if (!host.signal.aborted && host.isCurrent() && host.getState().snapshot?.activeDocumentId === document.id) initial.notify('The palette edit could not be confirmed. Check the palette before trying again.', 'warning');
    return false;
  } finally {
    unsubscribe();
    host.signal.removeEventListener('abort', retire);
  }
}
