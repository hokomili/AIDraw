import { createPixelDocument } from '@aidraw/core';
import type { WorkspaceSnapshot } from '../../src/common/contracts';
import { describe, expect, it, vi } from 'vitest';
import { applyPaletteSelectionEdit } from '../../src/renderer/palette-selection-action';

type Host = Parameters<typeof applyPaletteSelectionEdit>[0];
type State = ReturnType<Host['getState']>;
function fixture() {
  const document = createPixelDocument('sprite');
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void; const pending = new Promise<boolean>((done, fail) => { resolve = done; reject = fail; });
  const apply = vi.fn<State['apply']>(() => pending); const notify = vi.fn();
  const state: State = { snapshot: { activeDocumentId: document.id, activeDocument: document } as WorkspaceSnapshot, pixelIndex: 2, primaryColor: '#123456', selectedTool: 'pencil', apply, notify };
  const listeners = new Set<(state: State) => void>(); const scope = new AbortController(); let mounted = true;
  const host: Host = { signal: scope.signal, getState: () => state, isCurrent: () => mounted, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
  const emit = (patch: Partial<State>) => { Object.assign(state, patch); listeners.forEach((listener) => listener(state)); };
  const confirmed = vi.fn(); const operations = [{ kind: 'pixel.palette.replace' as const, palette: document.palette }];
  return { document, state, host, apply, notify, resolve, reject, emit, listeners, confirmed, scope, unmount: () => { mounted = false; }, run: () => applyPaletteSelectionEdit(host, document, 2, 'Palette action', operations, confirmed) };
}
describe('palette selection follow-up ownership', () => {
  it('accepts its own canonical snapshot before the reply and always removes the subscription', async () => {
    const f = fixture(); const pending = f.run(); const newer = structuredClone(f.document); newer.revision += 1; f.emit({ snapshot: { ...f.state.snapshot!, activeDocument: newer } }); f.resolve(true);
    await expect(pending).resolves.toBe(true); expect(f.confirmed).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(0); expect(f.apply).toHaveBeenCalledWith('Palette action', expect.anything(), f.document.id, f.document.revision);
  });
  it.each(['index', 'color', 'tool', 'frame', 'asset', 'revision', 'document'] as const)('retires a changed %s even after returning to the old choice', async (kind) => {
    const f = fixture(); const initial = { ...f.state }; const pending = f.run();
    if (kind === 'index') f.emit({ pixelIndex: 4 });
    else if (kind === 'color') f.emit({ primaryColor: '#abcdef' });
    else if (kind === 'tool') f.emit({ selectedTool: 'fill' });
    else if (kind === 'frame') f.emit({ canvasAnimation: { activeFrameId: 'another', playing: false, onionSkin: false, direction: 'forward' } });
    else {
      const document = structuredClone(f.document); if (kind === 'asset') document.activeAssetId = 'other'; else if (kind === 'revision') document.revision += 2; else document.id = 'another-document';
      f.emit({ snapshot: { ...f.state.snapshot!, activeDocument: document, activeDocumentId: document.id } });
    }
    f.emit(initial); f.resolve(true); await pending; expect(f.confirmed).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('does not dispatch from an already stale selection or inactive panel', async () => {
    const f = fixture(); f.emit({ pixelIndex: 3 }); await expect(f.run()).resolves.toBe(false); f.emit({ pixelIndex: 2 }); f.unmount(); await expect(f.run()).resolves.toBe(false); expect(f.apply).not.toHaveBeenCalled();
  });
  it('leaves a refused edit and an unmounted completion without UI follow-up', async () => {
    const refused = fixture(); const first = refused.run(); refused.resolve(false); await first; expect(refused.confirmed).not.toHaveBeenCalled();
    const closed = fixture(); const second = closed.run(); closed.unmount(); closed.resolve(true); await second; expect(closed.confirmed).not.toHaveBeenCalled(); expect(closed.listeners.size).toBe(0);
  });
  it('reports an unexpected uncertain result once without replay and permits an explicit retry', async () => {
    const f = fixture(); const pending = f.run(); f.reject(new Error('Lost reply')); await expect(pending).resolves.toBe(false); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning'); expect(f.apply).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(0);
    f.apply.mockResolvedValueOnce(true); const retry = f.run(); const adopted = structuredClone(f.document); adopted.revision += 1; f.emit({ snapshot: { ...f.state.snapshot!, activeDocument: adopted } }); await retry; expect(f.apply).toHaveBeenCalledTimes(2); expect(f.confirmed).toHaveBeenCalledOnce();
  });
});

const flush = async () => { for (let index = 0; index < 5; index++) await Promise.resolve(); };
const publish = (f: ReturnType<typeof fixture>, revision = 1) => { const document = structuredClone(f.document); document.revision += revision; f.emit({ snapshot: { ...f.state.snapshot!, activeDocument: document } }); };

describe('palette confirmed source adoption', () => {
  it('waits for its source publication after a confirmed reply and consumes follow-up once', async () => {
    const f = fixture(); const pending = f.run(); f.resolve(true); await flush(); expect(f.confirmed).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(1);
    publish(f); await expect(pending).resolves.toBe(true); expect(f.confirmed).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(0); publish(f); expect(f.confirmed).toHaveBeenCalledOnce();
  });
  it('retires a newer selection after confirmation even if the old selection returns', async () => {
    const f = fixture(); const pending = f.run(); f.resolve(true); await flush(); f.emit({ pixelIndex: 3 }); f.emit({ pixelIndex: 2 }); await expect(pending).resolves.toBe(true); publish(f); expect(f.confirmed).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('aborts a confirmed waiting follow-up without retaining its source subscription', async () => {
    const f = fixture(); const pending = f.run(); f.resolve(true); await flush(); f.scope.abort(); await expect(pending).resolves.toBe(true); expect(f.listeners.size).toBe(0); publish(f); expect(f.confirmed).not.toHaveBeenCalled();
  });
  it('refuses an already-aborted scope before canonical dispatch', async () => {
    const f = fixture(); f.scope.abort(); const pending = f.run(); f.resolve(false); await expect(pending).resolves.toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('retires a newer canonical revision after confirmation before its source arrives', async () => {
    const f = fixture(); const pending = f.run(); f.resolve(true); await flush(); publish(f, 2); await expect(pending).resolves.toBe(true); publish(f); expect(f.confirmed).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it('removes an aborted in-flight observer and rejects its late UI follow-up', async () => {
    const f = fixture(); const pending = f.run(); f.scope.abort(); expect(f.listeners.size).toBe(0); f.resolve(true); await expect(pending).resolves.toBe(true); expect(f.confirmed).not.toHaveBeenCalled();
  });
  it('contains a throwing follow-up delivered by the source subscription', async () => {
    const f = fixture(); f.confirmed.mockImplementation(() => { throw new Error('Controlled UI follow-up failure'); }); const pending = f.run(); f.resolve(true); await flush(); expect(() => publish(f)).not.toThrow(); await expect(pending).resolves.toBe(false); expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('could not be confirmed'), 'warning'); expect(f.listeners.size).toBe(0);
  });
});
