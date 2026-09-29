import { useLayoutEffect, useRef, useState } from 'react';
import type { AsyncJob } from '@aidraw/core';
import { usePointerState } from './canvas/use-pointer-state';
import { useEditorStore } from './store';

type Decision = NonNullable<AsyncJob['approval']>['options'][number];
const reviewIdentity = (job: AsyncJob) => JSON.stringify([job.id, job.kind, job.createdAt, job.updatedAt, job.actor, job.approval]);

export function useJobApproval(job: AsyncJob) {
  const source = reviewIdentity(job);
  const [pending, setPending, pendingRef] = usePointerState<Decision | undefined>(undefined);
  const [settledSource, setSettledSource, settledSourceRef] = usePointerState<string | undefined>(undefined);
  const [error, setError] = useState<string>();
  const lifetime = useRef({ mounted: false, retire: undefined as (() => void) | undefined });
  useLayoutEffect(() => {
    const owner = lifetime.current; owner.mounted = true;
    return () => { owner.mounted = false; owner.retire?.(); };
  }, []);
  const currentJob = () => useEditorStore.getState().snapshot?.jobs.find((entry) => entry.id === job.id);
  const resolve = async (decision: Decision) => {
    if (!lifetime.current.mounted || pendingRef.current || settledSourceRef.current === source) return;
    const live = currentJob();
    if (!live || live.status !== 'waiting-for-user' || !live.approval || reviewIdentity(live) !== source) {
      setError('This approval changed. Review the current request before choosing again.'); return;
    }
    if (!live.approval.options.includes(decision)) { setError('That choice is not offered by this request.'); return; }
    const expiresAt = Date.parse(live.approval.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) { setError('This approval has expired. The agent must submit a new request.'); return; }
    setPending(decision); setError(undefined);
    let owned = true;
    const unsubscribe = useEditorStore.subscribe(() => {
      const current = currentJob();
      if (!current || current.status === 'waiting-for-user' && reviewIdentity(current) !== source) owned = false;
    });
    const retire = () => { owned = false; unsubscribe(); };
    lifetime.current.retire = retire;
    const current = () => owned && lifetime.current.mounted;
    try {
      const result = await window.aidraw.resolveJob(job.id, decision);
      if (!current()) return;
      if (!result) { setError('This approval is no longer available.'); return; }
      if (result.id !== job.id) throw new Error('Approval response changed.');
      if (result.status === 'waiting-for-user') { setError('The request is still waiting for approval. Review its current status before trying again.'); return; }
      setSettledSource(source);
      if (result.error) setError(result.error.message);
    } catch {
      if (current()) setError('The approval response could not be confirmed. Check the job before trying again; no request was replayed.');
    } finally {
      retire();
      if (lifetime.current.retire === retire) {
        lifetime.current.retire = undefined;
        if (lifetime.current.mounted) setPending(undefined);
      }
    }
  };
  return { pending, error, settled: settledSource === source, resolve };
}
