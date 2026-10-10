import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser, type TilesetTileChooserProps } from '../../src/renderer/components/TilesetTileChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const parentSubject = process.env.AIDRAW_TILESET_CHOOSER_INPUT_ADMISSION_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const, contexts = ['kind', 'projection', 'order', 'selection', 'callback', 'removed'] as const;
const channels = ['key', 'click'] as const, deliveries = ['retired', 'current', 'none'] as const;
type Context = typeof contexts[number] | 'repaint'; type Channel = typeof channels[number]; type Delivery = typeof deliveries[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture(kind: typeof kinds[number]) {
  const ids = kind === 'atlas' ? [0, 1, 2, 3, 4] : [0, 10, 300, 1022, 4095], originalSelect = vi.fn<(id: number) => void>();
  const props: TilesetTileChooserProps = { sourceKind: kind, tileIds: ids, selectedTileId: ids[0], onSelect: originalSelect };
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const nodes = new Map<number, any>(); let buttons: any[] = [], rootProps: any;
  const grid = { querySelectorAll: () => buttons, querySelector: () => buttons.find(source => source.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const tree = TilesetTileChooser(props) as ReactElement<any>; rootProps = tree.props; rootProps.ref.current = grid;
    buttons = elements(tree).filter(element => element.type === 'button').map(element => {
      const id = element.props['data-tile-id']; let source = nodes.get(id);
      if (!source) { source = { id, isConnected: true, ownerDocument: dom, props: element.props, closest: () => grid, offsetTop: 0, focus: vi.fn(), scrollIntoView: vi.fn() }; source.focus.mockImplementation(() => { dom.activeElement = source; rootProps.onFocus({ target: source }); }); nodes.set(id, source); }
      source.props = element.props; source.offsetTop = Math.floor(props.tileIds.indexOf(id) / 3) * 40; return source;
    });
    hooks.effects.splice(0).forEach(effect => effect()); return tree.props;
  };
  render(); const source = nodes.get(ids[1]), retired = { key: source.props.onKeyDown, click: source.props.onClick };
  dom.activeElement = source; rootProps.onFocus({ target: source });
  const renew = (context: Context) => {
    if (context === 'kind') props.sourceKind = props.sourceKind === 'atlas' ? 'image-collection' : 'atlas';
    else if (context === 'projection') props.tileIds = [...props.tileIds];
    else if (context === 'order') props.tileIds = [props.tileIds[4], ...props.tileIds.slice(0, 4)];
    else if (context === 'selection') props.selectedTileId = ids[3];
    else if (context === 'callback') props.onSelect = vi.fn<(id: number) => void>();
    else if (context === 'removed') props.tileIds = props.tileIds.filter(id => id !== source.id);
    render(); nodes.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); });
    return buttons.includes(source) ? { key: source.props.onKeyDown, click: source.props.onClick } : undefined;
  };
  const data = () => ({ sourceKind: props.sourceKind, tileIds: props.tileIds, selectedTileId: props.selectedTileId });
  const positions = () => buttons.map(node => [node.id, node.props.tabIndex]);
  const memory = () => hooks.values[2].current;
  return { props, originalSelect, dom, source, retired, renew, render, data, positions, memory, nodes, currentButtons: () => buttons };
}
const event = (source: any) => ({ currentTarget: source, key: 'End', defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
function observe(kind: typeof kinds[number], context: Context, channel: Channel, delivery: Delivery) {
  const f = fixture(kind), current = f.renew(context), before = structuredClone(f.data()), positions = f.positions(), source = f.source, input = event(source), memory = f.memory();
  const handler = delivery === 'retired' ? f.retired[channel] : current?.[channel], accepts = delivery !== 'none' && Boolean(handler) && (delivery === 'current' || context === 'repaint');
  const target = accepts && channel === 'key' ? f.currentButtons().at(-1) : undefined;
  if (delivery !== 'none') handler?.(input);
  expect(input.preventDefault.mock.calls.length).toBe(target ? 1 : 0); expect(input.stopPropagation.mock.calls.length).toBe(target ? 1 : 0);
  for (const callback of new Set([f.originalSelect, f.props.onSelect])) expect(vi.mocked(callback).mock.calls).toEqual(accepts && callback === f.props.onSelect ? [[target?.id ?? source.id]] : []);
  for (const node of f.nodes.values()) { expect(node.focus.mock.calls).toEqual(node === target ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(node === target ? [[{ block: 'nearest', inline: 'nearest' }]] : []); }
  expect(f.dom.activeElement).toBe(target ?? source); expect(f.memory()).toBe(target ?? memory); expect(f.data()).toEqual(before);
  f.render(); expect(f.positions()).toEqual(positions); expect(f.data()).toEqual(before);
}
describe('tileset chooser current input admission', () => {
  it.each(kinds.flatMap(kind => contexts.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ kind, context, channel, delivery }))))))('keeps $delivery $kind $channel input after $context', ({ kind, context, channel, delivery }) => { observe(kind, context, channel, delivery); });
  it.each(kinds.flatMap(kind => channels.flatMap(channel => deliveries.map(delivery => ({ kind, channel, delivery })))))('keeps unchanged $delivery $kind $channel repaint input', ({ kind, channel, delivery }) => { observe(kind, 'repaint', channel, delivery); });
  it.each(kinds.flatMap(kind => contexts.flatMap(context => channels.flatMap(channel => (channel === 'key' ? ['currentTarget', 'isConnected'] : ['defaultPrevented', 'currentTarget', 'isConnected']).map(field => ({ kind, context, channel, field }))))))('declines retained $kind $context $channel $field reads', ({ kind, context, channel, field }) => {
    const f = fixture(kind); f.renew(context); const before = structuredClone(f.data()), input = event(f.source), memory = f.memory(), object = field === 'isConnected' ? f.source : input, descriptor = Object.getOwnPropertyDescriptor(object, field)!;
    const getter = vi.fn(() => { throw new Error('retired tileset input read'); }); Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => f.retired[channel](input); if (parentSubject) expect(send).toThrow('retired tileset input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
    for (const callback of new Set([f.originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
    for (const node of f.nodes.values()) { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); }
    expect(f.memory()).toBe(memory); expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before);
  });
});
