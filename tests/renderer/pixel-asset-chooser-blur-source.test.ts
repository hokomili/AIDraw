import { createPixelSprite, createPixelTilemap, createPixelTileset } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PixelAssetChooser } from '../../src/renderer/components/PixelAssetChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_ASSET_CHOOSER_BLUR_SOURCE_SUBJECT === 'parent';
const contexts = ['projection', 'selection', 'callback'] as const;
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
  const key = (source: any, value: string, timeStamp: number) => {
    dom.activeElement = source; const event = { currentTarget: source, key: value, timeStamp, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    source.props.onKeyDown(event); render(); return event;
  };
  const old = render(); key(nodes.get(brick.id), 'b', 1000); const source = nodes.get(berry.id);
  const renew = (context: typeof contexts[number]) => {
    if (context === 'projection') props.assets = props.assets.map(asset => ({ ...asset }));
    if (context === 'selection') props.activeAssetId = blade.id;
    if (context === 'callback') props.onSelect = vi.fn<(id: string) => void>();
    const current = render(); source.focus(); render(); nodes.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); }); return current;
  };
  const data = () => ({ assets: props.assets, activeAssetId: props.activeAssetId });
  const deliver = (current: any, delivery: typeof deliveries[number], event = { currentTarget: list, target: source, relatedTarget: {} }) => { if (delivery !== 'none') (delivery === 'retired' ? old : current).onBlur(event); };
  return { props, originalSelect, old, source, nodes, list, body, dom, render, key, renew, data, deliver, brick, berry, blade, river };
}
function callbacksRemainUncalled(f: ReturnType<typeof fixture>) { for (const callback of new Set([f.originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled(); }

describe('project asset blur source ownership', () => {
  const cases = contexts.flatMap(context => deliveries.map(delivery => ({ context, delivery })));
  it.each(cases)('keeps $delivery focus-memory behavior after $context renewal', ({ context, delivery }) => {
    const f = fixture(), current = f.renew(context), before = structuredClone(f.data()), callback = f.props.onSelect;
    expect(hooks.values[2].current).toBe(f.source); f.deliver(current, delivery);
    const retain = delivery === 'none' || (delivery === 'retired' && !parentSubject);
    expect(hooks.values[2].current).toBe(retain ? f.source : null);
    expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before); expect(f.props.onSelect).toBe(callback); callbacksRemainUncalled(f);
    f.nodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
    f.source.isConnected = false; f.dom.activeElement = f.body; f.props.assets = f.props.assets.filter(asset => asset.id !== f.berry.id);
    const expected = structuredClone(f.data()), target = f.nodes.get(f.props.activeAssetId); f.render();
    expect(target.focus.mock.calls).toEqual(retain ? [[{ preventScroll: true }]] : []);
    expect(target.scrollIntoView.mock.calls).toEqual(retain ? [[{ block: 'nearest', inline: 'nearest' }]] : []);
    expect(f.dom.activeElement).toBe(retain ? target : f.body); expect(f.data()).toEqual(expected); callbacksRemainUncalled(f);
    f.dom.activeElement = f.body; f.props.assets = [...f.props.assets]; f.render();
    expect(target.focus).toHaveBeenCalledTimes(retain ? 1 : 0); expect(target.scrollIntoView).toHaveBeenCalledTimes(retain ? 1 : 0); expect(f.data()).toEqual(expected);
  });

  it.each(cases)('keeps $delivery name-prefix behavior after $context renewal', ({ context, delivery }) => {
    const f = fixture(), current = f.renew(context), before = structuredClone(f.data()); f.deliver(current, delivery);
    const retain = delivery === 'none' || (delivery === 'retired' && !parentSubject), target = f.nodes.get(retain ? f.brick.id : f.river.id);
    const event = f.key(f.source, 'r', 1100), buttons = [...f.nodes.values()].filter(node => f.props.assets.some(asset => asset.id === node.id));
    expect(f.dom.activeElement).toBe(target); expect(buttons.filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([target.id]);
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(f.data()).toEqual(before); callbacksRemainUncalled(f);
  });

  it.each(contexts.flatMap(context => (['currentTarget', 'relatedTarget', 'target'] as const).map(property => ({ context, property }))))('declines retired $context blur $property reads', ({ context, property }) => {
    const f = fixture(); f.renew(context); const before = structuredClone(f.data()), getters = new Map<string, ReturnType<typeof vi.fn>>(), event = {};
    for (const name of ['currentTarget', 'relatedTarget', 'target']) { const getter = vi.fn(() => { if (name === property) throw new Error('retired '+property+' read'); return name === 'currentTarget' ? f.list : name === 'target' ? f.source : {}; }); getters.set(name, getter); Object.defineProperty(event, name, { get: getter }); }
    if (parentSubject) expect(() => f.old.onBlur(event)).toThrow('retired '+property+' read'); else expect(() => f.old.onBlur(event)).not.toThrow();
    expect(getters.get(property)).toHaveBeenCalledTimes(parentSubject ? 1 : 0);
    if (!parentSubject) expect([...getters.values()].every(getter => getter.mock.calls.length === 0)).toBe(true);
    expect(hooks.values[2].current).toBe(f.source); expect(hooks.values[3].current.query).toBe(parentSubject && property === 'target' ? '' : 'b');
    expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before); callbacksRemainUncalled(f);
    f.nodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
  });
});
