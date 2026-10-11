import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ONION_SKIN_SETTINGS, type OnionSkinSettings } from '../../src/common/onion-skin';
import { OnionSkinSettingsPanel } from '../../src/renderer/components/OnionSkinSettingsPanel';

const parent = process.env.AIDRAW_ONION_VALUE_READ_ADMISSION_SUBJECT === 'parent';
const hooks = vi.hoisted(() => ({ refs: [] as Array<{ current: unknown }>, cursor: 0, cleanup: undefined as (() => void) | undefined }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => hooks.refs[hooks.cursor++] ??= { current: initial },
  useLayoutEffect: (setup: () => () => void) => { hooks.cleanup ??= setup(); },
}));
beforeEach(() => { hooks.refs = []; hooks.cursor = 0; hooks.cleanup = undefined; });
afterEach(() => hooks.cleanup?.());

const definitions = [
  { key: 'previousFrames', value: '3', expected: 3, numeric: true },
  { key: 'previousTint', value: '#234567', expected: '#234567', numeric: false },
  { key: 'previousOpacity', value: '0.45', expected: 0.45, numeric: true },
  { key: 'nextFrames', value: '4', expected: 4, numeric: true },
  { key: 'nextTint', value: '#abcdef', expected: '#abcdef', numeric: false },
  { key: 'nextOpacity', value: '0.55', expected: 0.55, numeric: true },
] as const;
type Definition = typeof definitions[number];
type Source = { isConnected: boolean; value: string };
type Retirement = 'detached' | 'unregistered' | 'replaced' | 'lease-replaced' | 'closed' | 'unmounted';
const retirements: Retirement[] = ['detached', 'unregistered', 'replaced', 'lease-replaced', 'closed', 'unmounted'];
const deliveries = ['retained', 'current', 'none'] as const;
const numeric = definitions.filter(definition => definition.numeric);
function descendants(value: any): ReactElement<any>[] {
  return Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
}
function fixture(definition: Definition) {
  const sources = definitions.map(item => ({ isConnected: true, value: item.value } as Source));
  const callbacks = [vi.fn(), vi.fn()], close = vi.fn();
  let settings: OnionSkinSettings = { ...DEFAULT_ONION_SKIN_SETTINGS }, callbackIndex = 0;
  const render = () => {
    hooks.cursor = 0;
    const tree = OnionSkinSettingsPanel({ settings, onClose: close, onChange: patch => {
      callbacks[callbackIndex](patch);
      settings = { ...settings, ...patch };
    } });
    const inputs = descendants(tree).filter(node => node.type === 'input' || node.type === 'select');
    inputs.forEach((node, index) => node.props.ref(sources[index]));
    return { tree, inputs, input: inputs[definitions.indexOf(definition)] };
  };
  const initial = render(), retained = initial.input.props.onChange, source = sources[definitions.indexOf(definition)], before = structuredClone(settings);
  const refresh = () => { callbackIndex = 1; return render(); };
  return { sources, callbacks, close, initial, retained, source, before, refresh, settings: () => settings,
    snapshot: () => ({ settings, callbacks: callbacks.map(callback => callback.mock.calls), closes: close.mock.calls }) };
}
function retire(f: ReturnType<typeof fixture>, definition: Definition, retirement: Retirement) {
  let view = f.initial;
  if (retirement === 'detached') f.source.isConnected = false;
  else if (retirement === 'unregistered') f.initial.input.props.ref(null);
  else if (retirement === 'replaced') {
    f.sources[definitions.indexOf(definition)] = { isConnected: true, value: definition.value };
    view = f.refresh();
  } else if (retirement === 'lease-replaced') view = f.refresh();
  else if (retirement === 'closed') descendants(f.initial.tree).find(node => node.props['aria-label'] === 'Close onion skin settings')!.props.onClick({ currentTarget: f.source });
  else hooks.cleanup?.();
  return view.input.props.onChange;
}
function proposal(definition: Definition) { return { [definition.key]: definition.expected }; }

