import { createPixelSprite, createPixelTilemap, createPixelTileset } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PixelAssetChooser } from '../../src/renderer/components/PixelAssetChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: unknown) => { hooks.writes++; hooks.values[index] = value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const parentSubject = process.env.AIDRAW_ASSET_INPUT_ADMISSION_SUBJECT === 'parent';
const retirements = ['projection', 'order', 'selection', 'callback', 'removed'] as const;
const channels = ['key', 'click'] as const, deliveries = ['retired', 'current', 'none'] as const;
type Context = typeof retirements[number] | 'repaint'; type Channel = typeof channels[number]; type Delivery = typeof deliveries[number];
function fixture() {
  const brick = createPixelSprite('Brick', 16, 12), berry = createPixelSprite('Berry', 8, 8), blade = createPixelTileset('Blade', brick.id, 8, 6, 2, 2), river = createPixelTilemap('River');
  const originalSelect = vi.fn<(id: string) => void>(), props = { assets: [brick, berry, blade, river], activeAssetId: brick.id, onSelect: originalSelect };
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const nodes = new Map<string, any>(); let buttons: any[] = [];
  const list = { contains: (target: unknown) => buttons.includes(target), querySelectorAll: () => buttons, querySelector: () => buttons.find(node => node.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const tree = PixelAssetChooser(props); tree.props.ref.current = list;
    buttons = elements(tree).filter(child => child.type === 'button').map(child => {
      const id = child.props['data-asset-id']; let node = nodes.get(id);
      if (!node) { node = { id, isConnected: true, ownerDocument: dom, props: child.props, focus: vi.fn(), scrollIntoView: vi.fn() }; node.focus.mockImplementation(() => { dom.activeElement = node; node.props.onFocus({ currentTarget: node }); }); nodes.set(id, node); }
      node.props = child.props; return node;
    });
    hooks.effects.splice(0).forEach(effect => effect()); return tree.props;
  };
  render(); const source = nodes.get(berry.id), retired = { key: source.props.onKeyDown, click: source.props.onClick };
  dom.activeElement = source; source.props.onFocus({ currentTarget: source }); render();
  const renew = (context: Context) => {
    if (context === 'projection') props.assets = props.assets.map(asset => ({ ...asset }));
    else if (context === 'order') props.assets = [props.assets[3], ...props.assets.slice(0, 3)];
    else if (context === 'selection') props.activeAssetId = blade.id;
    else if (context === 'callback') props.onSelect = vi.fn<(id: string) => void>();
    else if (context === 'removed') props.assets = props.assets.filter(asset => asset.id !== berry.id);
    render(); nodes.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); });
    return buttons.includes(source) ? { key: source.props.onKeyDown, click: source.props.onClick } : undefined;
  };
  const data = () => ({ assets: props.assets, activeAssetId: props.activeAssetId });
  const positions = () => buttons.map(node => [node.id, node.props.tabIndex]);
  return { props, originalSelect, dom, nodes, source, retired, renew, render, data, positions, currentButtons: () => buttons };
}
const input = (source: any) => ({ currentTarget: source, target: source, key: 'End', timeStamp: 1000, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
function observe(context: Context, channel: Channel, delivery: Delivery) {
  const f = fixture(), current = f.renew(context), event = input(f.source), before = structuredClone(f.data()), beforePositions = f.positions(), writes = hooks.writes, memory = hooks.values[2].current;
  f.dom.activeElement = f.source;
  const accepts = delivery !== 'none' && context !== 'removed' && (delivery === 'current' || context === 'repaint'), target = accepts && channel === 'key' ? f.currentButtons().at(-1) : undefined;
  if (delivery !== 'none') (delivery === 'retired' ? f.retired : current)?.[channel]?.(event);
  expect(event.preventDefault.mock.calls.length).toBe(target ? 1 : 0); expect(event.stopPropagation.mock.calls.length).toBe(target ? 1 : 0);
  expect(hooks.writes).toBe(writes + (target ? 2 : 0)); expect(hooks.values[2].current).toBe(target ?? memory);
  f.nodes.forEach(node => { expect(node.focus.mock.calls).toEqual(node === target ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(node === target ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
  for (const callback of new Set([f.originalSelect, f.props.onSelect])) expect(callback.mock.calls).toEqual(accepts && channel === 'click' && callback === f.props.onSelect ? [[f.source.id]] : []);
  expect(f.dom.activeElement).toBe(target ?? f.source); expect(f.data()).toEqual(before);
  f.render(); expect(f.positions()).toEqual(target ? f.currentButtons().map(node => [node.id, node === target ? 0 : -1]) : beforePositions);
}
describe('project asset current input admission', () => {
  it.each(retirements.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ context, channel, delivery })))))('keeps $delivery $channel input after $context', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  it.each(channels.flatMap(channel => deliveries.map(delivery => ({ channel, delivery }))))('keeps unchanged repaint $delivery $channel input', ({ channel, delivery }) => { observe('repaint', channel, delivery); });
  it.each(retirements.flatMap(context => channels.flatMap(channel => (['defaultPrevented', 'currentTarget', 'isConnected'] as const).map(field => ({ context, channel, field })))))('declines retained $context $channel $field reads', ({ context, channel, field }) => {
    const f = fixture(); f.renew(context); f.dom.activeElement = f.source;
    const event = input(f.source), object = field === 'isConnected' ? f.source : event, descriptor = Object.getOwnPropertyDescriptor(object, field)!, before = structuredClone(f.data()), beforePositions = f.positions(), writes = hooks.writes, memory = hooks.values[2].current;
    const getter = vi.fn(() => { throw new Error('retired asset input read'); }); Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => f.retired[channel](event);
    if (parentSubject) expect(send).toThrow('retired asset input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(hooks.values[2].current).toBe(memory);
    f.nodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
    for (const callback of new Set([f.originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
    expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before); f.render(); expect(f.positions()).toEqual(beforePositions);
  });
});
