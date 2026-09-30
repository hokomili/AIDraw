import { createPixelDocument } from '@aidraw/core';
import type { WorkspaceSnapshot } from '../../src/common/contracts';
import { describe, expect, it, vi } from 'vitest';
import { applyPixelDeletionSelection } from '../../src/renderer/pixel-deletion-selection';

type Host = Parameters<typeof applyPixelDeletionSelection>[0];
type State = ReturnType<Host['getState']>;
function fixture() {
  const document = createPixelDocument('sprite');
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void; const pending = new Promise<boolean>((done, fail) => { resolve = done; reject = fail; });
  const apply = vi.fn<State['apply']>(() => pending); const notify = vi.fn(); const setSelectedEntity = vi.fn();
  const state: State = { snapshot: { activeDocumentId: document.id, activeDocument: document } as WorkspaceSnapshot, selectedEntityId: 'removed', selectedTool: 'pencil', apply, notify, setSelectedEntity };
  const listeners = new Set<(state: State) => void>(); let mounted = true;
  const host: Host = { getState: () => state, isCurrent: () => mounted, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
  const emit = (patch: Partial<State>) => { Object.assign(state, patch); listeners.forEach((listener) => listener(state)); };
  return { document, state, host, apply, notify, resolve, reject, emit, listeners, setSelectedEntity, unmount: () => { mounted = false; }, run: (fallback?: string) => applyPixelDeletionSelection(host, document, 'Delete layer', [], new Set(['removed']), fallback) };
}
describe('pixel deletion selection ownership', () => {
  it('accepts its own canonical snapshot before confirmation and returns to the chosen survivor', async () => {
    const f = fixture(); const pending = f.run('parent'); expect(f.setSelectedEntity).not.toHaveBeenCalled();
    const newer = structuredClone(f.document); newer.revision += 1; f.emit({ snapshot: { ...f.state.snapshot!, activeDocument: newer } }); f.resolve(true);
    await expect(pending).resolves.toBe(true); expect(f.setSelectedEntity).toHaveBeenCalledExactlyOnceWith('parent'); expect(f.listeners.size).toBe(0); expect(f.apply).toHaveBeenCalledWith('Delete layer', [], f.document.id, f.document.revision);
  });
  it.each(['selection', 'tool', 'frame', 'asset', 'revision', 'document'] as const)('retires a changed %s even after the original choice returns', async (kind) => {
    const f = fixture(); const initial = { ...f.state }; const pending = f.run();
    if (kind === 'selection') f.emit({ selectedEntityId: 'another' });
    else if (kind === 'tool') f.emit({ selectedTool: 'fill' });
    else if (kind === 'frame') f.emit({ canvasAnimation: { activeFrameId: 'other', playing: false, onionSkin: false, direction: 'forward' } });
    else {
      const document = structuredClone(f.document); if (kind === 'asset') document.activeAssetId = 'other'; else if (kind === 'revision') document.revision += 2; else document.id = 'other';
      f.emit({ snapshot: { ...f.state.snapshot!, activeDocument: document, activeDocumentId: document.id } });
    }
    f.emit(initial); f.resolve(true); await pending; expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('keeps a selection outside the deleted subtree', async () => {
    const f = fixture(); f.emit({ selectedEntityId: 'surviving' }); const pending = f.run(); f.resolve(true); await pending; expect(f.setSelectedEntity).not.toHaveBeenCalled();
  });
  it('refuses inactive admission and ignores unmounted or refused completion', async () => {
    const inactive = fixture(); inactive.unmount(); await expect(inactive.run()).resolves.toBe(false); expect(inactive.apply).not.toHaveBeenCalled();
    const refused = fixture(); const first = refused.run(); refused.resolve(false); await first; expect(refused.setSelectedEntity).not.toHaveBeenCalled();
    const closed = fixture(); const second = closed.run(); closed.unmount(); closed.resolve(true); await second; expect(closed.setSelectedEntity).not.toHaveBeenCalled(); expect(closed.listeners.size).toBe(0);
  });
  it('reports uncertain completion without replay and allows an explicit subsequent request', async () => {
    const f = fixture(); const pending = f.run(); f.reject(new Error('Lost reply')); await expect(pending).resolves.toBe(false); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning'); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(0);
    f.apply.mockResolvedValueOnce(true); await f.run(); expect(f.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.apply).toHaveBeenCalledTimes(2);
  });
  it('runs current completion after its own confirmed selection transition', async () => {
    const f = fixture(); const completion = vi.fn(() => expect(f.state.selectedEntityId).toBe('parent'));
    f.host.onCurrentCommit = completion; f.setSelectedEntity.mockImplementation((id?: string) => { f.state.selectedEntityId = id; });
    const pending = f.run('parent'); f.resolve(true); await expect(pending).resolves.toBe(true); expect(completion).toHaveBeenCalledOnce();
  });
  it('runs current completion when the deleted row did not own selection', async () => {
    const f = fixture(); const completion = vi.fn(); f.host.onCurrentCommit = completion; f.emit({ selectedEntityId: 'surviving' });
    const pending = f.run(); f.resolve(true); await pending; expect(completion).toHaveBeenCalledOnce(); expect(f.setSelectedEntity).not.toHaveBeenCalled();
  });
  it.each(['selection', 'tool', 'frame', 'asset', 'revision', 'document', 'unmount', 'refused', 'uncertain'] as const)('retires confirmed completion for %s even when an old choice returns', async (kind) => {
    const f = fixture(); const completion = vi.fn(); f.host.onCurrentCommit = completion; const initial = { ...f.state }; const pending = f.run();
    if (kind === 'selection') f.emit({ selectedEntityId: 'another' });
    if (kind === 'tool') f.emit({ selectedTool: 'fill' });
    if (kind === 'frame') f.emit({ canvasAnimation: { activeFrameId: 'other', playing: false, onionSkin: false, direction: 'forward' } });
    if (['asset', 'revision', 'document'].includes(kind)) { const document = structuredClone(f.document); if (kind === 'asset') document.activeAssetId = 'other'; if (kind === 'revision') document.revision += 2; if (kind === 'document') document.id = 'other'; f.emit({ snapshot: { ...f.state.snapshot!, activeDocument: document } }); }
    if (kind === 'unmount') f.unmount(); f.emit(initial);
    if (kind === 'uncertain') f.reject(new Error('Lost reply')); else f.resolve(kind !== 'refused');
    await pending; expect(completion).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
});
