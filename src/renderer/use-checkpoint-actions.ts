import { useLayoutEffect, useRef, useState } from 'react';
import type { CheckpointComparisonResult, DocumentCheckpointSummary } from '../common/contracts';
import { usePointerState } from './canvas/use-pointer-state';
import { useEditorStore } from './store';

type Action = 'save' | 'compare' | 'restore' | 'merge' | 'delete';

/** One mounted document panel owns its drafts and the completion of its checkpoint requests. */
export function useCheckpointActions(documentId: string) {
  const [name, updateName, nameRef] = usePointerState('');
  const [comparison, setComparison, comparisonRef] = usePointerState<CheckpointComparisonResult | undefined>(undefined);
  const [pending, setPending, pendingRef] = usePointerState<Action | undefined>(undefined);
  const [error, setError] = useState<string>();
  const lifetime = useRef({ mounted: false, retire: undefined as (() => void) | undefined });
  useLayoutEffect(() => {
    const owner = lifetime.current;
    owner.mounted = true;
    return () => { owner.mounted = false; owner.retire?.(); };
  }, []);
  const isCurrent = () => lifetime.current.mounted && useEditorStore.getState().snapshot?.activeDocumentId === documentId;
  const available = (checkpoint: DocumentCheckpointSummary) => checkpoint.documentId === documentId &&
    useEditorStore.getState().snapshot?.checkpoints.some((entry) => entry.id === checkpoint.id && entry.documentId === documentId);
  const requireAvailable = (checkpoint: DocumentCheckpointSummary) => {
    if (available(checkpoint)) return true;
    if (isCurrent() && !pendingRef.current && checkpoint.documentId === documentId) {
      setError('This checkpoint is no longer available. Close its comparison and choose a current checkpoint.');
    }
    return false;
  };
  const run = async (action: Action, work: (current: () => boolean) => Promise<void>) => {
    if (!isCurrent() || pendingRef.current) return;
    setPending(action); setError(undefined);
    let owned = true;
    const current = () => owned && isCurrent();
    const unsubscribe = useEditorStore.subscribe(() => { if (!isCurrent()) owned = false; });
    const retire = () => { owned = false; unsubscribe(); };
    lifetime.current.retire = retire;
    try { await work(current); }
    catch {
      if (current()) setError(`Checkpoint ${action} could not be confirmed. Check the current document before trying again; no request was replayed.`);
    } finally {
      retire();
      if (lifetime.current.retire === retire) {
        lifetime.current.retire = undefined;
        if (lifetime.current.mounted) setPending(undefined);
      }
    }
  };
  const notify = (message: string, tone: 'success' | 'warning' | 'error') => useEditorStore.getState().notify(message, tone);
  const save = () => {
    const draft = nameRef.current;
    const trimmed = draft.trim();
    if (!trimmed || trimmed.length > 80 || comparisonRef.current) return Promise.resolve();
    return run('save', async (current) => {
      const result = await window.aidraw.createCheckpoint(documentId, trimmed);
      if (!current()) return;
      if (result.documentId !== documentId) throw new Error('Checkpoint belongs to another document.');
      if (nameRef.current === draft) updateName('');
      notify(`Checkpoint “${trimmed}” created.`, 'success');
    });
  };
  const compare = (checkpoint: DocumentCheckpointSummary) => {
    if (!requireAvailable(checkpoint) || comparisonRef.current) return Promise.resolve();
    return run('compare', async (current) => {
      const result = await window.aidraw.compareCheckpoint(documentId, checkpoint.id);
      if (!current()) return;
      if (result.checkpoint.documentId !== documentId || result.checkpoint.id !== checkpoint.id) throw new Error('Checkpoint comparison changed.');
      if (available(checkpoint)) setComparison(result);
      else setError('This checkpoint is no longer available. Choose a current checkpoint.');
    });
  };
  const restore = (checkpoint: DocumentCheckpointSummary, reviewed?: CheckpointComparisonResult) => {
    if (!requireAvailable(checkpoint) || (reviewed ? comparisonRef.current !== reviewed : Boolean(comparisonRef.current))) return Promise.resolve();
    return run('restore', async (current) => {
      const result = await window.aidraw.restoreCheckpoint(documentId, checkpoint.id);
      if (!current()) return;
      if (result.status !== 'committed') {
        setError(result.message ?? 'Checkpoint restore failed.');
        return;
      }
      if (comparisonRef.current === reviewed) setComparison(undefined);
      notify(`Restored “${checkpoint.name}”. The previous branch was saved automatically.`, 'success');
    });
  };
  const merge = (reviewed: CheckpointComparisonResult, sourceIds: string[]) => {
    if (comparisonRef.current !== reviewed || !requireAvailable(reviewed.checkpoint)) return Promise.resolve();
    const selected = [...new Set(sourceIds)];
    if (selected.length === 0 || selected.some((id) => !reviewed.candidates.some((candidate) => candidate.id === id))) return Promise.resolve();
    return run('merge', async (current) => {
      const result = await window.aidraw.mergeCheckpoint(documentId, reviewed.checkpoint.id, selected);
      if (!current()) return;
      if (result.status !== 'committed') { setError(result.message ?? 'Checkpoint merge failed.'); return; }
      if (comparisonRef.current === reviewed) setComparison(undefined);
      notify(`Merged ${selected.length} checkpoint selection${selected.length === 1 ? '' : 's'} into the current branch.`, 'success');
    });
  };
  const remove = (checkpoint: DocumentCheckpointSummary) => {
    if (!requireAvailable(checkpoint) || comparisonRef.current) return Promise.resolve();
    return run('delete', async (current) => {
      const result = await window.aidraw.deleteCheckpoint(documentId, checkpoint.id);
      if (current() && !result.deleted) setError(result.message ?? 'Checkpoint delete failed.');
    });
  };
  const close = (reviewed: CheckpointComparisonResult) => {
    if (!isCurrent() || pendingRef.current || comparisonRef.current !== reviewed) return;
    setComparison(undefined); setError(undefined);
  };
  return { name, pending, comparison, error, save, compare, restore, merge, remove, close,
    setName: (value: string) => { if (isCurrent()) updateName(value); } };
}
