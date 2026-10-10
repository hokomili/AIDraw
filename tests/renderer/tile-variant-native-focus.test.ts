import type { ReactElement } from 'react';
import { createPixelDocument, createPixelTileset, type TileDefinition } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileVariantPreview, TileVariantSwatch } from '../../src/renderer/components/TileVariantPreview';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useId: () => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = `variant-focus-${index}`); },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
const parentSubject = process.env.AIDRAW_VARIANT_NATIVE_FOCUS_SUBJECT === 'parent';
const ids = [2, 10, 47, 1022, 4095];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture() {
  const document = createPixelDocument('sprite', 'Variant focus owner'), tileset = createPixelTileset('Variant focus atlas', document.activeAssetId, 16, 16, 5, 1);
  const candidates: TileDefinition[] = ids.map((id, index) => ({ id, sourceX: index * 16, sourceY: 0, probability: [0, 0.25, 1, 2.5, 4][index], animation: [], collisions: [], properties: { 'aidraw:variantGroup': 'ground' } }));
  tileset.tiles = Object.fromEntries(candidates.map(tile => [tile.id, tile]));
  const onSelect = vi.fn<(id: number) => void>(), props = { document, tileset, selectedTileId: 10, group: 'ground', candidates, onSelect };
  const body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }, sources = new Map<number, any>();
  const render = () => {
    hooks.cursor = 0;
    const child = elements(TileVariantPreview(props)).find(element => typeof element.type === 'function' && element.type.name === 'VariantCandidateStrip')!;
    const tree = (child.type as (props: any) => ReactElement<any>)(child.props);
    return elements(tree).filter(element => element.type === TileVariantSwatch).map(element => {
      const button = TileVariantSwatch(element.props), id = element.props.tile.id;
      let node = sources.get(id);
      if (!node) { node = { id, isConnected: true, ownerDocument: dom, props: button.props, focus: vi.fn(), scrollIntoView: vi.fn() }; node.focus.mockImplementation(() => { dom.activeElement = node; }); sources.set(id, node); }
      node.props = button.props; button.props.ref(node); return node;
    });
  };
  const buttons = render();
  const event = (source = buttons[3]) => ({ currentTarget: source, target: source, relatedTarget: null });
  return { props, onSelect, buttons, sources, dom, other, render, event };
}

const sourceId = 1022;
const owners = ['background document', 'another control', 'document body'] as const;
function lose(f: ReturnType<typeof fixture>, owner: typeof owners[number]) {
  if (owner === 'background document') { f.dom.activeElement = f.buttons[3]; f.dom.hasFocus.mockReturnValue(false); }
  else f.dom.activeElement = owner === 'another control' ? f.other : f.dom.body;
}
function entry(f: ReturnType<typeof fixture>, id: number) {
  const source = f.buttons.find(button => button.id === id)!; f.dom.activeElement = source; source.props.onFocus(f.event(source)); f.render();
}

