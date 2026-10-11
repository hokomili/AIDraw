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


const currentButtonAdmission = readFileSync(new URL('../../src/renderer/components/CollisionShapeEditor.tsx', import.meta.url), 'utf8').includes("if (pending.current || actionRef.current || !owner.current.mounted || owner.current.sourceKey !== props.sourceKey || event.button !== 0) return;");

const reasons = ['unmounted', 'external pending', 'source revision', 'active gesture'] as const;
type Reason = typeof reasons[number];
type Probe = 'counting' | 'button throws';
function retire(f: ReturnType<typeof fixture>, view: ReturnType<ReturnType<typeof fixture>['render']>, reason: Reason) {
  if (reason === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
  else if (reason === 'active gesture') view.onPointerDown(f.event());
  else { if (reason === 'external pending') f.props.pending = true; else f.props.sourceKey = 'revision-2/tile-1'; f.render(); }
}
function probe(f: ReturnType<typeof fixture>, kind: Probe, button = 0) {
  const reads = { button: 0, target: 0 }, fault = new Error('button read sentinel');
  const event = { ...f.event(), get button() { reads.button++; if (kind === 'button throws') throw fault; return button; }, get currentTarget() { reads.target++; return f.target; } };
  return { event, reads, fault };
}
async function drain(f: ReturnType<typeof fixture>, view: ReturnType<ReturnType<typeof fixture>['render']>, reason: Reason) {
  if (reason === 'active gesture') { view.onPointerCancel(f.event()); f.grant(); await settle(); }
}
describe('collision canvas button admission', () => {
  it.each(reasons.flatMap(reason => (['counting', 'button throws'] as const).map(kind => ({ reason, kind }))))('declines retired $reason before a $kind button source', async ({ reason, kind }) => {
    const f = fixture(), view = f.render(); retire(f, view, reason);
    const before = { writes: hooks.writes, locks: f.acquire.mock.calls.length, focus: f.target.focus.mock.calls.length, captures: f.target.setPointerCapture.mock.calls.length }, e = probe(f, kind);
    if (currentButtonAdmission || kind === 'counting') expect(() => view.onPointerDown(e.event)).not.toThrow(); else expect(() => view.onPointerDown(e.event)).toThrow(e.fault);
    expect(e.reads).toEqual({ button: currentButtonAdmission ? 0 : 1, target: 0 });
    expect(hooks.writes).toBe(before.writes); expect(f.acquire).toHaveBeenCalledTimes(before.locks);
    expect(f.target.focus).toHaveBeenCalledTimes(before.focus); expect(f.target.setPointerCapture).toHaveBeenCalledTimes(before.captures);
    expect(f.props.onSelect).toHaveBeenCalledTimes(reason === 'active gesture' ? 1 : 0); expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.props.onError).not.toHaveBeenCalled();
    await drain(f, view, reason);
  });
  it.each(reasons)('keeps quiet %s refusal without another state, lock or focus action', async reason => {
    const f = fixture(), view = f.render(); retire(f, view, reason);
    const before = { writes: hooks.writes, locks: f.acquire.mock.calls.length, focus: f.target.focus.mock.calls.length };
    view.onPointerDown(f.event());
    expect(hooks.writes).toBe(before.writes); expect(f.acquire).toHaveBeenCalledTimes(before.locks); expect(f.target.focus).toHaveBeenCalledTimes(before.focus);
    expect(f.props.onCommit).not.toHaveBeenCalled(); await drain(f, view, reason);
  });
  it.each([0, 1, 2])('keeps current button %s behavior and exactly one button read', async button => {
    const f = fixture(), view = f.render(), e = probe(f, 'counting', button);
    view.onPointerDown(e.event);
    expect(e.reads).toEqual({ button: 1, target: button === 0 ? 4 : 0 }); expect(f.acquire).toHaveBeenCalledTimes(button === 0 ? 1 : 0);
    expect(f.target.focus).toHaveBeenCalledTimes(button === 0 ? 1 : 0); expect(f.target.setPointerCapture).toHaveBeenCalledTimes(button === 0 ? 1 : 0);
    expect(f.props.onCommit).not.toHaveBeenCalled(); if (button === 0) { view.onPointerCancel(f.event()); f.grant(); await settle(); }
  });
  it('retains current button getter faults before focus, state or locking', () => {
    const f = fixture(), view = f.render(), e = probe(f, 'button throws'), before = hooks.writes;
    expect(() => view.onPointerDown(e.event)).toThrow(e.fault); expect(e.reads).toEqual({ button: 1, target: 0 });
    expect(hooks.writes).toBe(before); expect(f.acquire).not.toHaveBeenCalled(); expect(f.target.focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it.each(['palette refresh', 'callback refresh'] as const)('keeps a valid retained pointer callback across %s with its captured commit', async refresh => {
    const f = fixture(), saved = f.render(), originalCommit = f.props.onCommit, originalSelect = f.props.onSelect;
    const replacementCommit = vi.fn<Commit>(async () => true), replacementSelect = vi.fn<(ids: string[]) => void>();
    if (refresh === 'palette refresh') f.props.palette = structuredClone(f.props.palette);
    else { f.props.onCommit = replacementCommit; f.props.onSelect = replacementSelect; }
    f.render(); const e = probe(f, 'counting'); saved.onPointerDown(e.event); saved.onPointerUp(f.event(5, 4)); f.grant(); await settle();
    expect(e.reads).toEqual({ button: 1, target: 4 }); expect(originalSelect).toHaveBeenCalledExactlyOnceWith([f.shape.id]);
    expect(originalCommit).toHaveBeenCalledExactlyOnceWith([{ ...f.shape, x: 3, y: 2 }], 'Move collision');
    expect(replacementCommit).not.toHaveBeenCalled(); expect(replacementSelect).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
});
