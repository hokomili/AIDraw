import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileVariantSeedControl } from '../../src/renderer/components/TileVariantSeedControl';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, states: new Set<number>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; hooks.states.add(index); if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; hooks.states.clear(); });
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const routes = ['change', 'blur', 'key'] as const;
const deliveries = ['retained', 'current', 'none'] as const;
const retirements = ['reply pending', 'confirmed before publication', 'unmounted'] as const;
const renewals = ['repaint', 'source refresh'] as const;
type Context = typeof retirements[number] | typeof renewals[number];
type Route = typeof routes[number];
type View = { input: any; button: any; feedback: unknown };
const parentSubject = process.env.AIDRAW_TILE_SEED_INPUT_ADMISSION_SUBJECT === 'parent';
function fixture() {
  let settle: ((value: boolean) => void) | undefined;
  const original = vi.fn<(seed: number) => Promise<boolean>>(() => new Promise<boolean>(done => { settle = done; }));
  const newer = vi.fn<(seed: number) => Promise<boolean>>(async () => false), onNewStroke = vi.fn(async () => false);
  const props: Parameters<typeof TileVariantSeedControl>[0] = { group: 'ground', candidateCount: 2, seed: 7, sourceRevision: 0, onSeedBlur: original, onNewStroke };
  const source = { isConnected: true, value: '-00027.9', focus: vi.fn(), scrollIntoView: vi.fn() };
  let current: View, mounted = true;
  const render = (): View => { hooks.cursor = 0; const all = descendants(TileVariantSeedControl(props)), input = all.find(node => node.type === 'input')!.props; input.ref(source); current = { input, button: all.find(node => node.type === 'button')!.props, feedback: all.find(node => node.props.role === 'alert' || node.props.role === 'status')?.props.children }; return current; };
  const event = () => ({ currentTarget: source, target: source, key: 'Enter', defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const send = (view: View, route: Route, input: ReturnType<typeof event>) => { if (route === 'change') view.input.onChange(input); else if (route === 'blur') view.input.onBlur(input); else view.input.onKeyDown(input); };
  const old = render(); old.input.onChange(event()); render();
  const renew = async (context: Context) => {
    if (context === 'unmounted') { mounted = false; for (const value of hooks.values) value?.cleanup?.(); }
    else if (context === 'reply pending' || context === 'confirmed before publication') {
      old.input.onKeyDown(event());
      if (context === 'confirmed before publication') { settle!(true); await flush(); }
      render();
    } else { if (context === 'source refresh') { props.seed = 19; props.sourceRevision = 1; props.onSeedBlur = newer; } render(); }
    return mounted ? current : old;
  };
  const callbacks = [original, newer, onNewStroke];
  const calls = () => callbacks.map(callback => callback.mock.calls.map(tuple => [...tuple]));
  const state = () => [...hooks.states].sort((a, b) => a - b).map(index => ({ index, value: hooks.values[index] }));
  const data = () => ({ group: props.group, candidateCount: props.candidateCount, seed: props.seed, sourceRevision: props.sourceRevision });
  return { old, render, event, send, renew, callbacks, calls, state, data, source, original, newer, onNewStroke, mounted: () => mounted, settle: (value: boolean) => settle?.(value) };
}
async function observe(context: Context, route: Route, delivery: typeof deliveries[number]) {
  const f = fixture(), current = await f.renew(context), retired = retirements.includes(context as typeof retirements[number]);
  if (route === 'change') f.source.value = '-00013';
  const before = structuredClone(f.data()), state = structuredClone(f.state()), calls = structuredClone(f.calls()), writes = hooks.writes, raw = f.source.value, input = f.event();
  if (delivery !== 'none') f.send(delivery === 'retained' ? f.old : current, route, input);
  if (!retired && delivery !== 'none' && route !== 'change') { f.settle(false); await flush(); }
  const accepts = !retired && delivery !== 'none';
  expect(input.preventDefault.mock.calls.length).toBe(accepts && route === 'key' ? 1 : 0);
  expect(input.stopPropagation.mock.calls.length).toBe(accepts && route === 'key' ? 1 : 0);
  expect(f.original.mock.calls).toEqual(accepts && route !== 'change' ? [[-27]] : calls[0]);
  expect(f.newer.mock.calls).toEqual(calls[1]);
  expect(f.onNewStroke.mock.calls).toEqual(calls[2]);
  if (!accepts) { expect(hooks.writes).toBe(writes); expect(f.state()).toEqual(state); }
  else {
    const view = f.render();
    expect(view.input.value).toBe(route === 'change' ? '-00013' : '-00027.9');
    expect(view.input.readOnly).toBe(false);
    expect(view.input['aria-busy']).toBe(false);
    expect(view.input['aria-invalid']).toBe(route !== 'change');
    expect(view.feedback).toBe(route === 'change' ? 'Enter or leave the field to apply; Escape resets the seed draft.' : 'The edit was not applied. Your draft is retained; press Escape to reset it.');
  }
  expect(f.source.value).toBe(raw);
  expect(f.source.isConnected).toBe(true);
  expect(f.source.focus).not.toHaveBeenCalled();
  expect(f.source.scrollIntoView).not.toHaveBeenCalled();
  expect(f.data()).toEqual(before);
  if (context === 'reply pending') { f.settle(false); await flush(); }
}
describe('tile seed current input admission', () => {
  it.each(retirements.flatMap(context => routes.flatMap(route => deliveries.map(delivery => ({ context, route, delivery })))))('keeps $delivery $route quiet during $context', async ({ context, route, delivery }) => { await observe(context, route, delivery); });
  it.each(renewals.flatMap(context => routes.flatMap(route => deliveries.map(delivery => ({ context, route, delivery })))))('keeps initiating $delivery $route after $context', async ({ context, route, delivery }) => { await observe(context, route, delivery); });
  it.each(retirements.flatMap(context => routes.flatMap(route => ['currentTarget', 'isConnected'].map(field => ({ context, route, field })))))('declines retained $context $route $field reads', async ({ context, route, field }) => {
    const f = fixture(); await f.renew(context); const before = structuredClone(f.data()), state = structuredClone(f.state()), calls = structuredClone(f.calls()), writes = hooks.writes, input = f.event(), object = field === 'isConnected' ? f.source : input, descriptor = Object.getOwnPropertyDescriptor(object, field)!;
    const getter = vi.fn(() => { throw new Error('retired seed input read'); }); Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => f.send(f.old, route, input); if (parentSubject) expect(send).toThrow('retired seed input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
    expect(f.calls()).toEqual(calls); expect(hooks.writes).toBe(writes); expect(f.state()).toEqual(state); expect(f.source.value).toBe('-00027.9'); expect(f.source.isConnected).toBe(true);
    expect(f.source.focus).not.toHaveBeenCalled(); expect(f.source.scrollIntoView).not.toHaveBeenCalled(); expect(f.data()).toEqual(before);
    if (context === 'reply pending') { f.settle(false); await flush(); }
  });
});
