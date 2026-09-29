import { readFileSync } from 'node:fs';
import { HUMAN_ACTOR, type AsyncJob } from '@aidraw/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSnapshot } from '../../src/common/contracts';
import { useJobApproval } from '../../src/renderer/use-job-approval';
import { useEditorStore } from '../../src/renderer/store';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
const now = Date.parse('2026-09-29T00:00:00Z'); const initial = useEditorStore.getState(); const unmount = () => hooks.cleanups.splice(0).forEach((cleanup) => cleanup());
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => { unmount(); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; useEditorStore.setState(initial, true); vi.unstubAllGlobals(); vi.useRealTimers(); });
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
const decisions = ['allow-once', 'allow-session', 'allow-always', 'deny'] as const;
function fixture() {
  const job: AsyncJob = { id: 'job', kind: 'save', actor: HUMAN_ACTOR, status: 'waiting-for-user', createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), progress: 0, message: 'Review', approval: { title: 'Save', description: 'Save this file', expiresAt: new Date(now + 120_000).toISOString(), options: [...decisions], review: { action: 'save-as', target: '/art/file.aidraw', fields: [] } } };
  const snapshot = (jobs: AsyncJob[]) => useEditorStore.setState({ snapshot: { jobs } as WorkspaceSnapshot }); snapshot([job]); const resolveJob = vi.fn(); vi.stubGlobal('window', { aidraw: { resolveJob } });
  function ApprovalHarness({ value }: { value: AsyncJob }) { return useJobApproval(value); }
  const render = (value = job) => { hooks.cursor = 0; return ApprovalHarness({ value }); };
  return { job, snapshot, resolveJob, render };
}
describe('Activity approval decision ownership', () => {
  it.each(decisions)('admits one %s decision, blocks competing choices and consumes the settled review', async (decision) => {
    const f = fixture(); const reply = deferred<AsyncJob>(); f.resolveJob.mockReturnValue(reply.promise); const a = f.render(); const request = a.resolve(decision); for (const other of decisions) await a.resolve(other);
    expect(f.resolveJob).toHaveBeenCalledExactlyOnceWith('job', decision); expect(f.render().pending).toBe(decision);
    reply.resolve({ ...f.job, status: decision === 'deny' ? 'cancelled' : 'queued', approval: undefined }); await request; expect(f.render().pending).toBeUndefined(); expect(f.render().settled).toBe(true);
    for (const other of decisions) await a.resolve(other); expect(f.resolveJob).toHaveBeenCalledOnce();
  });
  it.each(['target', 'actor', 'choices', 'version'] as const)('refuses a retained handler after the reviewed %s changes', async (change) => {
    const f = fixture(); const a = f.render(); const next = structuredClone(f.job);
    if (change === 'target') next.approval!.review!.target = '/other/file.aidraw'; else if (change === 'actor') next.actor.id = 'other'; else if (change === 'choices') next.approval!.options = ['deny']; else next.updatedAt = new Date(now + 1).toISOString();
    f.snapshot([next]); await a.resolve('allow-once'); expect(f.resolveJob).not.toHaveBeenCalled(); expect(f.render(next).error).toMatch(/approval changed/);
  });
  it('refuses unavailable, expired and unoffered choices before dispatch', async () => {
    const f = fixture(); f.job.approval!.options = ['deny']; f.snapshot([f.job]); const a = f.render(); await a.resolve('allow-always'); expect(f.render().error).toMatch(/not offered/);
    vi.setSystemTime(now + 120_000); await a.resolve('deny'); expect(f.render().error).toMatch(/expired/);
    f.snapshot([{ ...f.job, status: 'queued', approval: undefined }]); await a.resolve('deny'); expect(f.render().error).toMatch(/approval changed/); f.snapshot([]); await a.resolve('deny'); expect(f.resolveJob).not.toHaveBeenCalled();
  });
  it('retains an uncertain reply without replay and allows a deliberate decision after review', async () => {
    const f = fixture(); f.resolveJob.mockRejectedValueOnce(new Error('reply lost')).mockResolvedValueOnce({ ...f.job, status: 'queued', approval: undefined }); await f.render().resolve('allow-once');
    expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().pending).toBeUndefined(); expect(f.render().settled).toBe(false); expect(f.resolveJob).toHaveBeenCalledOnce();
    await f.render().resolve('allow-once'); expect(f.render().settled).toBe(true); expect(f.render().error).toBeUndefined();
  });
  it.each(['missing', 'waiting', 'mismatched', 'expired'] as const)('handles a %s response without claiming a successful approval', async (reply) => {
    const f = fixture(); f.resolveJob.mockResolvedValue(reply === 'missing' ? undefined : reply === 'waiting' ? f.job : reply === 'mismatched' ? { ...f.job, id: 'other' } : { ...f.job, status: 'cancelled', approval: undefined, error: { code: 'approval_timeout', message: 'Expired in engine', retryable: true } });
    await f.render().resolve('allow-once'); expect(f.render().error).toBeTruthy(); expect(f.render().settled).toBe(reply === 'expired'); expect(f.resolveJob).toHaveBeenCalledOnce();
  });
  it('retires a response after the same job receives a different review', async () => {
    const f = fixture(); const reply = deferred<AsyncJob>(); f.resolveJob.mockReturnValue(reply.promise); const request = f.render().resolve('allow-once'); const next = structuredClone(f.job); next.approval!.description = 'New review'; f.snapshot([next]); reply.resolve({ ...f.job, status: 'cancelled', error: { code: 'old', message: 'Old feedback', retryable: false } }); await request;
    const current = f.render(next); expect(current.error).toBeUndefined(); expect(current.settled).toBe(false); expect(current.pending).toBeUndefined();
  });
  it('retires unmounted completions and old decision handlers', async () => {
    const f = fixture(); const reply = deferred<AsyncJob>(); f.resolveJob.mockReturnValue(reply.promise); const a = f.render(); const request = a.resolve('deny'); unmount(); const writes = hooks.writes; reply.reject(new Error('closed')); await request; await a.resolve('allow-once'); expect(hooks.writes).toBe(writes); expect(f.resolveJob).toHaveBeenCalledOnce();
  });
  it('preserves exact approval details while routing every offered button through its keyed card', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const card = source.slice(source.indexOf('function JobApprovalCard('), source.indexOf('function ActivityPanel('));
    expect(source.includes('<JobApprovalCard key={job.id} job={job} />')).toBe(true); expect(card.match(/disabled=\{Boolean\(approval.pending\) \|\| approval.settled\}/g)?.length).toBe(4);
    for (const decision of decisions) expect(card.includes(`approval.resolve("${decision}")`)).toBe(true);
    expect(card.includes('job.approval.review.target')).toBe(true); expect(card.includes('job.approval.review.trustFolder')).toBe(true); expect(card.includes('job.approval!.review!.fields.map')).toBe(true);
  });
});
