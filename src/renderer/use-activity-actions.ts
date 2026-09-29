import { useLayoutEffect, useRef, useState } from 'react';
import type { AIDrawDocument, ActivityEntry } from '@aidraw/core';
import { usePointerState } from './canvas/use-pointer-state';
import { useEditorStore } from './store';

type ActivityAction = 'undo' | 'redo' | 'replay';

/** Renderer admission and completion ownership; canonical per-actor history stays in the service. */
export function useActivityActions(document: AIDrawDocument) {
  const [pending, setPending, pendingRef] = usePointerState<{ action: ActivityAction; entryId: string } | undefined>(undefined);
  const [committedSource, setCommittedSource, committedSourceRef] = usePointerState<number | undefined>(undefined);
  const [error, setError] = useState<string>();
  const lifetime = useRef({ mounted: false, retire: undefined as (() => void) | undefined });
  useLayoutEffect(() => {
    const owner = lifetime.current; owner.mounted = true;
    return () => { owner.mounted = false; owner.retire?.(); };
  }, []);
  const isCurrent = () => lifetime.current.mounted && useEditorStore.getState().snapshot?.activeDocumentId === document.id;
  const run = async (action: ActivityAction, entry: ActivityEntry) => {
    if (!isCurrent() || pendingRef.current) return;
    const state = useEditorStore.getState();
    const currentDocument = state.snapshot?.activeDocument;
    const currentEntry = currentDocument?.activity.find((candidate) => candidate.id === entry.id);
    if (!currentDocument || currentEntry?.actor.kind !== 'agent' || currentEntry.actor.id !== entry.actor.id || currentEntry.transactionId !== entry.transactionId) {
      setError('This activity is no longer available. Review the current document activity.'); return;
    }
    if (action === 'replay') {
      if (state.playbacks[`trace:${entry.transactionId}`]) return;
    } else {
      const latest = [...currentDocument.activity].reverse().find((candidate) => candidate.actor.id === entry.actor.id && candidate.actor.kind === 'agent');
      const history = state.snapshot?.agentHistories.find((candidate) => candidate.actor.id === entry.actor.id);
      if (currentDocument.revision !== document.revision || latest?.id !== entry.id || committedSourceRef.current === document.revision || !(action === 'undo' ? history?.canUndo : history?.canRedo)) {
        setError('Agent history changed. Review the latest activity before trying again.'); return;
      }
    }
    setPending({ action, entryId: entry.id }); setError(undefined);
    let owned = true;
    const current = () => owned && isCurrent();
    const unsubscribe = useEditorStore.subscribe(() => { if (!isCurrent()) owned = false; });
    const retire = () => { owned = false; unsubscribe(); };
    lifetime.current.retire = retire;
    try {
      if (action === 'replay') {
        const result = await window.aidraw.replayTrace(document.id, entry.transactionId);
        if (current() && !result.replaying) setError(result.reason ?? 'Trace replay is unavailable.');
      } else {
        const result = action === 'undo' ? await window.aidraw.undoAgent(document.id, entry.actor.id) : await window.aidraw.redoAgent(document.id, entry.actor.id);
        if (current()) {
          if (result.status === 'committed') setCommittedSource(document.revision);
          else setError(result.message ?? `Agent ${action} failed.`);
        }
      }
    } catch {
      if (current()) setError(`Agent ${action} could not be confirmed. Check the document before trying again; no request was replayed.`);
    } finally {
      retire();
      if (lifetime.current.retire === retire) {
        lifetime.current.retire = undefined;
        if (lifetime.current.mounted) setPending(undefined);
      }
    }
  };
  return { pending, error, historyAwaitingRefresh: committedSource === document.revision, run };
}
