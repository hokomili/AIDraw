import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import * as core from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollisionPointEditor } from '../../src/renderer/components/CollisionPointEditor';

const currentReadAdmission = readFileSync(new URL('../../src/renderer/components/CollisionPointEditor.tsx', import.meta.url), 'utf8').includes("const changeDraft = (axis: 'x' | 'y', readValue: () => string) => {");

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps?: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (deps && previous?.deps?.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps, cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const key = (value: string, flags: Record<string, unknown> = {}) => ({ key: value, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });
type Commit = (shape: core.CollisionShape, label: string) => Promise<boolean>;
function fixture(type: 'polygon' | 'polyline' = 'polygon', kind: 'collision' | 'map object' = 'collision') {
  const shape: core.CollisionShape = { id: 'shape', type, x: 10, y: -5, points: [{ x: 0.5, y: -2.25 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }], properties: { solid: true } };
  let resolve!: (result: boolean) => void; let reject!: (error: Error) => void;
  const onChange = vi.fn<Commit>(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
  const props = { shape, sourceKey: 'revision-0/tile-1/shape', onChange, kind, disabled: false, pending: undefined as boolean | undefined };
  const render = () => {
    hooks.cursor = 0; const elements = descendants(CollisionPointEditor(props));
    const status = elements.find((entry) => entry.props.role === 'status')?.props.children;
    return { elements, inputs: elements.filter((entry) => entry.type === 'input').map((entry) => entry.props),
      number: elements.find((entry) => entry.props['aria-label']?.endsWith(' point number'))!.props,
      button: (label: string) => elements.find((entry) => entry.type === 'button' && entry.props.children === label)!.props,
      keyboard: elements.find((entry) => entry.props.className === 'collision-point-coordinates')!.props.onKeyDown,
      error: elements.find((entry) => entry.props.role === 'alert')?.props.children,
      stale: status === undefined ? undefined : [status].flat().join(''),
    };
  };
  return { props, shape, onChange, render, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}


const routes = (['collision', 'map object'] as const).flatMap(kind => (['x', 'y'] as const).map(axis => ({ kind, axis, at: axis === 'x' ? 0 : 1 })));
const retirements = ['unmounted', 'disabled', 'external pending', 'source revision', 'local pending'] as const;
type Retirement = typeof retirements[number];
type Probe = 'counting' | 'target throws' | 'value throws';
function retire(f: ReturnType<typeof fixture>, view: ReturnType<ReturnType<typeof fixture>['render']>, reason: Retirement) {
  if (reason === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
  else if (reason === 'local pending') { view.inputs[0].onChange({ currentTarget: { value: '19.125' } }); view.keyboard(key('Enter')); }
  else { if (reason === 'disabled') f.props.disabled = true; if (reason === 'external pending') f.props.pending = true; if (reason === 'source revision') f.props.sourceKey = 'retired-source-key'; f.render(); }
}
function eventProbe(probe: Probe, value = '03.7500') {
  const reads = { target: 0, value: 0 }, fault = new Error('coordinate read sentinel');
  const source = { get value() { reads.value++; if (probe === 'value throws') throw fault; return value; } };
  const event = { get currentTarget() { reads.target++; if (probe === 'target throws') throw fault; return source; } };
  return { event, reads, fault };
}
describe('collision point current read admission', () => {
  it.each(routes.flatMap(route => retirements.flatMap(reason => (['counting', 'target throws', 'value throws'] as const).map(probe => ({ ...route, reason, probe })))))('declines retired $kind $axis $reason before a $probe coordinate source', ({ kind, at, reason, probe }) => {
    const f = fixture('polygon', kind), view = f.render(); retire(f, view, reason);
    const before = { writes: hooks.writes, commits: f.onChange.mock.calls.length }, e = eventProbe(probe);
    if (currentReadAdmission || probe === 'counting') expect(() => view.inputs[at].onChange(e.event)).not.toThrow();
    else expect(() => view.inputs[at].onChange(e.event)).toThrow(e.fault);
    expect(e.reads).toEqual(currentReadAdmission ? { target: 0, value: 0 } : { target: 1, value: probe === 'target throws' ? 0 : 1 });
    expect(hooks.writes).toBe(before.writes); expect(f.onChange).toHaveBeenCalledTimes(before.commits);
  });
  it.each(routes.flatMap(route => retirements.map(reason => ({ ...route, reason }))))('declines quiet $kind $axis $reason without a state or commit change', ({ kind, at, reason }) => {
    const f = fixture('polygon', kind), view = f.render(); retire(f, view, reason);
    const before = { writes: hooks.writes, commits: f.onChange.mock.calls.length };
    view.inputs[at].onChange({ currentTarget: { value: '19.125' } });
    expect(hooks.writes).toBe(before.writes); expect(f.onChange).toHaveBeenCalledTimes(before.commits);
  });
  it.each(routes)('keeps exact current $kind $axis drafting and reads target/value once', ({ kind, at }) => {
    const f = fixture('polygon', kind), view = f.render(), e = eventProbe('counting');
    view.inputs[at].onChange(e.event);
    expect(e.reads).toEqual({ target: 1, value: 1 });
    expect(f.render().inputs[at].value).toBe('03.7500'); expect(f.onChange).not.toHaveBeenCalled();
    expect(f.render().inputs[1 - at].value).toBe(at === 0 ? '-2.25' : '0.5');
  });
  it.each(routes.flatMap(route => (['target throws', 'value throws'] as const).map(probe => ({ ...route, probe }))))('retains current $kind $axis $probe failures without a write', ({ kind, at, probe }) => {
    const f = fixture('polygon', kind), view = f.render(), e = eventProbe(probe), before = hooks.writes;
    expect(() => view.inputs[at].onChange(e.event)).toThrow(e.fault);
    expect(e.reads).toEqual({ target: 1, value: probe === 'value throws' ? 1 : 0 });
    expect(hooks.writes).toBe(before); expect(f.onChange).not.toHaveBeenCalled();
    expect(f.render().inputs[at].value).toBe(at === 0 ? 0.5 : -2.25);
  });
  it.each(routes.flatMap(route => (['callback refresh', 'draft refresh'] as const).map(refresh => ({ ...route, refresh }))))('keeps valid retained $kind $axis callbacks across $refresh and the original draft commit', async ({ kind, at, refresh }) => {
    const f = fixture('polygon', kind), saved = f.render();
    if (refresh === 'draft refresh') saved.inputs[1 - at].onChange({ currentTarget: { value: '06.2500' } });
    const replacement = vi.fn<Commit>(async () => true); f.props.onChange = replacement; f.render();
    const e = eventProbe('counting', '03.7500'); saved.inputs[at].onChange(e.event);
    expect(e.reads).toEqual({ target: 1, value: 1 }); expect(f.render().inputs[at].value).toBe('03.7500');
    f.render().keyboard(key('Enter'));
    const expected = { x: at === 0 ? 3.75 : refresh === 'draft refresh' ? 6.25 : 0.5, y: at === 1 ? 3.75 : refresh === 'draft refresh' ? 6.25 : -2.25 };
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ ...f.shape, points: [expected, ...f.shape.points!.slice(1)] }, `Edit ${kind} point coordinates`);
    expect(replacement).not.toHaveBeenCalled(); f.resolve(false); await settle();
    expect(f.render().inputs[at].value).toBe('03.7500'); expect(f.render().error).toMatch(/not applied/);
  });
});
