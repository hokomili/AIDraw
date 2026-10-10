import type { ReactElement } from 'react';
import type { WangSet } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WangTerrainSetList } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; hooks.effects.push(() => { previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; });
const parentSubject = process.env.AIDRAW_WANG_SET_ADMISSION_SUBJECT === 'parent';
const retirements = ['sets', 'selection', 'callback', 'removed', 'unmounted'] as const;
const deliveries = ['retired', 'current', 'none'] as const;
const channels = ['key', 'click', 'direct'] as const;
type Context = typeof retirements[number] | 'repaint'; type Channel = typeof channels[number]; type Delivery = typeof deliveries[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const ids = ['brick', 'berry', 'blade', 'sand', 'unicode'];
const names = ['Brick', 'Berry', 'Blade', 'Sand', ' Éclair'];
function fixture(selected = 'berry', supplied?: WangSet[]) {
  const onSelect = vi.fn();
  const props: Parameters<typeof WangTerrainSetList>[0] = { sets: supplied ?? ids.map((id, index) => ({ id, name: names[index], type: index % 2 ? 'edge' : 'mixed', colors: [], tiles: [] })), activeSetId: selected, onSelect };
  const dom = { activeElement: {} as unknown, hasFocus: () => true };
  const sources = new Map<string, any>(); let buttons: any[] = [];
  let listSource: any = { isConnected: true, ownerDocument: dom, closest: () => null, querySelectorAll: () => buttons.map(button => button.source), contains: (source: any) => buttons.some(button => button.source === source) };
  const render = () => {
    hooks.cursor = 0; const tree = WangTerrainSetList(props), all = elements(tree);
    if (tree.props.ref) tree.props.ref.current = listSource;
    buttons = all.filter(element => element.type === 'button').map((button, index) => {
      const id = props.sets[index].id; let source = sources.get(id);
      if (!source) { source = { isConnected: true, disabled: false, ownerDocument: dom, dataset: { wangSetId: id }, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; sources.set(id, source); }
      return { id, source, props: button.props };
    });
    hooks.effects.splice(0).forEach(effect => effect());
    return { root: tree.props, source: listSource, buttons: [...buttons], all };
  };
  const key = (view: ReturnType<typeof render>, index: number, name: string, extra: Record<string, unknown> = {}) => {
    dom.activeElement = view.buttons[index].source;
    const event = { currentTarget: view.buttons[index].source, target: view.buttons[index].source, key: name, timeStamp: 1000, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra };
    view.buttons[index].props.onKeyDown?.(event); return event;
  };
  const blur = (view: ReturnType<typeof render>, index: number, relatedTarget: unknown) => view.root.onBlur?.({ currentTarget: view.source, target: view.buttons[index].source, relatedTarget });
  const replaceList = () => { sources.forEach(source => { source.isConnected = false; }); sources.clear(); listSource = { isConnected: true, ownerDocument: dom, closest: () => null, querySelectorAll: () => buttons.map(button => button.source), contains: (source: any) => buttons.some(button => button.source === source) }; };
  const unmount = () => hooks.cleanups.forEach(cleanup => cleanup());
  return { props, onSelect, render, key, blur, replaceList, unmount, first: render(), dom, sources };
}

function renew(f: ReturnType<typeof fixture>, context: Context) {
  if (context === 'sets') f.props.sets = f.props.sets.map(set => ({ ...set, name: set.name + ' current' }));
  if (context === 'selection') f.props.activeSetId = 'sand';
  if (context === 'callback') f.props.onSelect = vi.fn();
  if (context === 'removed') f.props.sets = f.props.sets.slice(1);
  if (context === 'unmounted') { f.unmount(); return f.first; }
  return f.render();
}
function event(source: any) { return { currentTarget: source, target: source, key: 'End', timeStamp: 1000, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }; }
function observe(context: Context, channel: Channel, delivery: Delivery) {
  const f = fixture(), current = renew(f, context), before = structuredClone({ sets: f.props.sets, activeSetId: f.props.activeSetId }), view = delivery === 'retired' ? f.first : current, row = view.buttons[0], e = event(row.source);
  f.dom.activeElement = row.source; f.sources.forEach(source => { source.focus.mockClear(); source.scrollIntoView.mockClear(); });
  const callbacks = new Set([f.onSelect, f.props.onSelect]);
  if (delivery !== 'none') {
    if (channel === 'key') view.buttons[0].props.onKeyDown(e);
    else view.buttons[0].props.onClick(channel === 'direct' ? undefined : e);
  }
  const currentOwner = context !== 'unmounted' && (delivery === 'current' || context === 'repaint' && delivery === 'retired');
  const oldDirect = channel === 'direct' && context !== 'repaint' && parentSubject && (delivery === 'retired' || context === 'unmounted' && delivery === 'current');
  const accepts = delivery !== 'none' && (currentOwner || oldDirect);
  if (channel === 'key') {
    expect(e.preventDefault.mock.calls.length).toBe(accepts ? 1 : 0); expect(e.stopPropagation.mock.calls.length).toBe(accepts ? 1 : 0);
    expect(current.buttons.at(-1)!.source.focus.mock.calls).toEqual(accepts ? [[{ preventScroll: true }]] : []);
    expect(current.buttons.at(-1)!.source.scrollIntoView.mock.calls).toEqual(accepts ? [[{ block: 'nearest', inline: 'nearest' }]] : []);
    callbacks.forEach(callback => expect(callback).not.toHaveBeenCalled());
    expect(f.dom.activeElement).toBe(accepts ? current.buttons.at(-1)!.source : row.source);
  } else {
    const called = accepts ? view === f.first ? f.onSelect : f.props.onSelect : undefined;
    callbacks.forEach(callback => expect(vi.mocked(callback).mock.calls).toEqual(callback === called ? [[row.id]] : []));
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(e.stopPropagation).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(row.source);
  }
  f.sources.forEach(source => { if (channel !== 'key' || !accepts || source !== current.buttons.at(-1)!.source) { expect(source.focus).not.toHaveBeenCalled(); expect(source.scrollIntoView).not.toHaveBeenCalled(); } });
  expect({ sets: f.props.sets, activeSetId: f.props.activeSetId }).toEqual(before);
}
describe('Wang set current input admission', () => {
  const cases = retirements.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ context, channel, delivery }))));
  it.each(cases.filter(value => value.channel === 'direct' && (value.delivery === 'retired' || value.context === 'unmounted' && value.delivery === 'current')))('declines retained direct activation after $context with $delivery delivery', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  it.each(cases.filter(value => value.channel !== 'direct' || value.delivery !== 'retired' && !(value.context === 'unmounted' && value.delivery === 'current')))('keeps $delivery $channel admission after $context', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  it.each(channels.flatMap(channel => deliveries.map(delivery => ({ channel, delivery }))))('keeps unchanged repaint $delivery $channel admission', ({ channel, delivery }) => { observe('repaint', channel, delivery); });
  const reads = retirements.flatMap(context => (['key', 'click'] as const).flatMap(channel => (channel === 'key' ? ['currentTarget', 'ownerDocument', 'isConnected'] : ['defaultPrevented', 'currentTarget', 'isConnected']).map(field => ({ context, channel, field }))));
  it.each(reads)('declines retained $channel $field reads after $context', ({ context, channel, field }) => {
    const f = fixture(); renew(f, context); const row = f.first.buttons[0], e = event(row.source), before = structuredClone({ sets: f.props.sets, activeSetId: f.props.activeSetId }), object = field === 'isConnected' || field === 'ownerDocument' ? row.source : e;
    f.dom.activeElement = row.source; const getter = vi.fn(() => { throw new Error('retired Wang set input read'); }), descriptor = Object.getOwnPropertyDescriptor(object, field)!;
    Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => channel === 'key' ? row.props.onKeyDown(e) : row.props.onClick(e);
    if (parentSubject) expect(send).toThrow('retired Wang set input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(e.stopPropagation).not.toHaveBeenCalled();
    for (const callback of new Set([f.onSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
    f.sources.forEach(source => { expect(source.focus).not.toHaveBeenCalled(); expect(source.scrollIntoView).not.toHaveBeenCalled(); });
    expect(f.dom.activeElement).toBe(row.source); expect({ sets: f.props.sets, activeSetId: f.props.activeSetId }).toEqual(before);
  });
});
