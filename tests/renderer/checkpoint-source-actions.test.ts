import { readFileSync } from 'node:fs';
import type { CheckpointComparisonResult, DocumentCheckpointSummary, WorkspaceSnapshot } from '../../src/common/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCheckpointActions } from '../../src/renderer/use-checkpoint-actions';
import { useEditorStore } from '../../src/renderer/store';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
const initial = useEditorStore.getState();
const unmount = () => hooks.cleanups.splice(0).forEach((cleanup) => cleanup());
afterEach(() => { unmount(); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; useEditorStore.setState(initial, true); vi.unstubAllGlobals(); });
const checkpoint = (id = 'one', documentId = 'A') => ({ id, documentId, name: `Saved ${id}` }) as DocumentCheckpointSummary;
const comparison = (id = 'one', documentId = 'A') => ({ checkpoint: checkpoint(id, documentId), candidates: [{ id: 'layer' }], current: { revision: 10 }, saved: { revision: 2 } }) as CheckpointComparisonResult;
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
function fixture() {
  const notify = vi.fn();
  const snapshot = (id: string, checkpoints = [checkpoint('one', id), checkpoint('two', id)]) => useEditorStore.setState({ snapshot: { activeDocumentId: id, activeDocument: { id }, checkpoints } as WorkspaceSnapshot });
  snapshot('A'); useEditorStore.setState({ notify });
  const api = { createCheckpoint: vi.fn(), compareCheckpoint: vi.fn(), restoreCheckpoint: vi.fn(), mergeCheckpoint: vi.fn(), deleteCheckpoint: vi.fn() };
  vi.stubGlobal('window', { aidraw: api });
  function CheckpointActionsHarness() { return useCheckpointActions('A'); }
  const render = () => { hooks.cursor = 0; return CheckpointActionsHarness(); };
  return { api, notify, snapshot, render };
}
describe('checkpoint document and request ownership', () => {
  it('reads the current name before repaint, serializes requests, and preserves a newer draft', async () => {
    const f = fixture(); const first = deferred<DocumentCheckpointSummary>(); f.api.createCheckpoint.mockReturnValueOnce(first.promise).mockResolvedValue(checkpoint());
    const a = f.render(); a.setName('  First  '); const request = a.save(); a.setName('Next');
    await a.save(); await a.compare(checkpoint()); await a.restore(checkpoint()); await a.remove(checkpoint());
    expect(f.api.createCheckpoint).toHaveBeenCalledExactlyOnceWith('A', 'First'); expect(f.api.compareCheckpoint).not.toHaveBeenCalled(); expect(f.api.restoreCheckpoint).not.toHaveBeenCalled(); expect(f.api.deleteCheckpoint).not.toHaveBeenCalled();
    expect(f.render().pending).toBe('save'); first.resolve(checkpoint()); await request;
    expect(f.render().name).toBe('Next'); expect(f.render().pending).toBeUndefined(); expect(f.notify).toHaveBeenCalledWith('Checkpoint “First” created.', 'success');
    await f.render().save(); expect(f.api.createCheckpoint).toHaveBeenLastCalledWith('A', 'Next'); expect(f.render().name).toBe('');
  });
  it('validates names and rejects wrong-document or removed checkpoints before dispatch', async () => {
    const f = fixture(); const a = f.render(); a.setName('  '); await a.save(); a.setName('a'.repeat(81)); await a.save();
    await a.compare(checkpoint('one', 'B')); await a.restore(checkpoint('missing')); await a.remove(checkpoint('missing'));
    Object.values(f.api).forEach((method) => expect(method).not.toHaveBeenCalled());
  });
  it('retires a comparison response across A→B→A before a repaint, then accepts a fresh request', async () => {
    const f = fixture(); const reply = deferred<CheckpointComparisonResult>(); const expected = comparison(); f.api.compareCheckpoint.mockReturnValueOnce(reply.promise).mockResolvedValue(expected);
    const a = f.render(); const request = a.compare(checkpoint()); await a.compare(checkpoint('two'));
    f.snapshot('B'); await a.restore(checkpoint()); f.snapshot('A'); reply.resolve(expected); await request;
    expect(f.api.compareCheckpoint).toHaveBeenCalledExactlyOnceWith('A', 'one'); expect(f.api.restoreCheckpoint).not.toHaveBeenCalled(); expect(f.render().comparison).toBeUndefined(); expect(f.notify).not.toHaveBeenCalled();
    await f.render().compare(checkpoint()); expect(f.render().comparison).toBe(expected);
  });
  it.each(['createCheckpoint', 'restoreCheckpoint', 'deleteCheckpoint'] as const)('retires %s completion and failures after switching away and back', async (method) => {
    const f = fixture(); const reply = deferred<any>(); f.api[method].mockReturnValue(reply.promise); const a = f.render(); a.setName('Keep');
    const request = method === 'createCheckpoint' ? a.save() : method === 'restoreCheckpoint' ? a.restore(checkpoint()) : a.remove(checkpoint());
    f.snapshot('B'); f.snapshot('A');
    if (method === 'deleteCheckpoint') reply.reject(new Error('lost')); else reply.resolve(method === 'createCheckpoint' ? checkpoint() : { status: 'committed' });
    await request; expect(f.render().name).toBe('Keep'); expect(f.render().error).toBeUndefined(); expect(f.notify).not.toHaveBeenCalled(); expect(f.render().pending).toBeUndefined();
  });
  it('rejects mismatched comparison replies and discards a checkpoint removed during comparison', async () => {
    const f = fixture(); f.api.compareCheckpoint.mockResolvedValueOnce(comparison('one', 'B')).mockResolvedValueOnce(comparison('two'));
    await f.render().compare(checkpoint()); expect(f.render().comparison).toBeUndefined(); expect(f.render().error).toMatch(/could not be confirmed/);
    await f.render().compare(checkpoint()); expect(f.render().comparison).toBeUndefined();
    const reply = deferred<CheckpointComparisonResult>(); f.api.compareCheckpoint.mockReturnValue(reply.promise); const request = f.render().compare(checkpoint()); f.snapshot('A', []); reply.resolve(comparison()); await request; expect(f.render().comparison).toBeUndefined(); expect(f.render().error).toMatch(/no longer available/);
  });
  it('binds restored comparisons, blocks background actions and preserves refusal feedback until success', async () => {
    const f = fixture(); const reviewed = comparison(); f.api.compareCheckpoint.mockResolvedValue(reviewed); await f.render().compare(checkpoint());
    const a = f.render(); a.setName('Draft'); await a.save(); await a.remove(checkpoint()); await a.restore(checkpoint()); await a.compare(checkpoint('two'));
    expect(f.api.createCheckpoint).not.toHaveBeenCalled(); expect(f.api.deleteCheckpoint).not.toHaveBeenCalled(); expect(f.api.restoreCheckpoint).not.toHaveBeenCalled(); expect(f.api.compareCheckpoint).toHaveBeenCalledOnce();
    f.api.restoreCheckpoint.mockResolvedValueOnce({ status: 'locked', message: 'Busy document' }).mockResolvedValueOnce({ status: 'committed' });
    await a.restore(checkpoint(), reviewed); expect(f.render().comparison).toBe(reviewed); expect(f.render().error).toBe('Busy document');
    await a.restore(checkpoint(), reviewed); expect(f.render().comparison).toBeUndefined(); expect(f.api.restoreCheckpoint).toHaveBeenLastCalledWith('A', 'one'); expect(f.notify).toHaveBeenCalledOnce();
  });
  it('merges only the exact reviewed candidates and serializes close, restore and merge', async () => {
    const f = fixture(); const reviewed = comparison(); f.api.compareCheckpoint.mockResolvedValue(reviewed); await f.render().compare(checkpoint());
    const reply = deferred<any>(); f.api.mergeCheckpoint.mockReturnValue(reply.promise); const a = f.render();
    await a.merge(comparison(), ['layer']); await a.merge(reviewed, []); await a.merge(reviewed, ['missing']); expect(f.api.mergeCheckpoint).not.toHaveBeenCalled();
    const ids = ['layer', 'layer']; const request = a.merge(reviewed, ids); ids.push('unreviewed'); a.close(reviewed); await a.restore(checkpoint(), reviewed); await a.merge(reviewed, ['layer']);
    expect(f.api.mergeCheckpoint).toHaveBeenCalledExactlyOnceWith('A', 'one', ['layer']); expect(f.api.restoreCheckpoint).not.toHaveBeenCalled(); expect(f.render().comparison).toBe(reviewed);
    reply.resolve({ status: 'committed' }); await request; expect(f.render().comparison).toBeUndefined(); expect(f.notify).toHaveBeenCalledWith('Merged 1 checkpoint selection into the current branch.', 'success');
  });
  it('keeps lost replies in place without replay and cannot close a newer comparison', async () => {
    const f = fixture(); const first = comparison(); const next = comparison('two'); f.api.compareCheckpoint.mockResolvedValueOnce(first).mockResolvedValueOnce(next); await f.render().compare(checkpoint());
    const old = f.render(); old.close(first); await f.render().compare(checkpoint('two')); old.close(first); await old.restore(first.checkpoint, first); expect(f.render().comparison).toBe(next); expect(f.api.restoreCheckpoint).not.toHaveBeenCalled();
    f.api.mergeCheckpoint.mockRejectedValue(new Error('reply lost')); await f.render().merge(next, ['layer']); expect(f.render().comparison).toBe(next); expect(f.render().error).toMatch(/no request was replayed/); expect(f.api.mergeCheckpoint).toHaveBeenCalledOnce();
  });
  it('explains removal of an open comparison and leaves it closable', async () => {
    const f = fixture(); const reviewed = comparison(); f.api.compareCheckpoint.mockResolvedValue(reviewed); await f.render().compare(checkpoint());
    f.snapshot('A', []); await f.render().restore(checkpoint(), reviewed); expect(f.render().comparison).toBe(reviewed); expect(f.render().error).toMatch(/no longer available/); expect(f.api.restoreCheckpoint).not.toHaveBeenCalled();
    f.render().close(reviewed); expect(f.render().comparison).toBeUndefined(); expect(f.render().error).toBeUndefined();
  });
  it('does not notify, change drafts or dispatch from retained handlers after cleanup', async () => {
    const f = fixture(); const reply = deferred<DocumentCheckpointSummary>(); f.api.createCheckpoint.mockReturnValue(reply.promise); const a = f.render(); a.setName('Keep'); const request = a.save();
    unmount(); const writes = hooks.writes; reply.resolve(checkpoint()); await request; a.setName('Discard'); await a.save(); await a.compare(checkpoint());
    expect(hooks.writes).toBe(writes); expect(f.notify).not.toHaveBeenCalled(); expect(f.api.createCheckpoint).toHaveBeenCalledOnce(); expect(f.api.compareCheckpoint).not.toHaveBeenCalled();
  });
  it('gives each document its own panel while engine/client setup remains in the outer Activity panel', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
    expect(source.includes('<CheckpointPanel key={`${document.id}:checkpoints`} document={document}')).toBe(true);
    expect(source.includes('actionError={actions.error} onClose={() => actions.close(comparison)}')).toBe(true);
    expect(source.includes('const [checkpointComparison, setCheckpointComparison]')).toBe(false);
    expect(source.includes('const controls = useEngineControls();')).toBe(true);
  });
});
