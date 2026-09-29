import { readFileSync } from 'node:fs';
import { createIllustrationDocument, type ActivityEntry, type Actor, type IllustrationDocument } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSnapshot } from '../../src/common/contracts';
import { useActivityActions } from '../../src/renderer/use-activity-actions';
import { useEditorStore } from '../../src/renderer/store';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
const initial = useEditorStore.getState(); const unmount = () => hooks.cleanups.splice(0).forEach((cleanup) => cleanup());
afterEach(() => { unmount(); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; useEditorStore.setState(initial, true); vi.unstubAllGlobals(); });
const actor: Actor = { id: 'agent', kind: 'agent', name: 'Painter', color: '#abc' };
const entry = (id = 'one', attributed = actor): ActivityEntry => ({ id, actor: attributed, transactionId: `tx-${id}`, label: `Change ${id}`, timestamp: '2026-09-29T00:00:00Z', status: 'committed', operationCount: 1 });
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
function fixture() {
  const document = createIllustrationDocument(); document.activity = [entry()]; document.revision = 10;
  const snapshot = (value: IllustrationDocument, canUndo = true, canRedo = true) => useEditorStore.setState({ snapshot: { activeDocumentId: value.id, activeDocument: value, agentHistories: [{ actor, canUndo, canRedo }] } as WorkspaceSnapshot }); snapshot(document);
  const api = { undoAgent: vi.fn(), redoAgent: vi.fn(), replayTrace: vi.fn() }; vi.stubGlobal('window', { aidraw: api });
  function ActionsHarness({ value }: { value: IllustrationDocument }) { return useActivityActions(value); }
  const render = (value = document) => { hooks.cursor = 0; return ActionsHarness({ value }); };
  return { document, snapshot, api, render };
}
describe('Activity history and trace request ownership', () => {
  it.each(['undo', 'redo', 'replay'] as const)('serializes a pending %s against every activity action', async (action) => {
    const f = fixture(); const reply = deferred<any>(); const method = action === 'undo' ? 'undoAgent' : action === 'redo' ? 'redoAgent' : 'replayTrace'; f.api[method].mockReturnValue(reply.promise);
    const a = f.render(); const request = a.run(action, entry()); await a.run('undo', entry()); await a.run('redo', entry()); await a.run('replay', entry());
    expect(Object.values(f.api).reduce((count, mock) => count + mock.mock.calls.length, 0)).toBe(1); expect(f.api[method]).toHaveBeenCalledExactlyOnceWith(f.document.id, action === 'replay' ? 'tx-one' : 'agent'); expect(f.render().pending).toEqual({ action, entryId: 'one' });
    reply.resolve(action === 'replay' ? { replaying: true } : { status: 'committed' }); await request; expect(f.render().pending).toBeUndefined();
  });
  it('admits committed history only once per rendered revision until fresh activity arrives', async () => {
    const f = fixture(); f.api.undoAgent.mockResolvedValue({ status: 'committed' }); const a = f.render(); await a.run('undo', entry()); await a.run('undo', entry()); expect(f.api.undoAgent).toHaveBeenCalledOnce(); expect(f.render().historyAwaitingRefresh).toBe(true);
    const next = structuredClone(f.document); next.revision++; f.snapshot(next); await a.run('undo', entry()); expect(f.api.undoAgent).toHaveBeenCalledOnce(); const fresh = f.render(next); expect(fresh.historyAwaitingRefresh).toBe(false); await fresh.run('undo', entry()); expect(f.api.undoAgent).toHaveBeenCalledTimes(2);
  });
  it('checks the current document, displayed revision, latest actor entry and live history availability', async () => {
    const f = fixture(); const a = f.render(); const other = createIllustrationDocument(); f.snapshot(other); await a.run('undo', entry()); expect(f.render().error).toBeUndefined();
    const next = structuredClone(f.document); next.revision++; f.snapshot(next); await a.run('undo', entry()); expect(f.render().error).toMatch(/history changed/);
    f.snapshot(f.document, false, false); await a.run('undo', entry()); await a.run('redo', entry());
    const newer = structuredClone(f.document); newer.activity.push(entry('two')); f.snapshot(newer); await a.run('undo', entry());
    expect(f.api.undoAgent).not.toHaveBeenCalled(); expect(f.api.redoAgent).not.toHaveBeenCalled();
  });
  it('replays an older retained transaction after edits, but excludes active traces and changed activity identity', async () => {
    const f = fixture(); const a = f.render(); const changed = structuredClone(f.document); changed.revision++; changed.activity.push(entry('two')); f.snapshot(changed); f.api.replayTrace.mockResolvedValue({ replaying: true });
    await a.run('replay', entry()); expect(f.api.replayTrace).toHaveBeenCalledExactlyOnceWith(f.document.id, 'tx-one');
    useEditorStore.setState({ playbacks: { 'trace:tx-one': {} as any } }); await a.run('replay', entry()); expect(f.api.replayTrace).toHaveBeenCalledOnce(); useEditorStore.setState({ playbacks: {} });
    await a.run('replay', { ...entry(), transactionId: 'different' }); expect(f.render().error).toMatch(/no longer available/);
    changed.activity = []; f.snapshot(changed); await a.run('replay', entry()); expect(f.api.replayTrace).toHaveBeenCalledOnce();
  });
  it('retains explicit service refusal and contains uncertain replies without automatic replay', async () => {
    const f = fixture(); f.api.undoAgent.mockResolvedValueOnce({ status: 'locked', message: 'Agent edit overlaps later work.' }).mockRejectedValueOnce(new Error('lost reply'));
    await f.render().run('undo', entry()); expect(f.render().error).toBe('Agent edit overlaps later work.'); expect(f.render().historyAwaitingRefresh).toBe(false);
    await f.render().run('undo', entry()); expect(f.render().error).toMatch(/could not be confirmed/); expect(f.api.undoAgent).toHaveBeenCalledTimes(2);
    f.api.replayTrace.mockResolvedValue({ replaying: false, reason: 'Trace not retained.' }); await f.render().run('replay', entry()); expect(f.render().error).toBe('Trace not retained.');
  });
  it('retires a pending response when switching away and back before repaint', async () => {
    const f = fixture(); const reply = deferred<any>(); f.api.redoAgent.mockReturnValue(reply.promise); const request = f.render().run('redo', entry()); f.snapshot(createIllustrationDocument()); f.snapshot(f.document); reply.resolve({ status: 'conflict', message: 'Old refusal' }); await request;
    expect(f.render().error).toBeUndefined(); expect(f.render().pending).toBeUndefined();
  });
  it('retires unmounted replies and old action handlers', async () => {
    const f = fixture(); const reply = deferred<any>(); f.api.undoAgent.mockReturnValue(reply.promise); const a = f.render(); const request = a.run('undo', entry()); unmount(); const writes = hooks.writes; reply.reject(new Error('closed')); await request; await a.run('undo', entry());
    expect(hooks.writes).toBe(writes); expect(f.api.undoAgent).toHaveBeenCalledOnce();
  });
  it('binds the keyed document panel and disables pending or consumed history controls', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
    expect(source.includes('<DocumentActivityPanel key={document.id} document={document} />')).toBe(true);
    expect(source.includes('disabled={replaying || Boolean(actions.pending)}')).toBe(true);
    expect(source.match(/disabled=\{Boolean\(actions.pending\) \|\| actions.historyAwaitingRefresh\}/g)?.length).toBe(2);
    for (const action of ['undo', 'redo', 'replay']) expect(source.includes(`actions.run("${action}", entry)`)).toBe(true);
  });
});
