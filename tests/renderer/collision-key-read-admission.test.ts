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


const currentKeyAdmission = readFileSync(new URL('../../src/renderer/components/CollisionShapeEditor.tsx', import.meta.url), 'utf8').includes("if (!actionRef.current || actionRef.current.committing || event.defaultPrevented");
const reasons = ['idle', 'cancelled', 'unmounted', 'external pending', 'source revision', 'selection revision', 'completed'] as const;
type Reason = typeof reasons[number];
type KeyProbe = 'counting' | 'prevented throws' | 'native throws' | 'key throws';
async function retire(f: ReturnType<typeof fixture>, view: ReturnType<ReturnType<typeof fixture>['render']>, reason: Reason) {
  if (reason === 'idle') return;
  view.onPointerDown(f.event());
  if (reason === 'cancelled') view.onPointerCancel(f.event());
  else if (reason === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
  else if (reason === 'completed') view.onPointerUp(f.event(5, 4));
  else { if (reason === 'external pending') f.props.pending = true; else if (reason === 'source revision') f.props.sourceKey = 'revision-2/tile-1'; else f.props.selectedIds = []; f.render(); }
  f.grant(); await settle();
}
function keyProbe(kind: KeyProbe, policy: Partial<{ defaultPrevented: boolean; composing: boolean; key: string; alt: boolean; ctrl: boolean; meta: boolean; shift: boolean }> = {}) {
  const reads: string[] = [], fault = new Error('keyboard read sentinel'), preventDefault = vi.fn(), stopPropagation = vi.fn();
  const event = {
    get defaultPrevented() { reads.push('prevented'); if (kind === 'prevented throws') throw fault; return policy.defaultPrevented ?? false; },
    get nativeEvent() { reads.push('native'); if (kind === 'native throws') throw fault; return { get isComposing() { reads.push('composing'); return policy.composing ?? false; } }; },
    get key() { reads.push('key'); if (kind === 'key throws') throw fault; return policy.key ?? 'Escape'; },
    get altKey() { reads.push('alt'); return policy.alt ?? false; }, get ctrlKey() { reads.push('ctrl'); return policy.ctrl ?? false; },
    get metaKey() { reads.push('meta'); return policy.meta ?? false; }, get shiftKey() { reads.push('shift'); return policy.shift ?? false; },
    preventDefault, stopPropagation,
  };
  return { event, reads, fault, preventDefault, stopPropagation };
}
const kinds = ['counting', 'prevented throws', 'native throws', 'key throws'] as const;
const priorReads = (kind: KeyProbe) => kind === 'prevented throws' ? ['prevented'] : kind === 'native throws' ? ['prevented', 'native'] : kind === 'key throws' ? ['prevented', 'native', 'composing', 'key'] : ['prevented', 'native', 'composing', 'key', 'alt', 'ctrl', 'meta', 'shift'];
describe('collision canvas key admission', () => {
  it.each(reasons.flatMap(reason => kinds.map(kind => ({ reason, kind }))))('declines absent $reason action before a $kind keyboard source', async ({ reason, kind }) => {
    const f = fixture(), view = f.render(); await retire(f, view, reason); const e = keyProbe(kind);
    const before = { writes: hooks.writes, locks: f.acquire.mock.calls.length, selection: f.props.onSelect.mock.calls.length, commits: f.props.onCommit.mock.calls.length, captures: f.target.setPointerCapture.mock.calls.length, releases: f.release.mock.calls.length };
    if (currentKeyAdmission || kind === 'counting') expect(() => view.onKeyDown(e.event)).not.toThrow(); else expect(() => view.onKeyDown(e.event)).toThrow(e.fault);
    expect(e.reads).toEqual(currentKeyAdmission ? [] : priorReads(kind)); expect(hooks.writes).toBe(before.writes);
    expect(f.acquire).toHaveBeenCalledTimes(before.locks); expect(f.props.onSelect).toHaveBeenCalledTimes(before.selection); expect(f.props.onCommit).toHaveBeenCalledTimes(before.commits);
    expect(f.target.setPointerCapture).toHaveBeenCalledTimes(before.captures); expect(f.release).toHaveBeenCalledTimes(before.releases); expect(f.props.onError).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(e.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(reasons)('keeps quiet %s refusal without another state, lock or focus action', async reason => {
    const f = fixture(), view = f.render(); await retire(f, view, reason); const before = hooks.writes, commits = f.props.onCommit.mock.calls.length, e = keyProbe('counting');
    view.onKeyDown(e.event); expect(hooks.writes).toBe(before); expect(f.props.onCommit).toHaveBeenCalledTimes(commits); expect(e.preventDefault).not.toHaveBeenCalled(); expect(e.stopPropagation).not.toHaveBeenCalled();
  });
  it.each([
    { name: 'Escape', policy: {}, reads: priorReads('counting'), cancel: true },
    { name: 'default prevented', policy: { defaultPrevented: true }, reads: ['prevented'], cancel: false },
    { name: 'composition', policy: { composing: true }, reads: ['prevented', 'native', 'composing'], cancel: false },
    { name: 'another key', policy: { key: 'Enter' }, reads: ['prevented', 'native', 'composing', 'key'], cancel: false },
    { name: 'Alt', policy: { alt: true }, reads: ['prevented', 'native', 'composing', 'key', 'alt'], cancel: false },
    { name: 'Control', policy: { ctrl: true }, reads: ['prevented', 'native', 'composing', 'key', 'alt', 'ctrl'], cancel: false },
    { name: 'Meta', policy: { meta: true }, reads: ['prevented', 'native', 'composing', 'key', 'alt', 'ctrl', 'meta'], cancel: false },
    { name: 'Shift', policy: { shift: true }, reads: priorReads('counting'), cancel: false },
  ])('keeps current $name policy and cancellation', async ({ policy, reads, cancel }) => {
    const f = fixture(), view = f.render(); view.onPointerDown(f.event()); const e = keyProbe('counting', policy), before = hooks.writes;
    view.onKeyDown(e.event); expect(e.reads).toEqual(reads); expect(hooks.writes).toBe(before + (cancel ? 1 : 0));
    expect(e.preventDefault).toHaveBeenCalledTimes(cancel ? 1 : 0); expect(e.stopPropagation).toHaveBeenCalledTimes(cancel ? 1 : 0);
    expect(f.acquire).toHaveBeenCalledTimes(1); expect(f.props.onCommit).not.toHaveBeenCalled(); view.onPointerCancel(f.event()); f.grant(); await settle(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it.each(['prevented throws', 'native throws', 'key throws'] as const)('retains current %s getter fault before cancellation', async kind => {
    const f = fixture(), view = f.render(); view.onPointerDown(f.event()); const e = keyProbe(kind), before = hooks.writes;
    expect(() => view.onKeyDown(e.event)).toThrow(e.fault); expect(e.reads).toEqual(priorReads(kind)); expect(hooks.writes).toBe(before);
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(e.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onCommit).not.toHaveBeenCalled();
    view.onPointerCancel(f.event()); f.grant(); await settle();
  });
  it.each(kinds)('declines committing action before a %s keyboard source', async kind => {
    const f = fixture(); let complete!: (ok: boolean) => void; f.props.onCommit = vi.fn<Commit>(() => new Promise<boolean>(done => { complete = done; }));
    const view = f.render(); view.onPointerDown(f.event()); f.grant(); await settle(); view.onPointerUp(f.event(5, 4)); await settle();
    expect(f.props.onCommit).toHaveBeenCalledTimes(1); const e = keyProbe(kind), before = hooks.writes;
    if (currentKeyAdmission || kind === 'counting') expect(() => view.onKeyDown(e.event)).not.toThrow(); else expect(() => view.onKeyDown(e.event)).toThrow(e.fault);
    expect(e.reads).toEqual(currentKeyAdmission ? [] : priorReads(kind)); expect(hooks.writes).toBe(before); expect(f.props.onCommit).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(e.stopPropagation).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled(); complete(true); await settle(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
  it.each(['palette refresh', 'callback refresh'] as const)('keeps a valid retained keyboard callback across %s and captured lease release', async refresh => {
    const f = fixture(), saved = f.render(), originalCommit = f.props.onCommit, originalSelect = f.props.onSelect;
    const replacementCommit = vi.fn<Commit>(async () => true), replacementSelect = vi.fn<(ids: string[]) => void>();
    if (refresh === 'palette refresh') f.props.palette = structuredClone(f.props.palette); else { f.props.onCommit = replacementCommit; f.props.onSelect = replacementSelect; }
    f.render(); saved.onPointerDown(f.event()); const e = keyProbe('counting'); saved.onKeyDown(e.event); f.grant(); await settle();
    expect(e.reads).toEqual(priorReads('counting')); expect(e.preventDefault).toHaveBeenCalledTimes(1); expect(e.stopPropagation).toHaveBeenCalledTimes(1);
    expect(originalSelect).toHaveBeenCalledExactlyOnceWith([f.shape.id]); expect(originalCommit).not.toHaveBeenCalled(); expect(replacementCommit).not.toHaveBeenCalled(); expect(replacementSelect).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('lease');
  });
});
