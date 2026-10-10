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
const parentSubject = process.env.AIDRAW_VARIANT_FOCUS_SUBJECT === 'parent';
const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'] as const;
const destinations = { ArrowLeft: 2, ArrowRight: 4, ArrowUp: 1, ArrowDown: 4, Home: 0, End: 4 } as const;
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
  let buttons = render(); dom.activeElement = buttons[3]; buttons[3].props.onFocus({ currentTarget: buttons[3] }); buttons = render();
  const event = (key: typeof keys[number]) => { const value: any = { key, currentTarget: buttons[3], target: buttons[3], defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }; value.preventDefault.mockImplementation(() => { value.defaultPrevented = true; }); return value; };
  return { props, onSelect, buttons, dom, other, render, event };
}

describe('weighted variant keyboard focus ownership', () => {
  for (const key of keys) {
    it.each(['background document', 'another control', 'document body'] as const)(`refuses ${key} after %s takes focus ownership`, owner => {
      const f = fixture(), next = destinations[key], before = structuredClone(f.props.document), candidates = structuredClone(f.props.candidates), writes = hooks.writes;
      if (owner === 'background document') f.dom.hasFocus.mockReturnValue(false); else f.dom.activeElement = owner === 'another control' ? f.other : f.dom.body;
      const active = f.dom.activeElement, event = f.event(key); expect(f.buttons[3].props.onKeyDown(event)).toBeUndefined();
      expect(hooks.writes).toBe(writes + (parentSubject ? 1 : 0)); expect(event.preventDefault.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(event.stopPropagation.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(event.defaultPrevented).toBe(parentSubject); expect(f.dom.activeElement).toBe(parentSubject ? f.buttons[next] : active);
      f.buttons.forEach((node, index) => { expect(node.focus.mock.calls).toEqual(parentSubject && index === next ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(parentSubject && index === next ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
      const current = f.render(); expect(current.map(node => node.props.tabIndex)).toEqual(ids.map((_, index) => index === (parentSubject ? next : 3) ? 0 : -1)); expect(current.map(node => node.props['aria-pressed'])).toEqual([false, true, false, false, false]);
      expect(f.onSelect).not.toHaveBeenCalled(); expect(f.props.selectedTileId).toBe(10); expect(f.props.candidates).toEqual(candidates); expect(f.props.document).toEqual(before);
    });
    it(`keeps foreground focused ${key} browsing and sparse tile IDs exact`, () => {
      const f = fixture(), next = destinations[key], before = structuredClone(f.props.document), candidates = structuredClone(f.props.candidates), writes = hooks.writes, event = f.event(key);
      expect(f.buttons[3].props.onKeyDown(event)).toBeUndefined(); expect(hooks.writes).toBe(writes + 1); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.buttons[next]);
      f.buttons.forEach((node, index) => { expect(node.focus.mock.calls).toEqual(index === next ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(index === next ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
      const current = f.render(); expect(current.map(node => node.props.tabIndex)).toEqual(ids.map((_, index) => index === next ? 0 : -1)); expect(current[next].id).toBe(ids[next]); expect(current.map(node => node.props['aria-pressed'])).toEqual([false, true, false, false, false]);
      expect(f.onSelect).not.toHaveBeenCalled(); expect(f.props.selectedTileId).toBe(10); expect(f.props.candidates).toEqual(candidates); expect(f.props.document).toEqual(before);
    });
  }
});
