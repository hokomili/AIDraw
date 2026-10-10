import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteAlphaInput } from '../../src/renderer/components/PaletteAlphaInput';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, states: new Set<number>(), writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; hooks.states.add(index); if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; const values = hooks.values; return [values[index], (value: any) => { hooks.writes++; values[index] = typeof value === 'function' ? value(values[index]) : value; }]; },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => void | (() => void), deps: readonly unknown[]) => {
    const index = hooks.cursor++, before = hooks.values[index];
    if (!before || deps.length !== before.deps.length || deps.some((value, position) => !Object.is(value, before.deps[position]))) { before?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() }; }
  },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.states.clear(); hooks.writes = 0; vi.restoreAllMocks(); });
const parentSubject = process.env.AIDRAW_PALETTE_ALPHA_LIFECYCLE_ADMISSION_SUBJECT === 'parent';
const routes = ['change', 'key', 'focus', 'blur'] as const, deliveries = ['retired', 'current', 'none'] as const;
type Route = typeof routes[number]; type Delivery = typeof deliveries[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

function fixture() {
  const source = { isConnected: true, value: '128', focus: vi.fn(), scrollIntoView: vi.fn() }, owner = { current: undefined as unknown };
  const commit = vi.fn<(value: number) => boolean>(() => false), focus = vi.fn((node: HTMLInputElement) => { owner.current = node; }), blur = vi.fn(() => { owner.current = undefined; });
  const props = { label: 'Alpha lifecycle', title: 'Exact byte opacity', value: 128, disabled: false, pending: false, onCommit: commit, onFocusSource: focus, onBlurSource: blur };
  const render = () => { hooks.cursor = 0; const all = elements(PaletteAlphaInput(props)), input = all.find(element => element.type === 'input')!.props; input.ref.current = source; return { input, error: all.find(element => element.props.role === 'alert')?.props.children }; };
  const event = () => ({ currentTarget: source, key: 'Enter', defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const first = render(); source.value = '064'; first.input.onChange(event()); const old = render().input; old.onFocus(event()); commit.mockClear(); focus.mockClear(); blur.mockClear();
  const callbacks = () => [commit, focus, blur], state = () => [...hooks.states].map(index => hooks.values[index]), data = () => ({ label: props.label, title: props.title, value: props.value, disabled: props.disabled, pending: props.pending });
  const renew = (unmounted: boolean) => { if (unmounted) { for (const value of hooks.values) value?.cleanup?.(); return old; } return render().input; };
  const send = (input: any, route: Route, value = event()) => route === 'change' ? input.onChange(value) : route === 'key' ? input.onKeyDown(value) : route === 'focus' ? input.onFocus(value) : input.onBlur(value);
  return { props, source, owner, commit, focus, blur, old, render, event, callbacks, state, data, renew, send };
}
async function observe(unmounted: boolean, route: Route, delivery: Delivery) {
  const f = fixture(), current = f.renew(unmounted), before = structuredClone(f.data()), state = structuredClone(f.state()), owner = f.owner.current, writes = hooks.writes, input = f.event();
  if (route === 'change') f.source.value = '032'; const raw = f.source.value;
  if (delivery !== 'none') f.send(delivery === 'retired' ? f.old : current, route, input); await flush();
  const accepts = !unmounted && delivery !== 'none', notification = delivery !== 'none' && (accepts || parentSubject) && (route === 'focus' || route === 'blur');
  expect(f.commit.mock.calls).toEqual(accepts && (route === 'key' || route === 'blur') ? [[64]] : []);
  expect(f.focus.mock.calls).toEqual(notification && route === 'focus' ? [[f.source, input]] : []); expect(f.blur.mock.calls).toEqual(notification && route === 'blur' ? [[f.source, input]] : []);
  expect(f.owner.current).toBe(notification && route === 'blur' ? undefined : owner);
  expect(input.preventDefault.mock.calls.length).toBe(accepts && route === 'key' ? 1 : 0); expect(input.stopPropagation.mock.calls.length).toBe(accepts && route === 'key' ? 1 : 0);
  expect(hooks.writes - writes).toBe(accepts ? route === 'change' ? 2 : route === 'key' || route === 'blur' ? 4 : 0 : 0);
  const expected = accepts && route === 'change' ? ['032', false, undefined] : accepts && (route === 'key' || route === 'blur') ? ['064', false, 'The edit was not applied. Your draft is retained; press Escape to reset it.'] : state;
  expect(f.state()).toEqual(expected); expect(f.source.value).toBe(raw); expect(f.data()).toEqual(before); expect(f.source.isConnected).toBe(true);
  expect(f.source.focus).not.toHaveBeenCalled(); expect(f.source.scrollIntoView).not.toHaveBeenCalled();
}
describe('palette alpha current lifecycle admission', () => {
  const cleanup = routes.flatMap(route => deliveries.map(delivery => ({ route, delivery }))), changed = (value: { route: Route; delivery: Delivery }) => (value.route === 'focus' || value.route === 'blur') && value.delivery !== 'none';
  it.each(cleanup.filter(changed))('refuses retained cleanup $delivery $route notification', async ({ route, delivery }) => { await observe(true, route, delivery); });
  it.each(cleanup.filter(value => !changed(value)))('keeps quiet cleanup $delivery $route', async ({ route, delivery }) => { await observe(true, route, delivery); });
  it.each(routes.flatMap(route => deliveries.map(delivery => ({ route, delivery }))))('keeps unchanged $delivery $route repaint', async ({ route, delivery }) => { await observe(false, route, delivery); });
  it.each(routes.flatMap(route => ['currentTarget', 'isConnected'].map(field => ({ route, field }))))('declines retained cleanup $route $field reads', async ({ route, field }) => {
    const f = fixture(); f.renew(true); const input = f.event(), before = structuredClone(f.data()), state = structuredClone(f.state()), owner = f.owner.current, writes = hooks.writes, object = field === 'isConnected' ? f.source : input, descriptor = Object.getOwnPropertyDescriptor(object, field)!;
    const getter = vi.fn(() => { throw new Error('retired alpha lifecycle input read'); }); Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => f.send(f.old, route, input); if (parentSubject) expect(send).toThrow('retired alpha lifecycle input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor); await flush();
    for (const callback of f.callbacks()) expect(callback).not.toHaveBeenCalled(); expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
    expect(hooks.writes).toBe(writes); expect(f.state()).toEqual(state); expect(f.owner.current).toBe(owner); expect(f.data()).toEqual(before); expect(f.source.value).toBe('064');
    expect(f.source.focus).not.toHaveBeenCalled(); expect(f.source.scrollIntoView).not.toHaveBeenCalled();
  });
});
