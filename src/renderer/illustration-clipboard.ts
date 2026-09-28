import type { AIDrawDesktopAPI } from '../common/contracts';
import type { useEditorStore } from './store';

type ClipboardState = Pick<ReturnType<typeof useEditorStore.getState>,
  'snapshot' | 'selectedEntityIds' | 'selectedTool' | 'apply' | 'setSelectedEntities' | 'notify'
>;
interface ClipboardHost {
  getState(): ClipboardState;
  subscribe(listener: (state: ClipboardState) => void): () => void;
  copySelection: AIDrawDesktopAPI['copySelection'];
  pasteClipboard: AIDrawDesktopAPI['pasteClipboard'];
}

/** One transfer at a time; cancellation retires deletion, not an in-flight OS write. */
export function createIllustrationClipboardActions(host: ClipboardHost) {
  let pending = false;
  let disposed = false;
  let retire = () => undefined as void;
  let unsubscribe = () => undefined as void;
  return {
    cancel() { retire(); },
    dispose() { disposed = true; retire(); unsubscribe(); },
    async paste(): Promise<void> {
      if (disposed) return;
      retire();
      if (pending) {
        host.getState().notify('The previous clipboard transfer is still finishing. Try again when it completes.', 'info');
        return;
      }
      const state = host.getState(); const document = state.snapshot?.activeDocument;
      if (document?.kind !== 'illustration') return;
      pending = true;
      try {
        const response = await host.pasteClipboard({ documentId: document.id, revision: document.revision });
        if (!disposed && host.getState().snapshot?.activeDocument?.id === document.id) {
          const committed = response.status === 'committed' || response.status === 'duplicate';
          state.notify(committed ? 'Pasted editable artwork.' : (response.message ?? 'Nothing to paste.'), committed ? 'success' : 'warning');
        }
      } catch {
        if (!disposed) state.notify('Paste completion could not be confirmed. Check the document before trying again.', 'warning');
      } finally { pending = false; }
    },
    async copy(cut: boolean): Promise<void> {
      if (disposed) return;
      if (pending) {
        retire();
        host.getState().notify('The previous clipboard transfer is still finishing. Try again when it completes.', 'info');
        return;
      }
      const state = host.getState(); const document = state.snapshot?.activeDocument;
      if (document?.kind !== 'illustration') return;
      const selection = state.selectedEntityIds; const tool = state.selectedTool;
      const ids = selection.filter((id) => document.objects[id]);
      if (!ids.length) { state.notify('Select artwork before copying.', 'warning'); return; }
      const operations = ids.map((objectId) => ({ kind: 'illustration.object.delete' as const, objectId, expectedRevision: document.objects[objectId].revision }));
      let current = true;
      let applying = false;
      const matches = (live: ClipboardState) => live.snapshot?.activeDocument?.id === document.id
        && live.snapshot.activeDocument.kind === 'illustration'
        && (live.snapshot.activeDocument.revision === document.revision || (applying && live.snapshot.activeDocument.revision === document.revision + 1))
        && live.selectedEntityIds === selection && live.selectedTool === tool;
      retire = () => { current = false; };
      unsubscribe = host.subscribe((live) => { if (!matches(live)) current = false; });
      pending = true;
      try {
        const result = await host.copySelection(ids, { documentId: document.id, revision: document.revision });
        if (!result.copied) {
          if (!disposed) state.notify('Nothing was copied. The artwork was kept.', 'warning');
          return;
        }
        if (!cut) { if (!disposed) state.notify('Copied editable artwork, SVG, and PNG.', 'success'); return; }
        if (!current || !matches(host.getState())) {
          if (!disposed) state.notify('Artwork was copied, but Cut was cancelled because the editing context changed.', 'info');
          return;
        }
        applying = true;
        const committed = await state.apply('Cut objects', operations, document.id, document.revision);
        if (committed && current && matches(host.getState())) state.setSelectedEntities([]);
      } catch {
        if (!disposed) state.notify(applying
          ? 'Cut completion could not be confirmed. Check the document before trying again.'
          : 'The selection could not be copied. Nothing was cut.', 'warning');
      } finally {
        unsubscribe(); unsubscribe = () => undefined; retire = () => undefined; pending = false;
      }
    },
  };
}
