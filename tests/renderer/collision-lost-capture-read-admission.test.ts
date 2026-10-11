import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { createPixelDocument, type CollisionShape } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollisionShapeEditor } from '../../src/renderer/components/CollisionShapeEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return previous.callback; hooks.values[index] = { deps: [...deps], callback }; return callback; },
  useMemo: (factory: () => unknown) => factory(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useEffect: () => undefined,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
type Commit = (shapes: CollisionShape[], label: string) => Promise<boolean>;
function fixture() {
  const shape: CollisionShape = { id: 'shape', type: 'rectangle', x: 1, y: 1, width: 6, height: 6, properties: { kept: true } };
  let resolve!: (result: { acquired: boolean; lockId?: string }) => void; let reject!: (error: Error) => void;
  const acquire = vi.fn(() => new Promise<{ acquired: boolean; lockId?: string }>((done, fail) => { resolve = done; reject = fail; })); const release = vi.fn(async () => undefined);
  vi.stubGlobal('window', { aidraw: { acquireHumanLock: acquire, releaseHumanLock: release } });
  const props = { pending: undefined as boolean | undefined, documentId: 'document', tilesetId: 'tileset', sourceKey: 'revision-1/tile-0', palette: createPixelDocument().palette, sourceX: 0, sourceY: 0, width: 16, height: 16, shapes: [shape], selectedIds: [shape.id], onSelect: vi.fn<(ids: string[]) => void>(), onCommit: vi.fn<Commit>(async () => true), onError: vi.fn() } satisfies Parameters<typeof CollisionShapeEditor>[0];
  const target = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 192, height: 192 }), setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn(), focus: vi.fn() };
  const event = (x = 3, y = 3, pointerId = 1) => ({ button: 0, pointerId, clientX: x * 12, clientY: y * 12, currentTarget: target, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const render = () => { hooks.cursor = 0; return descendants(CollisionShapeEditor({ ...props })).find((entry) => entry.type === 'canvas')!.props; };
  return { props, shape, target, acquire, release, event, render, reject: (error: Error) => reject(error), grant: (acquired = true) => resolve({ acquired, lockId: acquired ? 'lease' : undefined }) };
}


const currentLostCaptureAdmission = readFileSync(new URL('../../src/renderer/components/CollisionShapeEditor.tsx', import.meta.url), 'utf8').includes("onLostPointerCapture={(event) => { const current = gestureRef.current; if (!current) return; if (current.action.pointer?.id === event.pointerId)");
const reasons = ['idle', 'cancelled', 'unmounted', 'external pending', 'source revision', 'selection revision', 'completed'] as const;
type Reason = typeof reasons[number];
type Probe = 'counting' | 'pointer throws';
async function retire(f: ReturnType<typeof fixture>, view: ReturnType<ReturnType<typeof fixture>['render']>, reason: Reason) {
  if (reason === 'idle') return;
  view.onPointerDown(f.event());
  if (reason === 'cancelled') view.onPointerCancel(f.event());
  else if (reason === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
  else if (reason === 'completed') view.onPointerUp(f.event(5, 4));
  else { if (reason === 'external pending') f.props.pending = true; else if (reason === 'source revision') f.props.sourceKey = 'revision-2/tile-1'; else f.props.selectedIds = []; f.render(); }
  f.grant(); await settle();
}
function probe(f: ReturnType<typeof fixture>, kind: Probe, pointerId: { id: number | undefined } = { id: 1 }) {
  const reads = { pointer: 0, target: 0 }, fault = new Error('pointer read sentinel');
  const event = { ...f.event(5, 4), get pointerId() { reads.pointer++; if (kind === 'pointer throws') throw fault; return pointerId.id as number; }, get currentTarget() { reads.target++; return f.target; } };
  return { event, reads, fault };
}
describe('collision canvas lost-capture admission', () => {
  it.each(reasons.flatMap(reason => (['counting', 'pointer throws'] as const).map(kind => ({ reason, kind }))))('declines absent $reason gesture before a $kind pointer source', async ({ reason, kind }) => {
    const f = fixture(), view = f.render(); await retire(f, view, reason); const e = probe(f, kind);
    const before = { writes: hooks.writes, locks: f.acquire.mock.calls.length, selection: f.props.onSelect.mock.calls.length, commits: f.props.onCommit.mock.calls.length, captures: f.target.setPointerCapture.mock.calls.length, releases: f.release.mock.calls.length };
    if (currentLostCaptureAdmission || kind === 'counting') expect(() => view.onLostPointerCapture(e.event)).not.toThrow(); else expect(() => view.onLostPointerCapture(e.event)).toThrow(e.fault);
    expect(e.reads).toEqual({ pointer: currentLostCaptureAdmission ? 0 : 1, target: 0 });
    expect(hooks.writes).toBe(before.writes); expect(f.acquire).toHaveBeenCalledTimes(before.locks); expect(f.props.onSelect).toHaveBeenCalledTimes(before.selection); expect(f.props.onCommit).toHaveBeenCalledTimes(before.commits);
    expect(f.target.setPointerCapture).toHaveBeenCalledTimes(before.captures); expect(f.release).toHaveBeenCalledTimes(before.releases); expect(f.props.onError).not.toHaveBeenCalled();
  });
  it.each(reasons)('keeps quiet %s absent-gesture delivery without a state write', async reason => {
    const f = fixture(), view = f.render(); await retire(f, view, reason); const before = hooks.writes, commits = f.props.onCommit.mock.calls.length;
    view.onLostPointerCapture(f.event()); expect(hooks.writes).toBe(before); expect(f.props.onCommit).toHaveBeenCalledTimes(commits);
  });
  it.each([1, 2, undefined])('keeps current pointer %s matching and capture behavior', async pointerId => {
    const f = fixture(), view = f.render(); view.onPointerDown(f.event()); const e = probe(f, 'counting', { id: pointerId }), before = hooks.writes;
    view.onLostPointerCapture(e.event); expect(e.reads).toEqual({ pointer: 1, target: 0 }); expect(hooks.writes).toBe(before + (pointerId === 1 ? 1 : 0));
    expect(f.acquire).toHaveBeenCalledTimes(1); expect(f.props.onCommit).not.toHaveBeenCalled(); view.onPointerCancel(f.event()); f.grant(); await settle();
  });
  it('retains current pointer getter faults before capture or state', async () => {
    const f = fixture(), view = f.render(); view.onPointerDown(f.event()); const e = probe(f, 'pointer throws'), before = hooks.writes;
    expect(() => view.onLostPointerCapture(e.event)).toThrow(e.fault); expect(e.reads).toEqual({ pointer: 1, target: 0 }); expect(hooks.writes).toBe(before); expect(f.props.onCommit).not.toHaveBeenCalled();
    view.onPointerCancel(f.event()); f.grant(); await settle();
  });
  it('declines absent idle gesture before an undefined pointer can request a redundant state write', () => {
    const f = fixture(), view = f.render(), e = probe(f, 'counting', { id: undefined }), before = hooks.writes;
    view.onLostPointerCapture(e.event); expect(e.reads).toEqual({ pointer: currentLostCaptureAdmission ? 0 : 1, target: 0 }); expect(hooks.writes).toBe(before + (currentLostCaptureAdmission ? 0 : 1));
    expect(f.acquire).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onCommit).not.toHaveBeenCalled();
  });
  it.each(['palette refresh', 'callback refresh'] as const)('keeps a valid retained lost-capture callback across %s with its captured commit', async refresh => {
    const f = fixture(), saved = f.render(), originalCommit = f.props.onCommit, originalSelect = f.props.onSelect;
    const replacementCommit = vi.fn<Commit>(async () => true), replacementSelect = vi.fn<(ids: string[]) => void>();
    if (refresh === 'palette refresh') f.props.palette = structuredClone(f.props.palette); else { f.props.onCommit = replacementCommit; f.props.onSelect = replacementSelect; }
    f.render(); saved.onPointerDown(f.event()); const e = probe(f, 'counting'); saved.onLostPointerCapture(e.event); f.grant(); await settle();
    expect(e.reads).toEqual({ pointer: 1, target: 0 }); expect(originalSelect).toHaveBeenCalledExactlyOnceWith([f.shape.id]); expect(originalCommit).not.toHaveBeenCalled();
    expect(replacementCommit).not.toHaveBeenCalled(); expect(replacementSelect).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
});
