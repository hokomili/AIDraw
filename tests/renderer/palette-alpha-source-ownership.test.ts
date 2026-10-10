import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteAlphaInput } from '../../src/renderer/components/PaletteAlphaInput';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; const values = hooks.values; return [values[index], (value: any) => { values[index] = typeof value === 'function' ? value(values[index]) : value; }]; },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous?.dependencies.length === dependencies.length && previous.dependencies.every((value: unknown, i: number) => Object.is(value, dependencies[i]))) return; const entry = { dependencies: [...dependencies], cleanup: undefined as (() => void) | undefined }; hooks.values[index] = entry; hooks.effects.push(() => { previous?.cleanup?.(); entry.cleanup = setup(); }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });
const parentSubject = process.env.AIDRAW_PALETTE_ALPHA_SOURCE_SUBJECT === 'parent';
const contexts = ['label', 'title', 'value', 'disabled', 'pending', 'onCommit', 'onFocusSource', 'onBlurSource'] as const;
const routes = ['change', 'keydown', 'focus', 'blur'] as const;
type Context = typeof contexts[number]; type Route = typeof routes[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

function fixture() {
  const owner = { current: undefined as unknown }, source = { isConnected: true, value: '' };
  const initialCommit = vi.fn<(alpha: number) => boolean>(() => false), initialFocus = vi.fn<(node: HTMLInputElement, event: any) => void>(node => { owner.current = node; }), initialBlur = vi.fn<(node: HTMLInputElement, event: any) => void>(() => { owner.current = undefined; });
  const props = { label: 'Alpha source', title: 'Byte opacity', value: 128, disabled: false, pending: false, onCommit: initialCommit, onFocusSource: initialFocus, onBlurSource: initialBlur };
  const render = () => { hooks.cursor = 0; hooks.effects = []; const children = elements(PaletteAlphaInput(props)), input = children.find(child => child.type === 'input')!.props; input.ref.current = source; source.value = String(input.value); hooks.effects.splice(0).forEach(effect => effect()); return { input, error: children.find(child => child.props.role === 'alert')?.props.children }; };
  const event = () => ({ currentTarget: source, key: 'Enter', defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const type = (input: any) => { source.value = '064'; input.onChange(event()); };
  const renew = (context: Context) => {
    if (context === 'label') props.label = 'Renewed alpha source';
    else if (context === 'title') props.title = 'Renewed byte opacity';
    else if (context === 'value') props.value = 64;
    else if (context === 'disabled') props.disabled = true;
    else if (context === 'pending') props.pending = true;
    else if (context === 'onCommit') props.onCommit = vi.fn<(alpha: number) => boolean>(() => false);
    else if (context === 'onFocusSource') props.onFocusSource = vi.fn<(node: HTMLInputElement, event: any) => void>(node => { owner.current = node; });
    else props.onBlurSource = vi.fn<(node: HTMLInputElement, event: any) => void>(() => { owner.current = undefined; });
    return render();
  };
  const callbacks = () => new Set([initialCommit, initialFocus, initialBlur, props.onCommit, props.onFocusSource, props.onBlurSource]);
  const clear = () => callbacks().forEach(callback => callback.mockClear());
  const data = () => ({ label: props.label, title: props.title, value: props.value, disabled: props.disabled, pending: props.pending });
  const old = render().input;
  return { props, source, owner, initialCommit, initialFocus, initialBlur, render, event, type, renew, callbacks, clear, data, old };
}

async function observe(context: Context, route: Route, delivery: 'retired' | 'current') {
  const f = fixture(); if (route === 'keydown') { f.type(f.old); f.render(); }
  let current = f.renew(context).input;
  if (route === 'blur') { f.type(current); current = f.render().input; current.onFocus(f.event()); }
  f.clear(); const before = structuredClone(f.data()), event = f.event(), input = delivery === 'retired' ? f.old : current;
  const blocked = f.props.disabled || f.props.pending, admitted = delivery === 'current' || parentSubject;
  if (route === 'change') { f.source.value = '064'; input.onChange(event); }
  else if (route === 'keydown') input.onKeyDown(event);
  else if (route === 'focus') input.onFocus(event);
  else input.onBlur(event);
  await flush(); let view = f.render();
  const accepts = admitted && !blocked, hasDraft = route === 'keydown' || (route === 'blur' && !blocked) || (route === 'change' && accepts);
  if (route === 'change') { view.input.onKeyDown(f.event()); await flush(); view = f.render(); }
  const finishes = accepts && route !== 'focus', originalValue = route === 'keydown' || (route === 'change' && delivery === 'retired') ? 128 : f.props.value;
  const commit = finishes && hasDraft && originalValue !== 64 ? route === 'keydown' || (route === 'change' && delivery === 'retired') ? f.initialCommit : f.props.onCommit : undefined;
  for (const callback of new Set([f.initialCommit, f.props.onCommit])) { if (callback === commit) expect(callback).toHaveBeenCalledExactlyOnceWith(64); else expect(callback).not.toHaveBeenCalled(); }
  const keptDraft = hasDraft && !(finishes && originalValue === 64);
  expect(view.input.value).toBe(keptDraft ? '064' : f.props.value); expect(f.source.value).toBe(String(view.input.value));
  if (commit) expect(view.error).toMatch(/not applied.*draft.*retained/i); else expect(view.error).toBeUndefined();
  for (const callback of new Set([f.initialFocus, f.props.onFocusSource])) expect(callback).toHaveBeenCalledTimes(route === 'focus' && admitted && callback === (delivery === 'retired' ? f.initialFocus : f.props.onFocusSource) ? 1 : 0);
  for (const callback of new Set([f.initialBlur, f.props.onBlurSource])) expect(callback).toHaveBeenCalledTimes(route === 'blur' && admitted && callback === (delivery === 'retired' ? f.initialBlur : f.props.onBlurSource) ? 1 : 0);
  expect(f.owner.current).toBe(route === 'focus' && admitted || route === 'blur' && !admitted ? f.source : undefined);
  expect(event.preventDefault).toHaveBeenCalledTimes(route === 'keydown' && accepts ? 1 : 0); expect(event.stopPropagation).toHaveBeenCalledTimes(route === 'keydown' && accepts ? 1 : 0);
  expect(f.data()).toEqual(before);
}

describe('palette alpha input source ownership', () => {
  const cases = contexts.flatMap(context => routes.map(route => ({ context, route })));
  const blocked = (value: { context: Context; route: Route }) => (value.context === 'disabled' || value.context === 'pending') && (value.route === 'change' || value.route === 'keydown');
  it.each(cases.filter(value => !blocked(value)))('refuses retained $context $route', async ({ context, route }) => { await observe(context, route, 'retired'); });
  it.each(cases.filter(blocked))('keeps blocked retained $context $route', async ({ context, route }) => { await observe(context, route, 'retired'); });
  it.each(cases)('keeps current $context $route', async ({ context, route }) => { await observe(context, route, 'current'); });
  it.each(cases)('declines retained $context $route getter', async ({ context, route }) => {
    const f = fixture(); if (route === 'keydown') { f.type(f.old); f.render(); } f.renew(context); f.clear(); const before = structuredClone(f.data()), beforeValue = f.render().input.value, getter = vi.fn(() => { throw new Error('retired alpha currentTarget read'); }), event = Object.defineProperty(f.event(), 'currentTarget', { get: getter });
    const send = () => route === 'change' ? f.old.onChange(event) : route === 'keydown' ? f.old.onKeyDown(event) : route === 'focus' ? f.old.onFocus(event) : f.old.onBlur(event);
    if (parentSubject) expect(send).toThrow('retired alpha currentTarget read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); await flush(); expect(f.render().input.value).toBe(beforeValue); expect(f.owner.current).toBeUndefined(); f.callbacks().forEach(callback => expect(callback).not.toHaveBeenCalled()); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.data()).toEqual(before);
  });
});