describe('weighted variant native focus ownership', () => {
  for (const baseline of ['selected entry', 'existing browsing entry'] as const) {
    it.each(owners)(`refuses late native focus from ${baseline} after %s takes ownership`, owner => {
      const f = fixture(); if (baseline === 'existing browsing entry') entry(f, 47);
      const before = structuredClone(f.props.document), candidates = structuredClone(f.props.candidates), writes = hooks.writes, action = f.buttons[3].props.onFocus;
      lose(f, owner); const active = f.dom.activeElement; expect(action(f.event())).toBeUndefined();
      expect(hooks.writes).toBe(writes + (parentSubject ? 1 : 0)); expect(f.dom.activeElement).toBe(active);
      const current = f.render(); expect(current.filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([parentSubject ? sourceId : baseline === 'existing browsing entry' ? 47 : 10]); expect(current.map(node => node.props['aria-pressed'])).toEqual([false, true, false, false, false]);
      expect(f.onSelect).not.toHaveBeenCalled(); expect(f.props.selectedTileId).toBe(10); expect(f.props.candidates).toEqual(candidates); expect(f.props.document).toEqual(before); expect(f.buttons.every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    });
    it(`accepts current foreground native focus from ${baseline}`, () => {
      const f = fixture(); if (baseline === 'existing browsing entry') entry(f, 47); const writes = hooks.writes, before = structuredClone(f.props.document), candidates = structuredClone(f.props.candidates); f.dom.activeElement = f.buttons[3];
      expect(f.buttons[3].props.onFocus(f.event())).toBeUndefined(); expect(hooks.writes).toBe(writes + 1); expect(f.render().filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([sourceId]); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.props.selectedTileId).toBe(10); expect(f.props.candidates).toEqual(candidates); expect(f.props.document).toEqual(before); expect(f.buttons.every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    });
  }
  for (const refresh of ['weight refresh', 'candidate reorder', 'callback refresh'] as const) {
    it.each(owners)(`refuses retained same-source focus through ${refresh} after %s takes ownership`, owner => {
      const f = fixture(), action = f.buttons[3].props.onFocus, latest = vi.fn<(id: number) => void>();
      if (refresh === 'weight refresh') f.props.candidates = f.props.candidates.map(tile => ({ ...tile, probability: tile.probability + 1 }));
      if (refresh === 'candidate reorder') f.props.candidates = [f.props.candidates[4], ...f.props.candidates.slice(0, 4)];
      if (refresh === 'callback refresh') f.props.onSelect = latest;
      f.render(); const writes = hooks.writes, before = structuredClone(f.props.document), candidates = structuredClone(f.props.candidates); lose(f, owner); const active = f.dom.activeElement;
      expect(action(f.event())).toBeUndefined(); expect(hooks.writes).toBe(writes + (parentSubject ? 1 : 0)); expect(f.dom.activeElement).toBe(active); expect(f.render().filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([parentSubject ? sourceId : 10]); expect(f.onSelect).not.toHaveBeenCalled(); expect(latest).not.toHaveBeenCalled(); expect(f.props.selectedTileId).toBe(10); expect(f.props.candidates).toEqual(candidates); expect(f.props.document).toEqual(before); expect(f.buttons.every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    });
    it(`keeps current retained same-source native focus through ${refresh}`, () => {
      const f = fixture(), action = f.buttons[3].props.onFocus, latest = vi.fn<(id: number) => void>();
      if (refresh === 'weight refresh') f.props.candidates = f.props.candidates.map(tile => ({ ...tile, probability: tile.probability + 1 }));
      if (refresh === 'candidate reorder') f.props.candidates = [f.props.candidates[4], ...f.props.candidates.slice(0, 4)];
      if (refresh === 'callback refresh') f.props.onSelect = latest;
      f.render(); const writes = hooks.writes, before = structuredClone(f.props.document), candidates = structuredClone(f.props.candidates); f.dom.activeElement = f.buttons[3];
      expect(action(f.event())).toBeUndefined(); expect(hooks.writes).toBe(writes + 1); const current = f.render(); expect(current.filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([sourceId]); expect(current.map(node => node.props['aria-pressed'])).toEqual(current.map(node => node.id === 10)); expect(f.onSelect).not.toHaveBeenCalled(); expect(latest).not.toHaveBeenCalled(); expect(f.props.selectedTileId).toBe(10); expect(f.props.candidates).toEqual(candidates); expect(f.props.document).toEqual(before); expect(f.buttons.every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    });
  }
  it.each(['detached', 'unregistered', 'foreign', 'replaced', 'removed', 'unmounted'] as const)('retains refusal of native focus from a %s source', mode => {
    const f = fixture(), source = f.buttons[3], action = source.props.onFocus; let target = source;
    if (mode === 'detached') source.isConnected = false;
    if (mode === 'unregistered') source.props.ref(null);
    if (mode === 'foreign') target = { ...source };
    if (mode === 'replaced') { const replacement = { ...source }; f.sources.set(sourceId, replacement); f.render(); }
    if (mode === 'removed') { f.props.candidates = f.props.candidates.filter(tile => tile.id !== sourceId); f.render(); }
    if (mode === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
    f.dom.activeElement = target; const writes = hooks.writes; expect(action(f.event(target))).toBeUndefined(); expect(hooks.writes).toBe(writes); expect(f.render().filter(node => node.props.tabIndex === 0).map(node => node.id)).toEqual([10]); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.props.selectedTileId).toBe(10); expect(f.buttons.every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
  });
});
