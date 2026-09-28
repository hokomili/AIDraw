import { createIllustrationDocument, type CanvasOperation } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { applyIllustrationSelectionEdit, type IllustrationSelectionLifetime } from '../../src/renderer/illustration-selection-edit';
import type { WorkspaceSnapshot } from '../../src/common/contracts';

type State = ReturnType<Parameters<typeof applyIllustrationSelectionEdit>[0]['getState']>;
function fixture() {
  const document = createIllustrationDocument(); const selection = ['shape']; const lifetime: IllustrationSelectionLifetime = { mounted: true, pending: false };
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const apply = vi.fn<State['apply']>(() => new Promise<boolean>((done, fail) => { resolve = done; reject = fail; }));
  const state: State = { snapshot: { activeDocument: document } as WorkspaceSnapshot, selectedEntityIds: selection, selectedTool: 'select', apply, notify: vi.fn() };
  const listeners = new Set<(state: State) => void>(); const host = { getState: () => state, subscribe: (listen: (state: State) => void) => { listeners.add(listen); return () => { listeners.delete(listen); }; } };
  const confirmed = vi.fn(); const operations: CanvasOperation[] = [{ kind: 'illustration.object.delete', objectId: 'shape' }];
  const run = () => applyIllustrationSelectionEdit(host, lifetime, document, selection, 'Delete shape', operations, confirmed);
  return { document, selection, lifetime, state, apply, listeners, confirmed, run, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')), publish: (update: Partial<State>) => { Object.assign(state, update); for (const listen of listeners) listen(state); } };
}
describe('illustration inspector completion ownership', () => {
  it('retains selection until confirmed, excluding simultaneous requests', async () => {
    const f = fixture(); const pending = f.run(); await expect(f.run()).resolves.toBe(false); expect(f.confirmed).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledOnce();
    f.publish({ snapshot: { activeDocument: { ...f.document, revision: 1 } } as WorkspaceSnapshot }); f.resolve(true); await pending; expect(f.confirmed).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(0);
    expect(f.apply).toHaveBeenCalledWith('Delete shape', [{ kind: 'illustration.object.delete', objectId: 'shape' }], f.document.id, f.document.revision);
  });
  it.each(['selection', 'tool', 'document', 'revision', 'unmount'])('does not reclaim selection after %s changes away and back', async (change) => {
    const f = fixture(); const before = { ...f.state }; const pending = f.run();
    if (change === 'selection') f.publish({ selectedEntityIds: ['other'] });
    if (change === 'tool') f.publish({ selectedTool: 'brush' });
    if (change === 'document') f.publish({ snapshot: { activeDocument: { ...f.document, id: 'other' } } as WorkspaceSnapshot });
    if (change === 'revision') f.publish({ snapshot: { activeDocument: { ...f.document, revision: 2 } } as WorkspaceSnapshot });
    if (change === 'unmount') { f.lifetime.mounted = false; f.lifetime.retire?.(); f.lifetime.mounted = true; }
    f.publish(before); f.resolve(true); await pending; expect(f.confirmed).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('keeps selection on refusal and permits an explicit retry after uncertainty', async () => {
    const f = fixture(); const refused = f.run(); f.resolve(false); await refused; expect(f.confirmed).not.toHaveBeenCalled();
    const uncertain = f.run(); f.reject(); await expect(uncertain).resolves.toBe(false); expect(f.confirmed).not.toHaveBeenCalled(); expect(f.state.notify).toHaveBeenCalledOnce();
    const retry = f.run(); f.resolve(true); await retry; expect(f.confirmed).toHaveBeenCalledOnce(); expect(f.apply).toHaveBeenCalledTimes(3); expect(f.listeners.size).toBe(0);
  });
  it('refuses stale rendered selections or documents before dispatch', async () => {
    const f = fixture(); f.state.selectedEntityIds = ['new']; await f.run(); expect(f.apply).not.toHaveBeenCalled();
    f.state.selectedEntityIds = f.selection; f.state.snapshot = { activeDocument: { ...f.document, revision: 1 } } as WorkspaceSnapshot;
    await f.run(); expect(f.apply).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
});