describe('onion value current read admission', () => {
  for (const definition of definitions) for (const retirement of retirements) it.each(deliveries)(`retains exact ${definition.key} ${retirement} %s delivery`, delivery => {
    const f = fixture(definition), current = retire(f, definition, retirement), before = f.snapshot();
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : current)({ currentTarget: f.source });
    const admitted = retirement === 'lease-replaced' && delivery === 'current';
    expect(f.snapshot()).toEqual(admitted
      ? { settings: { ...before.settings, ...proposal(definition) }, callbacks: [[], [[proposal(definition)]]], closes: before.closes }
      : before);
    expect(f.source.isConnected).toBe(retirement !== 'detached');
  });
  for (const definition of definitions) it.each(deliveries)(`retains current ${definition.key} %s repaint`, delivery => {
    const f = fixture(definition), current = f.refresh().input.props.onChange;
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : current)({ currentTarget: f.source });
    expect(f.snapshot()).toEqual({ settings: delivery === 'current' ? { ...f.before, ...proposal(definition) } : f.before,
      callbacks: delivery === 'current' ? [[], [[proposal(definition)]]] : [[], []], closes: [] });
  });
  for (const definition of definitions) it.each(retirements)(`declines retained ${definition.key} %s value getter before admission`, retirement => {
    const f = fixture(definition); retire(f, definition, retirement); const before = f.snapshot(), failure = new Error('retired value getter');
    Object.defineProperty(f.source, 'value', { get: () => { throw failure; }, configurable: true });
    const deliver = () => f.retained({ currentTarget: f.source });
    if (parent) expect(deliver).toThrow(failure); else expect(deliver).not.toThrow();
    expect(f.snapshot()).toEqual(before);
  });
  for (const definition of numeric) it.each(retirements)(`declines retained ${definition.key} %s numeric coercion before admission`, retirement => {
    const f = fixture(definition); retire(f, definition, retirement); const before = f.snapshot(), failure = new Error('retired numeric coercion');
    Object.defineProperty(f.source, 'value', { value: { valueOf: () => { throw failure; } } as unknown as string, configurable: true });
    const deliver = () => f.retained({ currentTarget: f.source });
    if (parent) expect(deliver).toThrow(failure); else expect(deliver).not.toThrow();
    expect(f.snapshot()).toEqual(before);
  });
  for (const definition of definitions) it(`keeps handled current ${definition.key} value getter quiet`, () => {
    const f = fixture(definition), failure = new Error('handled value getter');
    Object.defineProperty(f.source, 'value', { get: () => { throw failure; }, configurable: true });
    expect(() => f.retained({ defaultPrevented: true, currentTarget: f.source })).not.toThrow();
    expect(f.settings()).toEqual(f.before);
    expect(f.callbacks.map(callback => callback.mock.calls)).toEqual([[], []]);
  });
  for (const definition of numeric) it(`keeps handled current ${definition.key} numeric coercion quiet`, () => {
    const f = fixture(definition), failure = new Error('handled numeric coercion');
    Object.defineProperty(f.source, 'value', { value: { valueOf: () => { throw failure; } } as unknown as string, configurable: true });
    expect(() => f.retained({ defaultPrevented: true, currentTarget: f.source })).not.toThrow();
    expect(f.snapshot()).toEqual({ settings: f.before, callbacks: [[], []], closes: [] });
  });
  for (const definition of definitions) it(`keeps admitted current ${definition.key} value getter failure visible`, () => {
    const f = fixture(definition), failure = new Error('current value getter');
    Object.defineProperty(f.source, 'value', { get: () => { throw failure; }, configurable: true });
    expect(() => f.retained({ currentTarget: f.source })).toThrow(failure);
    expect(f.snapshot()).toEqual({ settings: f.before, callbacks: [[], []], closes: [] });
  });
  for (const definition of numeric) it(`keeps admitted current ${definition.key} numeric coercion failure visible`, () => {
    const f = fixture(definition), failure = new Error('current numeric coercion');
    Object.defineProperty(f.source, 'value', { value: { valueOf: () => { throw failure; } } as unknown as string, configurable: true });
    expect(() => f.retained({ currentTarget: f.source })).toThrow(failure);
    expect(f.snapshot()).toEqual({ settings: f.before, callbacks: [[], []], closes: [] });
  });
});
