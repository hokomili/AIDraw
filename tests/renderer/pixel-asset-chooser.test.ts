import { readFileSync } from 'node:fs';
import { createPixelSprite, createPixelTilemap, createPixelTileset } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PixelAssetChooser } from '../../src/renderer/components/PixelAssetChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useState: (value: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = value; return [hooks.values[index], (next: unknown) => { hooks.values[index] = next; }]; },
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture() {
  const sprite = createPixelSprite('Brick', 16, 12); const second = createPixelSprite('Berry', 8, 8);
  const tileset = createPixelTileset('Blade', sprite.id, 8, 6, 2, 2); const map = createPixelTilemap('World');
  const props = { assets: [sprite, second, tileset, map], activeAssetId: sprite.id, onSelect: vi.fn() };
  const body = {}; const dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const nodes = new Map<string, any>(); let buttons: any[] = [];
  const list = { contains: (target: unknown) => buttons.includes(target), querySelectorAll: () => buttons, querySelector: () => buttons.find((button) => button.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const tree = PixelAssetChooser(props); tree.props.ref.current = list;
    buttons = descendants(tree).filter((element) => element.type === 'button').map((element) => {
      const id = element.props['data-asset-id']; let node = nodes.get(id);
      if (!node) {
        node = { isConnected: true, ownerDocument: dom, props: element.props, scrollIntoView: vi.fn() };
        node.focus = vi.fn(() => { dom.activeElement = node; node.props.onFocus({ currentTarget: node }); }); nodes.set(id, node);
      }
      const click = element.props.onClick;
    node.props = { ...element.props, onClick: (event: Record<string, any> = {}) => click({ ...event, currentTarget: event.currentTarget ?? node }) }; return node;
    });
    return { root: tree.props, buttons, elements: descendants(tree) };
  };
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const key = (index: number, key: string, overrides: Record<string, unknown> = {}) => {
    dom.activeElement = buttons[index];
    const event = { key, timeStamp: 1000, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    buttons[index].props.onKeyDown({ ...event, currentTarget: buttons[index] }); return event;
  };
  render(); flush(); return { props, dom, body, nodes, list, render, flush, key };
}
describe('project asset keyboard chooser', () => {
  it('exposes one initial Tab stop, exact pressed state, authored order and source metadata', () => {
    const f = fixture(); const result = f.render();
    expect(result.root.role).toBe('group'); expect(result.root['aria-label']).toBe('Project assets');
    expect(result.buttons.map((node) => node.props['data-asset-id'])).toEqual(f.props.assets.map((asset) => asset.id));
    expect(result.buttons.map((node) => node.props.tabIndex)).toEqual([0, -1, -1, -1]);
    expect(result.buttons.map((node) => node.props['aria-pressed'])).toEqual([true, false, false, false]);
    expect(result.elements.filter((element) => element.type === 'small').map((element) => element.props.children)).toEqual(['16 × 12 · 1 frames', '8 × 8 · 1 frames', '2 × 2 tiles', 'orthogonal · 64 × 64']);
    expect(result.elements.filter((element) => element.props.className === 'asset-selected-mark')).toHaveLength(1);
    expect(result.buttons.every((node) => node.focus.mock.calls.length === 0)).toBe(true);
  });
  it('moves and reveals focus by arrows/Home/End without activating an asset', () => {
    const f = fixture();
    for (const [from, key, to] of [[0, 'ArrowUp', 3], [3, 'ArrowDown', 0], [0, 'End', 3], [3, 'Home', 0], [0, 'ArrowDown', 1]] as const) {
      const event = f.key(from, key); const buttons = f.render().buttons;
      expect(buttons[to].focus).toHaveBeenLastCalledWith({ preventScroll: true }); expect(buttons[to].scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest', inline: 'nearest' });
      expect(buttons.map((node) => node.props.tabIndex)).toEqual(buttons.map((_, index) => index === to ? 0 : -1));
      expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    }
    expect(f.props.onSelect).not.toHaveBeenCalled();
    f.render().buttons[1].props.onClick(); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(f.props.assets[1].id);
  });
  it('finds explicit names with prefix and repeated-letter navigation while retaining selection', () => {
    const f = fixture();
    f.key(0, 'b'); expect(f.render().buttons[1].props.tabIndex).toBe(0);
    f.key(1, 'B', { shiftKey: true }); expect(f.render().buttons[2].props.tabIndex).toBe(0);
    f.key(2, 'r'); expect(f.render().buttons[0].props.tabIndex).toBe(0);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.render().buttons[0].props['aria-pressed']).toBe(true);
    const missed = f.key(0, 'z'); expect(missed.stopPropagation).toHaveBeenCalledOnce(); expect(f.render().buttons[0].props.tabIndex).toBe(0);
  });
  it('clears name search when focus leaves the list', () => {
    const f = fixture(); f.key(0, 'b'); f.key(1, 'r');
    const result = f.render(); result.root.onBlur({ currentTarget: f.list, relatedTarget: {}, target: result.buttons[0] });
    f.key(0, 'b'); expect(f.render().buttons[1].props.tabIndex).toBe(0);
  });
  it('leaves handled/composing/command keys and native activation untouched', () => {
    const f = fixture();
    for (const overrides of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) for (const key of ['ArrowDown', 'b']) {
      const event = f.key(0, key, overrides); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    }
    for (const key of ['Enter', ' ', 'Tab', 'Escape', 'ArrowLeft']) expect(f.key(0, key).preventDefault).not.toHaveBeenCalled();
    expect(f.key(0, 'ArrowDown', { shiftKey: true }).preventDefault).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('recovers a deleted focused asset to the active survivor without selecting it', () => {
    const f = fixture(); f.key(0, 'End'); const removed = f.render().buttons[3]; removed.isConnected = false; f.dom.activeElement = f.body; f.props.assets = f.props.assets.slice(0, 3);
    const result = f.render(); f.flush(); expect(result.buttons[0].focus).toHaveBeenCalledOnce(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('preserves deliberate blur when an asset disappears', () => {
    const f = fixture(); f.key(0, 'End'); const result = f.render(); result.root.onBlur({ currentTarget: f.list, target: result.buttons[3], relatedTarget: {} });
    result.buttons[3].isConnected = false; f.dom.activeElement = f.body; f.props.assets = f.props.assets.slice(0, 3); f.render(); f.flush(); expect(f.nodes.get(f.props.assets[0].id).focus).not.toHaveBeenCalled();
  });
  it('does not reclaim another control focus when the old focused asset disappears', () => {
    const f = fixture(); f.key(0, 'End'); f.render().buttons[3].isConnected = false;
    f.dom.activeElement = {}; f.props.assets = f.props.assets.slice(0, 3); f.render(); f.flush(); expect(f.nodes.get(f.props.assets[0].id).focus).not.toHaveBeenCalled();
  });
  it('retires recovery before another control later releases focus', () => {
    const f = fixture(); f.key(0, 'End'); f.render().buttons[3].isConnected = false;
    f.dom.activeElement = {}; f.props.assets = f.props.assets.slice(0, 3); f.render(); f.flush();
    f.dom.activeElement = f.body; f.props.assets = [...f.props.assets]; f.render(); f.flush(); expect(f.nodes.get(f.props.assets[0].id).focus).not.toHaveBeenCalled();
  });
  it('keeps canonical activation in the parent document-bound transaction', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const panel = source.slice(source.indexOf('function AssetsPanel'), source.indexOf('function Inspector', source.indexOf('function AssetsPanel')));
    expect(panel.includes('<PixelAssetChooser key={document.id} assets={assets} activeAssetId={document.activeAssetId}')).toBe(true);
    expect(panel.includes('void apply("Select project asset", [{ kind: "pixel.active-asset.set", assetId }])')).toBe(true);
    expect(panel.includes('expectedDocumentRevision = document.revision')).toBe(true);
  });
});

describe('project asset recovery foreground owner', () => {
  it.each([{ foreground: false }, { foreground: true }])('consumes removed-asset recovery with foreground=$foreground', ({ foreground }) => {
    const f = fixture(); f.key(0, 'End'); const removed = f.render().buttons[3];
    removed.isConnected = false; f.dom.activeElement = f.body; f.props.assets = f.props.assets.slice(0, 3); f.dom.hasFocus.mockReturnValue(foreground);
    const expected = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId });
    const result = f.render(), target = result.buttons[0]; f.flush();
    if (foreground) {
      expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
      expect(f.dom.activeElement).toBe(target);
    } else {
      expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.body);
    }
    f.dom.hasFocus.mockReturnValue(true); f.props.assets = [...f.props.assets]; f.render(); f.flush();
    expect(target.focus).toHaveBeenCalledTimes(foreground ? 1 : 0); expect(target.scrollIntoView).toHaveBeenCalledTimes(foreground ? 1 : 0);
    expect(f.dom.activeElement).toBe(foreground ? target : f.body); expect(f.props.onSelect).not.toHaveBeenCalled();
    expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(expected);
  });
});

describe('project asset remembered blur source', () => {
  it.each(['late', 'own', 'none'] as const)('retains only the current focus owner with %s blur', blur => {
    const f = fixture(); f.key(0, 'End'); const view = f.render(), previous = view.buttons[3], current = view.buttons[1]; current.focus();
    if (blur !== 'none') view.root.onBlur({ currentTarget: f.list, target: blur === 'own' ? current : previous, relatedTarget: blur === 'own' ? {} : current });
    expect(previous.isConnected).toBe(true); current.isConnected = false; f.dom.activeElement = f.body;
    f.props.assets = f.props.assets.filter(asset => asset.id !== current.props['data-asset-id']);
    const expected = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }); const target = f.render().buttons[0]; f.flush();
    if (blur === 'own') { expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled(); }
    else {
      expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    }
    expect(f.dom.activeElement).toBe(blur === 'own' ? f.body : target); expect(f.props.onSelect).not.toHaveBeenCalled();
    expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(expected);
  });
});

type AssetOwnerContext = 'projection' | 'selection' | 'callback';
type AssetEventRoute = 'focus' | 'key' | 'click';
const assetRoutes: AssetEventRoute[] = ['focus', 'key', 'click'];
function refreshAssetOwner(f: ReturnType<typeof fixture>, context: AssetOwnerContext) {
  if (context === 'projection') f.props.assets = f.props.assets.map(asset => ({ ...asset, name: asset.name + ' refreshed' }));
  else if (context === 'selection') f.props.activeAssetId = f.props.assets[1].id;
  else f.props.onSelect = vi.fn();
}
function assetSourceEvent(source: any) {
  return { currentTarget: source, key: 'ArrowDown', timeStamp: 2000, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}
function clearAssetFocusCalls(f: ReturnType<typeof fixture>) { f.nodes.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); }); }

