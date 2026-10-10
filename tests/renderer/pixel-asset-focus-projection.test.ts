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
const parentSubject = process.env.AIDRAW_ASSET_FOCUS_PROJECTION_SUBJECT === 'parent';
const contexts = ['projection', 'order', 'selection', 'callback'] as const;
const deliveries = ['retired', 'current', 'none'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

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
  render();
  const berryNode = nodes.get(berry.id), target = nodes.get(river.id), retired = target.props.onFocus;
  dom.activeElement = berryNode; berryNode.props.onFocus({ currentTarget: berryNode }); render();
  const renew = (context: typeof contexts[number]) => {
    if (context === 'projection') props.assets = props.assets.map(asset => ({ ...asset }));
    if (context === 'order') props.assets = [props.assets[3], ...props.assets.slice(0, 3)];
    if (context === 'selection') props.activeAssetId = blade.id;
    if (context === 'callback') props.onSelect = vi.fn<(id: string) => void>();
    render(); nodes.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); }); return target.props.onFocus;
  };
  const data = () => ({ assets: props.assets, activeAssetId: props.activeAssetId });
  return { props, originalSelect, body, dom, nodes, list, berryNode, target, retired, renew, render, data, brick, berry, blade, river };
}
function quiet(f: ReturnType<typeof fixture>) {
  for (const callback of new Set([f.originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
  f.nodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
}

describe('project asset focus projection ownership', () => {
  it.each(contexts.flatMap(context => deliveries.map(delivery => ({ context, delivery }))))('keeps $delivery focus-memory behavior after $context renewal', ({ context, delivery }) => {
    const f = fixture(), current = f.renew(context), before = structuredClone(f.data()), writes = hooks.writes;
    f.dom.activeElement = f.target;
    if (delivery !== 'none') expect((delivery === 'retired' ? f.retired : current)({ currentTarget: f.target })).toBeUndefined();
    expect(hooks.writes).toBe(writes + (delivery === 'current' ? 1 : 0)); expect(hooks.values[2].current).toBe(delivery === 'current' ? f.target : f.berryNode);
    f.render();
    expect([...f.nodes.values()].filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([delivery === 'current' ? f.river.id : f.berry.id]);
    expect(f.dom.activeElement).toBe(f.target); expect(f.data()).toEqual(before); quiet(f);
  });

  it.each(contexts.flatMap(context => (['currentTarget', 'isConnected'] as const).map(property => ({ context, property }))))('declines retired $context focus $property reads', ({ context, property }) => {
    const f = fixture(); f.renew(context); const before = structuredClone(f.data()), writes = hooks.writes;
    f.dom.activeElement = f.target; const event = {}, getter = vi.fn(() => { throw new Error('retired '+property+' read'); });
    if (property === 'currentTarget') Object.defineProperty(event, property, { get: getter });
    else { Object.defineProperty(f.target, property, { get: getter, configurable: true }); Object.defineProperty(event, 'currentTarget', { value: f.target }); }
    if (parentSubject) expect(() => f.retired(event)).toThrow('retired '+property+' read'); else expect(() => f.retired(event)).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); expect(hooks.writes).toBe(writes); expect(hooks.values[2].current).toBe(f.berryNode);
    if (property === 'isConnected') Object.defineProperty(f.target, property, { value: true, writable: true, configurable: true });
    f.render();
    expect([...f.nodes.values()].filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([f.berry.id]);
    expect(f.dom.activeElement).toBe(f.target); expect(f.data()).toEqual(before); quiet(f);
  });
});
