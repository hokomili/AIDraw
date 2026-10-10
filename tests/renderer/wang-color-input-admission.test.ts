import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WangTerrainSetEditor } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (dependencies && old?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, old.dependencies[i]))) return; hooks.effects.push(() => { old?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const names = [' Amber', 'Amethyst', 'Azure', 'Fire', 'E\u0301bène'];
const ids = [7, 12, 254, 3, 99];
function fixture(count = 5, pending = false) {
  const callbacks = { onRename: vi.fn(() => true), onChangeType: vi.fn(), onChangeColor: vi.fn(() => true), onDeleteColor: vi.fn() };
  const props: Parameters<typeof WangTerrainSetEditor>[0] = { set: { id: 'land', name: 'Long named land terrain', type: 'mixed', colors: ids.slice(0, count).map((id, index) => ({ id, name: names[index], color: '#12345680', tileId: 0, probability: 1 })), tiles: [] }, pending, children: 'Signature remains adjacent', ...callbacks };
  const dom = { activeElement: {} as unknown, hasFocus: vi.fn(() => true) };
  const sources: any[] = ids.slice(0, count).map(id => { const source: any = { isConnected: true, disabled: false, ownerDocument: dom, dataset: { wangColorId: String(id) }, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; return source; });
  let queried = sources, hidden = false;
  const list: any = { isConnected: true, ownerDocument: dom, querySelectorAll: vi.fn(() => queried), closest: vi.fn(() => hidden ? {} : null), contains: (target: unknown) => sources.includes(target) };
  const entrySource: any = { isConnected: true, disabled: false, ownerDocument: dom };
  const render = () => { hooks.cursor = 0; const tree = WangTerrainSetEditor(props), all = elements(tree), root = all.find(element => element.props.className === 'wang-color-list')!, cards = all.filter(element => element.type === 'fieldset' && element.props.className === 'wang-color-card'), entry = all.find(element => element.props.className === 'wang-color-browse'); const projectedSources = props.set.colors.map(color => sources.find(source => source.dataset.wangColorId === String(color.id))!); queried = projectedSources; if (root.props.ref) root.props.ref.current = list; if (entry?.props.ref) entry.props.ref.current = entrySource; hooks.effects.splice(0).forEach(effect => effect()); return { tree, all, root: root.props, cards, projectedSources, entry: entry?.props }; };
  const key = (view: ReturnType<typeof render>, index: number, name: string, extra: Record<string, unknown> = {}, focused = true) => { if (focused) dom.activeElement = sources[index]; const event: any = { currentTarget: sources[index], target: sources[index], key: name, timeStamp: 100, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra }; view.cards[index]?.props.onKeyDown?.(event); return event; };
  const enter = (view: ReturnType<typeof render>, extra: Record<string, unknown> = {}, focused = true) => { if (focused) dom.activeElement = entrySource; view.entry?.onClick?.({ currentTarget: entrySource, ...extra }); };
  const blur = (view: ReturnType<typeof render>, relatedTarget: unknown) => view.root.onBlur?.({ currentTarget: list, relatedTarget });
  const unchanged = () => Object.values(callbacks).forEach(callback => expect(callback).not.toHaveBeenCalled());
  return { props, callbacks, dom, sources, list, entrySource, render, key, enter, blur, unchanged, hide: () => { hidden = true; }, truncate: () => { queried = sources.slice(1); }, unmount: () => hooks.values.forEach(value => value?.cleanup?.()), first: render() };
}

const parentSubject = process.env.AIDRAW_WANG_COLOR_ADMISSION_SUBJECT === 'parent';
const retirements = ['set', 'colors', 'onRename', 'onChangeType', 'onChangeColor', 'onDeleteColor', 'empty', 'unmounted'] as const;
const channels = ['key', 'entry'] as const, deliveries = ['retired', 'current', 'none'] as const;
type Context = typeof retirements[number] | 'repaint' | 'pending'; type Channel = typeof channels[number]; type Delivery = typeof deliveries[number];
function renew(f: ReturnType<typeof fixture>, context: Context) {
  if (context === 'set') f.props.set = { ...f.props.set, name: 'Published current set' };
  else if (context === 'colors') f.props.set = { ...f.props.set, colors: [...f.props.set.colors].reverse() };
  else if (context === 'empty') f.props.set = { ...f.props.set, colors: [] };
  else if (context === 'pending') f.props.pending = true;
  else if (context === 'unmounted') { f.unmount(); return f.first; }
  else if (context !== 'repaint') f.props[context] = vi.fn(() => true);
  return f.render();
}
function deliveryEvent(source: any) { return { currentTarget: source, target: source, key: 'End', timeStamp: 100, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }; }
function observe(context: Context, channel: Channel, delivery: Delivery) {
  const f = fixture(), current = renew(f, context), view = delivery === 'retired' ? f.first : current, source = channel === 'key' ? view.projectedSources[1] ?? f.sources[1] : f.entrySource, event = deliveryEvent(source), before = structuredClone({ set: f.props.set, pending: f.props.pending });
  f.dom.activeElement = source;
  f.sources.forEach(value => { value.focus.mockClear(); value.scrollIntoView.mockClear(); });
  const callbacks = new Set([...Object.values(f.callbacks), f.props.onRename, f.props.onChangeType, f.props.onChangeColor, f.props.onDeleteColor]);
  if (delivery !== 'none') { if (channel === 'key') view.cards[1]?.props.onKeyDown(event); else view.entry?.onClick(event); }
  const accepts = delivery !== 'none' && context !== 'empty' && context !== 'unmounted' && (delivery === 'current' || context === 'repaint' || context === 'pending'), target = accepts ? channel === 'key' ? current.projectedSources.at(-1) : current.projectedSources[0] : undefined;
  expect(event.preventDefault.mock.calls.length).toBe(accepts && channel === 'key' ? 1 : 0);
  expect(event.stopPropagation.mock.calls.length).toBe(accepts && channel === 'key' ? 1 : 0);
  f.sources.forEach(value => { expect(value.focus.mock.calls).toEqual(value === target ? [[{ preventScroll: true }]] : []); expect(value.scrollIntoView.mock.calls).toEqual(value === target ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
  expect(f.dom.activeElement).toBe(target ?? source);
  callbacks.forEach(callback => expect(callback).not.toHaveBeenCalled());
  expect({ set: f.props.set, pending: f.props.pending }).toEqual(before);
}
describe('Wang color current input admission', () => {
  const cases = retirements.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ context, channel, delivery }))));
  it.each(cases)('keeps $delivery $channel browsing after $context', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  it.each((['repaint', 'pending'] as const).flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ context, channel, delivery })))))('keeps $context $delivery $channel browsing', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  const reads = retirements.flatMap(context => channels.flatMap(channel => (channel === 'key' ? ['currentTarget', 'ownerDocument'] : ['defaultPrevented', 'currentTarget', 'ownerDocument']).map(field => ({ context, channel, field }))));
  it.each(reads)('declines retained $channel $field reads after $context', ({ context, channel, field }) => {
    const f = fixture(); renew(f, context); const source = channel === 'key' ? f.sources[1] : f.entrySource, event = deliveryEvent(source), before = structuredClone({ set: f.props.set, pending: f.props.pending }), object = field === 'ownerDocument' ? source : event;
    f.dom.activeElement = source; f.sources.forEach(value => { value.focus.mockClear(); value.scrollIntoView.mockClear(); });
    const getter = vi.fn(() => { throw new Error('retired Wang color input read'); }), descriptor = Object.getOwnPropertyDescriptor(object, field)!;
    Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => channel === 'key' ? f.first.cards[1].props.onKeyDown(event) : f.first.entry!.onClick(event);
    if (parentSubject) expect(send).toThrow('retired Wang color input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    f.sources.forEach(value => { expect(value.focus).not.toHaveBeenCalled(); expect(value.scrollIntoView).not.toHaveBeenCalled(); });
    for (const callback of new Set([...Object.values(f.callbacks), f.props.onRename, f.props.onChangeType, f.props.onChangeColor, f.props.onDeleteColor])) expect(callback).not.toHaveBeenCalled();
    expect(f.dom.activeElement).toBe(source); expect({ set: f.props.set, pending: f.props.pending }).toEqual(before);
  });
});
