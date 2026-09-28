import type { useEditorStore } from './store';

type DeleteState = Pick<ReturnType<typeof useEditorStore.getState>,
  'snapshot' | 'selectedEntityIds' | 'selectedTool' | 'apply' | 'setSelectedEntities' | 'notify'
>;
interface DeleteHost {
  getState(): DeleteState;
  subscribe(listener: (state: DeleteState) => void): () => void;
}

/** A confirmed deletion may clear only the selection that initiated it. */
export function createIllustrationDeleteActions(host: DeleteHost) {
  let pending = false;
  let disposed = false;
  let retire = () => undefined as void;
  let unsubscribe = () => undefined as void;
  return {
    cancel() { retire(); },
    dispose() { disposed = true; retire(); unsubscribe(); },
    async run(): Promise<void> {
      if (pending || disposed) return;
      const state = host.getState(); const document = state.snapshot?.activeDocument;
      if (document?.kind !== 'illustration') return;
      const selection = state.selectedEntityIds; const tool = state.selectedTool;
      const operations = selection.filter((id) => document.objects[id]).map((objectId) => ({
        kind: 'illustration.object.delete' as const, objectId, expectedRevision: document.objects[objectId].revision,
      }));
      if (!operations.length) return;
      let current = true;
      const matches = (live: DeleteState) => live.snapshot?.activeDocument?.id === document.id
        && live.snapshot.activeDocument.kind === 'illustration'
        && (live.snapshot.activeDocument.revision === document.revision || live.snapshot.activeDocument.revision === document.revision + 1)
        && live.selectedEntityIds === selection && live.selectedTool === tool;
      retire = () => { current = false; };
      unsubscribe = host.subscribe((live) => { if (!matches(live)) current = false; });
      pending = true;
      try {
        const committed = await state.apply('Delete objects', operations, document.id, document.revision);
        if (committed && current && matches(host.getState())) state.setSelectedEntities([]);
      } catch {
        if (!disposed) state.notify('Deletion completion could not be confirmed. Check the document before trying again.', 'warning');
      } finally {
        unsubscribe(); unsubscribe = () => undefined; retire = () => undefined; pending = false;
      }
    },
  };
}