describe('project asset callback source ownership', () => {
  const retirements = ['projection', 'selection', 'callback', 'replaced', 'disconnected', 'released-list'] as const;
  it.each(retirements.flatMap(retirement => assetRoutes.map(route => ({ retirement, route }))))('rejects retained $route after $retirement', ({ retirement, route }) => {
    const f = fixture(); f.key(0, 'ArrowDown'); const originalSelect = f.props.onSelect, source = f.render().buttons[3], saved = source.props;
    if (retirement === 'projection' || retirement === 'selection' || retirement === 'callback') refreshAssetOwner(f, retirement);
    else if (retirement === 'replaced') f.nodes.delete(source.props['data-asset-id']);
    const view = f.render(); f.flush(); const positions = view.buttons.map(node => node.props.tabIndex);
    if (retirement === 'disconnected') source.isConnected = false;
    if (retirement === 'released-list') view.root.ref.current = null;
    clearAssetFocusCalls(f); const expected = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId });
    if (route !== 'click') f.dom.activeElement = source.isConnected ? source : f.body;
    const active = f.dom.activeElement, event = assetSourceEvent(source);
    if (route === 'focus') saved.onFocus(event); else if (route === 'key') saved.onKeyDown(event); else saved.onClick(event);
    const returned = f.render(); f.flush(); expect(returned.buttons.map(node => node.props.tabIndex)).toEqual(positions);
    expect(f.dom.activeElement).toBe(active); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    f.nodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
    for (const callback of new Set([originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
    expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(expected);
  });

  it('rejects a connected registered focus callback when its button does not own document focus', () => {
    const f = fixture(); f.key(0, 'ArrowDown'); const view = f.render(), source = view.buttons[3], positions = view.buttons.map(node => node.props.tabIndex);
    f.flush(); clearAssetFocusCalls(f); f.dom.activeElement = f.body; const expected = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }); source.props.onFocus(assetSourceEvent(source));
    expect(f.render().buttons.map(node => node.props.tabIndex)).toEqual(positions); f.flush(); expect(f.dom.activeElement).toBe(f.body); expect(f.props.onSelect).not.toHaveBeenCalled();
    f.nodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
    expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(expected);
  });

  it.each((['projection', 'selection', 'callback'] as const).flatMap(context => assetRoutes.map(route => ({ context, route }))))('keeps current $route available after $context refresh', ({ context, route }) => {
    const f = fixture(); f.key(0, 'ArrowDown'); const originalSelect = f.props.onSelect; refreshAssetOwner(f, context); const view = f.render(), source = view.buttons[3]; f.flush(); clearAssetFocusCalls(f);
    const expected = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }); f.dom.activeElement = source; const event = assetSourceEvent(source);
    if (route === 'focus') {
      source.props.onFocus(event); expect(f.render().buttons[3].props.tabIndex).toBe(0); expect(f.dom.activeElement).toBe(source);
    } else if (route === 'key') {
      source.props.onKeyDown(event); const target = f.render().buttons[0]; expect(target.props.tabIndex).toBe(0); expect(f.dom.activeElement).toBe(target);
      expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
      expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    } else {
      source.props.onClick(event); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(source.props['data-asset-id']);
      if (originalSelect !== f.props.onSelect) expect(originalSelect).not.toHaveBeenCalled();
    }
    if (route !== 'click') for (const callback of new Set([originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
    expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(expected);
  });
});
