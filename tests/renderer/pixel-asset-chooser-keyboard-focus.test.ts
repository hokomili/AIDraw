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
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const parentSubject = process.env.AIDRAW_ASSET_CHOOSER_FOCUS_SUBJECT === 'parent';
const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End', 'b', 'B', 'z'] as const;
const destinations = { ArrowUp: 0, ArrowDown: 2, Home: 0, End: 3, b: 2, B: 2, z: undefined } as const;
const owners = ['background document', 'another control', 'document body'] as const;
type FocusOwner = typeof owners[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture() {
  const brick = createPixelSprite('Brick', 16, 12), berry = createPixelSprite('Berry', 8, 8), blade = createPixelTileset('Blade', brick.id, 8, 6, 2, 2), world = createPixelTilemap('World');
  const assets = Object.freeze([brick, berry, blade, world]), props = { assets, activeAssetId: brick.id, onSelect: vi.fn() }, before = structuredClone(props.assets);
  const body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const nodes = new Map<string, any>(); let buttons: any[] = [];
  const list = { contains: (value: unknown) => buttons.includes(value), querySelectorAll: () => buttons, querySelector: () => buttons.find(node => node.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const tree = PixelAssetChooser(props); tree.props.ref.current = list;
    buttons = elements(tree).filter(element => element.type === 'button').map(element => {
      const id = element.props['data-asset-id']; let node = nodes.get(id);
      if (!node) { node = { isConnected: true, ownerDocument: dom, props: element.props, focus: vi.fn(), scrollIntoView: vi.fn() }; node.focus.mockImplementation(() => { dom.activeElement = node; node.props.onFocus({ currentTarget: node }); }); nodes.set(id, node); }
      node.props = element.props; return node;
    });
    hooks.effects.splice(0).forEach(effect => effect()); return buttons;
  };
  const event = (index: number, key: string, timeStamp = 1000) => { const value: any = { key, timeStamp, currentTarget: buttons[index], target: buttons[index], defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: key === 'B', preventDefault: vi.fn(), stopPropagation: vi.fn() }; value.preventDefault.mockImplementation(() => { value.defaultPrevented = true; }); return value; };
  const dispatch = (index: number, key: string, timeStamp = 1000) => { const value = event(index, key, timeStamp); buttons[index].props.onKeyDown(value); render(); return value; };
  const clear = () => buttons.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); });
  render(); dom.activeElement = buttons[1]; buttons[1].props.onFocus({ currentTarget: buttons[1] }); render(); clear();
  const loseFocus = (owner: FocusOwner) => { if (owner === 'background document') dom.hasFocus.mockReturnValue(false); else dom.activeElement = owner === 'another control' ? other : body; };
  const positions = () => buttons.map(node => node.props.tabIndex);
  return { props, before, buttons, dom, dispatch, clear, loseFocus, positions };
}

describe('project asset keyboard focus ownership', () => {
  for (const key of keys) {
    it.each(owners)(`refuses ${key} after %s takes focus ownership`, owner => {
      const f = fixture(), next = destinations[key]; f.loseFocus(owner); const active = f.dom.activeElement, event = f.dispatch(1, key), moves = parentSubject && next !== undefined;
      expect(event.preventDefault.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(event.stopPropagation.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(event.defaultPrevented).toBe(parentSubject);
      expect(f.dom.activeElement).toBe(moves ? f.buttons[next!] : active); expect(f.positions()).toEqual([0, 1, 2, 3].map(index => index === (moves ? next : 1) ? 0 : -1));
      f.buttons.forEach((node, index) => { expect(node.focus.mock.calls).toEqual(moves && index === next ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(moves && index === next ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
      expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.assets).toEqual(f.before); expect(f.props.activeAssetId).toBe(f.before[0].id);
    });
    it(`keeps foreground focused ${key} browsing exact without activation`, () => {
      const f = fixture(), next = destinations[key], event = f.dispatch(1, key);
      expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.buttons[next ?? 1]);
      expect(f.positions()).toEqual([0, 1, 2, 3].map(index => index === (next ?? 1) ? 0 : -1));
      f.buttons.forEach((node, index) => { expect(node.focus.mock.calls).toEqual(index === next ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(index === next ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
      expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.assets).toEqual(f.before); expect(f.props.activeAssetId).toBe(f.before[0].id);
    });
  }
  for (const discardedKey of ['z', 'ArrowUp'] as const) {
    it.each(owners)(`retains the prior name prefix after non-owning ${discardedKey} from %s`, owner => {
      const f = fixture(); f.dom.activeElement = f.buttons[0]; f.dispatch(0, 'b', 1000); f.clear(); f.loseFocus(owner);
      const rejected = f.dispatch(1, discardedKey, 1100);
      expect(rejected.preventDefault.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(rejected.stopPropagation.mock.calls).toHaveLength(parentSubject ? 1 : 0);
      f.dom.hasFocus.mockReturnValue(true); f.buttons[1].focus(); f.clear(); const current = f.dispatch(1, 'r', 1200);
      expect(current.preventDefault).toHaveBeenCalledOnce(); expect(current.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.buttons[parentSubject ? 1 : 0]);
      f.buttons.forEach((node, index) => { expect(node.focus.mock.calls).toEqual(!parentSubject && index === 0 ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(!parentSubject && index === 0 ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
      expect(f.positions()).toEqual([0, 1, 2, 3].map(index => index === (parentSubject ? 1 : 0) ? 0 : -1));
      expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.assets).toEqual(f.before); expect(f.props.activeAssetId).toBe(f.before[0].id);
    });
  }
  it.each(['r', 'B'] as const)('keeps current %s prefix continuation and repeated-letter browsing exact', continuation => {
    const f = fixture(); f.dom.activeElement = f.buttons[0]; f.dispatch(0, 'b', 1000); f.clear(); const event = f.dispatch(1, continuation, 1100), next = continuation === 'r' ? 0 : 2;
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.buttons[next]);
    expect(f.positions()).toEqual([0, 1, 2, 3].map(index => index === next ? 0 : -1));
    expect(f.buttons[next].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.buttons[next].scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.assets).toEqual(f.before); expect(f.props.activeAssetId).toBe(f.before[0].id);
  });
});
