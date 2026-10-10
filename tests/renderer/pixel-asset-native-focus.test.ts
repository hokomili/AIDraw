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
const parentSubject = process.env.AIDRAW_ASSET_NATIVE_FOCUS_SUBJECT === 'parent';
const owners = ['background document', 'another control', 'document body'] as const;
const baselines = ['active asset entry', 'existing browsing entry'] as const;
const refreshes = ['projection', 'reorder', 'selection', 'callback'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture() {
  const brick = createPixelSprite('Brick', 16, 12), berry = createPixelSprite('Berry', 8, 8), blade = createPixelTileset('Blade', brick.id, 8, 6, 2, 2), world = createPixelTilemap('World');
  const props = { assets: [brick, berry, blade, world], activeAssetId: brick.id, onSelect: vi.fn<(id: string) => void>() };
  const body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const nodes = new Map<string, any>(); let buttons: any[] = [];
  const list = { contains: (value: unknown) => buttons.includes(value), querySelectorAll: () => buttons, querySelector: () => buttons.find(node => node.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const tree = PixelAssetChooser(props); tree.props.ref.current = list;
    buttons = elements(tree).filter(element => element.type === 'button').map(element => {
      const id = element.props['data-asset-id']; let node = nodes.get(id);
      if (!node) { node = { id, isConnected: true, ownerDocument: dom, props: element.props, focus: vi.fn(), scrollIntoView: vi.fn() }; node.focus.mockImplementation(() => { dom.activeElement = node; node.props.onFocus({ currentTarget: node }); }); nodes.set(id, node); }
      node.props = element.props; return node;
    });
    hooks.effects.splice(0).forEach(effect => effect()); return buttons;
  };
  render();
  const event = (source = nodes.get(world.id)) => ({ currentTarget: source, target: source, relatedTarget: null });
  return { props, dom, nodes, body, other, render, event, brick, berry, world };
}
function seed(f: ReturnType<typeof fixture>, baseline: typeof baselines[number]) { if (baseline === 'existing browsing entry') { const source = f.nodes.get(f.berry.id); f.dom.activeElement = source; source.props.onFocus(f.event(source)); f.render(); } }
function lose(f: ReturnType<typeof fixture>, owner: typeof owners[number]) { if (owner === 'background document') { f.dom.activeElement = f.nodes.get(f.world.id); f.dom.hasFocus.mockReturnValue(false); } else f.dom.activeElement = owner === 'another control' ? f.other : f.body; }
function refresh(f: ReturnType<typeof fixture>, mode: typeof refreshes[number]) { if (mode === 'projection') f.props.assets = f.props.assets.map(asset => ({ ...asset, name: asset.name + ' refreshed' })); if (mode === 'reorder') f.props.assets = [f.props.assets[3], ...f.props.assets.slice(0, 3)]; if (mode === 'selection') f.props.activeAssetId = f.berry.id; if (mode === 'callback') f.props.onSelect = vi.fn<(id: string) => void>(); f.render(); }

describe('project asset native focus ownership', () => {
  for (const baseline of baselines) {
    it.each(owners)('refuses late focus from ' + baseline + ' after %s takes ownership', owner => {
      const f = fixture(); seed(f, baseline); const before = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }), writes = hooks.writes, source = f.nodes.get(f.world.id); lose(f, owner); const active = f.dom.activeElement, changed = parentSubject && owner === 'background document';
      expect(source.props.onFocus(f.event())).toBeUndefined(); expect(hooks.writes).toBe(writes + (changed ? 1 : 0)); expect(f.dom.activeElement).toBe(active);
      const current = f.render(); expect(current.filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([changed ? f.world.id : baseline === 'existing browsing entry' ? f.berry.id : f.brick.id]); expect(current.map(node => node.props['aria-pressed'])).toEqual(current.map(node => node.id === f.brick.id));
      expect(f.props.onSelect).not.toHaveBeenCalled(); expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(before); expect([...f.nodes.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    });
    it('keeps current foreground focus from ' + baseline, () => {
      const f = fixture(); seed(f, baseline); const before = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }), writes = hooks.writes, source = f.nodes.get(f.world.id); f.dom.activeElement = source;
      expect(source.props.onFocus(f.event())).toBeUndefined(); expect(hooks.writes).toBe(writes + 1); const current = f.render(); expect(current.filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([f.world.id]); expect(current.map(node => node.props['aria-pressed'])).toEqual(current.map(node => node.id === f.brick.id)); expect(f.props.onSelect).not.toHaveBeenCalled(); expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(before); expect([...f.nodes.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    });
  }
  for (const mode of refreshes) {
    it.each(owners)('refuses late current focus after ' + mode + ' refresh with %s ownership', owner => {
      const f = fixture(); seed(f, 'existing browsing entry'); const original = f.props.onSelect; refresh(f, mode); const before = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }), writes = hooks.writes, source = f.nodes.get(f.world.id); lose(f, owner); const active = f.dom.activeElement, changed = parentSubject && owner === 'background document';
      expect(source.props.onFocus(f.event())).toBeUndefined(); expect(hooks.writes).toBe(writes + (changed ? 1 : 0)); expect(f.dom.activeElement).toBe(active); const current = f.render(); expect(current.filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([changed ? f.world.id : f.berry.id]); expect(current.map(node => node.props['aria-pressed'])).toEqual(current.map(node => node.id === f.props.activeAssetId)); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(original).not.toHaveBeenCalled(); expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(before); expect([...f.nodes.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    });
    it('keeps current foreground focus after ' + mode + ' refresh', () => {
      const f = fixture(); seed(f, 'existing browsing entry'); const original = f.props.onSelect; refresh(f, mode); const before = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }), writes = hooks.writes, source = f.nodes.get(f.world.id); f.dom.activeElement = source;
      expect(source.props.onFocus(f.event())).toBeUndefined(); expect(hooks.writes).toBe(writes + 1); const current = f.render(); expect(current.filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([f.world.id]); expect(current.map(node => node.props['aria-pressed'])).toEqual(current.map(node => node.id === f.props.activeAssetId)); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(original).not.toHaveBeenCalled(); expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(before); expect([...f.nodes.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    });
  }
  it.each(baselines)('does not remember late background focus for later recovery from %s', baseline => {
    const f = fixture(); seed(f, baseline); const writes = hooks.writes, source = f.nodes.get(f.world.id); lose(f, 'background document'); expect(source.props.onFocus(f.event())).toBeUndefined(); f.render();
    source.isConnected = false; f.props.assets = f.props.assets.filter(asset => asset.id !== f.world.id); const before = structuredClone({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }); f.dom.hasFocus.mockReturnValue(true); f.dom.activeElement = f.body; const current = f.render(), target = f.nodes.get(f.brick.id);
    expect(hooks.writes).toBe(writes + (parentSubject ? 2 : 0)); expect(f.dom.activeElement).toBe(parentSubject ? target : f.body); expect(current.filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([parentSubject ? f.brick.id : baseline === 'existing browsing entry' ? f.berry.id : f.brick.id]); expect(target.focus.mock.calls).toEqual(parentSubject ? [[{ preventScroll: true }]] : []); expect(target.scrollIntoView.mock.calls).toEqual(parentSubject ? [[{ block: 'nearest', inline: 'nearest' }]] : []); expect([...f.nodes.values()].filter(node => node !== target).every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true); expect(current.map(node => node.props['aria-pressed'])).toEqual(current.map(node => node.id === f.brick.id)); expect(f.props.onSelect).not.toHaveBeenCalled(); expect({ assets: f.props.assets, activeAssetId: f.props.activeAssetId }).toEqual(before);
  });
});
