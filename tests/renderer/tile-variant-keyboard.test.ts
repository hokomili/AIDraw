import type { ReactElement } from 'react';
import { createPixelDocument, createPixelTileset, type TileDefinition } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileVariantPreview, TileVariantSwatch } from '../../src/renderer/components/TileVariantPreview';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useId: () => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = `variant-${index}`); },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const ids = [2, 10, 47, 1022, 4095];
const tile = (id: number): TileDefinition => ({ id, sourceX: id * 16, sourceY: 0, probability: 0.125 + id, animation: [], collisions: [], properties: { 'aidraw:variantGroup': 'ground' } });
function fixture(selectedTileId = 10, count = 5) {
  const candidates = Array.from({ length: count }, (_, index) => tile(ids[index] ?? 5000 + index));
  const document = createPixelDocument('sprite', 'Variant keyboard');
  const tileset = createPixelTileset('Variant atlas', document.activeAssetId, 16, 16, count, 1);
  tileset.tiles = Object.fromEntries(candidates.map(candidate => [candidate.id, candidate]));
  const onSelect = vi.fn<(id: number) => void>();
  const props: Parameters<typeof TileVariantPreview>[0] = { document, tileset, selectedTileId, group: 'ground', candidates, onSelect };
  const dom = { activeElement: undefined as unknown, hasFocus: () => true };
  const sources = new Map<number, any>();
  const render = () => {
    hooks.cursor = 0;
    const preview = TileVariantPreview(props), all = elements(preview);
    const child = all.find(element => typeof element.type === 'function' && element.type.name === 'VariantCandidateStrip');
    const tree = child ? (child.type as (props: any) => ReactElement<any>)(child.props) : all.find(element => element.props.className === 'tile-variant-strip');
    const strip = elements(tree).find(element => element.props.className === 'tile-variant-strip');
    const swatches = elements(strip).filter(element => element.type === TileVariantSwatch);
    const buttons = swatches.map(swatch => {
      const button = TileVariantSwatch(swatch.props), id = swatch.props.tile.id;
      let source = sources.get(id);
      if (!source) { source = { id, isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; sources.set(id, source); }
      button.props.ref?.(source);
      return { id, source, props: button.props };
    });
    return { strip, buttons, all: elements(tree) };
  };
  const event = (source: any, key = '', overrides: Record<string, unknown> = {}) => ({ currentTarget: source, target: source, relatedTarget: null, key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides });
  const key = (button: ReturnType<typeof render>['buttons'][number], value: string, overrides: Record<string, unknown> = {}) => { dom.activeElement = button.source; const delivery = event(button.source, value, overrides); button.props.onKeyDown?.(delivery); return delivery; };
  const click = (button: ReturnType<typeof render>['buttons'][number], source = button.source) => button.props.onClick?.(event(source));
  const focus = (button: ReturnType<typeof render>['buttons'][number]) => { dom.activeElement = button.source; return button.props.onFocus?.(event(button.source)); };
  const blur = (button: ReturnType<typeof render>['buttons'][number], relatedTarget: any = null) => button.props.onBlur?.(event(button.source, '', { relatedTarget }));
  const unmount = () => hooks.cleanups.forEach(cleanup => cleanup());
  const replace = (id: number) => { const source = { id, isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; sources.set(id, source); return source; };
  return { props, onSelect, render, key, click, focus, blur, unmount, replace, event };
}

describe('weighted variant keyboard browsing', () => {
  it.each([2, 10, 4095, 99999])('exposes one selected-or-first Tab stop for exact selected ID %i', selected => {
    const f = fixture(selected), view = f.render();
    expect(view.buttons.map(button => button.props.tabIndex)).toEqual(ids.map(id => id === (ids.includes(selected) ? selected : 2) ? 0 : -1));
    expect(view.buttons.map(button => button.props['aria-pressed'])).toEqual(ids.map(id => id === selected));
    expect(f.onSelect).not.toHaveBeenCalled();
  });
  const navigation = {
    ArrowLeft: [0, 0, 1, 2, 3], ArrowRight: [1, 2, 3, 4, 4],
    ArrowUp: [0, 1, 0, 1, 2], ArrowDown: [2, 3, 4, 4, 4],
    Home: [0, 0, 0, 0, 0], End: [4, 4, 4, 4, 4],
  };
  for (const [key, destinations] of Object.entries(navigation)) {
    it.each(ids.map((id, index) => ({ id, index, destination: destinations[index] })))(`${key} browses the displayed two-column grid from $id to row $destination without selection`, ({ index, destination }) => {
      const f = fixture(), before = structuredClone(f.props.document), view = f.render(), delivery = f.key(view.buttons[index], key);
      expect(delivery.preventDefault).toHaveBeenCalledOnce(); expect(delivery.stopPropagation).toHaveBeenCalledOnce();
      expect(view.buttons.map(button => button.source.focus.mock.calls.length)).toEqual(ids.map((_, i) => i === destination && destination !== index ? 1 : 0));
      if (destination !== index) { expect(view.buttons[destination].source.focus).toHaveBeenCalledWith({ preventScroll: true }); expect(view.buttons[destination].source.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' }); expect(f.render().buttons.map(button => button.props.tabIndex)).toEqual(ids.map((_, i) => i === destination ? 0 : -1)); }
      expect(f.onSelect).not.toHaveBeenCalled(); expect(f.props.document).toEqual(before);
    });
  }
  it('roves on current native focus while leaving authored selection intact', () => { const f = fixture(), view = f.render(); f.focus(view.buttons[3]); expect(f.render().buttons.map(button => button.props.tabIndex)).toEqual([-1, -1, -1, 0, -1]); expect(f.render().buttons.map(button => button.props['aria-pressed'])).toEqual([false, true, false, false, false]); expect(f.onSelect).not.toHaveBeenCalled(); });
  it.each(ids)('retains one explicit native selection of exact ID %i', id => { const f = fixture(), before = structuredClone(f.props.candidates), button = f.render().buttons.find(button => button.id === id)!; f.click(button); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(id); expect(f.props.candidates).toEqual(before); });
  it.each(['Enter', ' '])('leaves %j for native button activation before one explicit click', key => { const f = fixture(), button = f.render().buttons[2], delivery = f.key(button, key); expect(delivery.preventDefault).not.toHaveBeenCalled(); expect(delivery.stopPropagation).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled(); f.click(button); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(47); });
  it.each([{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { defaultPrevented: true }, { nativeEvent: { isComposing: true } }])('leaves modified, handled or composing browsing alone (%j)', overrides => { const f = fixture(), view = f.render(), delivery = f.key(view.buttons[1], 'ArrowDown', overrides); expect(delivery.preventDefault).not.toHaveBeenCalled(); expect(delivery.stopPropagation).not.toHaveBeenCalled(); expect(view.buttons.every(button => button.source.focus.mock.calls.length === 0)).toBe(true); expect(f.onSelect).not.toHaveBeenCalled(); });
  it.each(['Tab', 'Escape', 'a'])('leaves native %j behavior alone', key => { const f = fixture(), delivery = f.key(f.render().buttons[1], key); expect(delivery.preventDefault).not.toHaveBeenCalled(); expect(delivery.stopPropagation).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled(); });
  it.each(['inside', 'outside'] as const)('retains browsing inside and restores selected entry after focus moves %s', where => { const f = fixture(), view = f.render(); f.focus(view.buttons[3]); const current = f.render(); f.blur(current.buttons[3], where === 'inside' ? current.buttons[4].source : { isConnected: true }); expect(f.render().buttons.map(button => button.props.tabIndex)).toEqual(where === 'inside' ? [-1, -1, -1, 0, -1] : [-1, 0, -1, -1, -1]); expect(f.onSelect).not.toHaveBeenCalled(); });
  const retirements = ['detached', 'unregistered', 'foreign', 'replaced', 'removed', 'unmounted'] as const;
  for (const delivery of ['click', 'key'] as const) {
    it.each(retirements)(`refuses ${delivery} from a %s candidate source`, mode => {
      const f = fixture(), view = f.render(), old = view.buttons[1]; let source = old.source;
      if (mode === 'detached') source.isConnected = false;
      if (mode === 'unregistered') old.props.ref?.(null);
      if (mode === 'foreign') source = { ...source };
      if (mode === 'replaced') { f.replace(old.id); f.render(); }
      if (mode === 'removed') { f.props.candidates = f.props.candidates.filter(tile => tile.id !== old.id); f.render(); }
      if (mode === 'unmounted') f.unmount();
      const writes = hooks.writes, event = f.event(source, 'ArrowDown');
      if (delivery === 'click') old.props.onClick?.(event); else old.props.onKeyDown?.(event);
      expect(f.onSelect).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(view.buttons.every(button => button.source.focus.mock.calls.length === 0)).toBe(true);
    });
  }
  it.each(['detached', 'unregistered'] as const)('refuses browsing into a %s destination without consuming the key', mode => { const f = fixture(), view = f.render(); if (mode === 'detached') view.buttons[3].source.isConnected = false; else view.buttons[3].props.ref?.(null); const delivery = f.key(view.buttons[1], 'ArrowDown'); expect(delivery.preventDefault).not.toHaveBeenCalled(); expect(view.buttons[3].source.focus).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled(); });
  it('keeps successor refs after older null cleanup and retires current registration', () => { const f = fixture(), old = f.render(), current = f.render(); old.buttons[1].props.ref?.(null); let delivery = f.key(current.buttons[1], 'ArrowDown'); expect(delivery.preventDefault).toHaveBeenCalledOnce(); expect(current.buttons[3].source.focus).toHaveBeenCalledOnce(); current.buttons[1].props.ref?.(null); delivery = f.key(current.buttons[1], 'ArrowDown'); expect(delivery.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled(); });
  it('uses the latest selection callback for a retained same-ID source after weight refresh', () => { const f = fixture(), old = f.render(), latest = vi.fn(); f.props.candidates = f.props.candidates.map(tile => ({ ...tile, probability: tile.probability + 1 })); f.props.onSelect = latest; f.render(); f.click(old.buttons[1]); expect(f.onSelect).not.toHaveBeenCalled(); expect(latest).toHaveBeenCalledExactlyOnceWith(10); });
  it('uses current order and exact IDs through a retained same-source key after reorder', () => { const f = fixture(), old = f.render(); f.props.candidates = [f.props.candidates[4], ...f.props.candidates.slice(0, 4)]; const current = f.render(), delivery = f.key(old.buttons[1], 'ArrowDown'); expect(delivery.preventDefault).toHaveBeenCalledOnce(); expect(current.buttons[4].source.focus).toHaveBeenCalledOnce(); expect(f.render().buttons.map(button => button.props.tabIndex)).toEqual([-1, -1, -1, -1, 0]); expect(f.onSelect).not.toHaveBeenCalled(); });
  it('restores the selected-or-first entry after a focused ID leaves the visible range', () => { const f = fixture(), view = f.render(); f.focus(view.buttons[3]); f.props.candidates = f.props.candidates.filter(tile => tile.id !== 1022); expect(f.render().buttons.map(button => button.props.tabIndex)).toEqual([-1, 0, -1, -1]); expect(f.onSelect).not.toHaveBeenCalled(); });
  it.each(['document', 'asset', 'tileset', 'group'] as const)('refuses a retained click after changing the %s scope while accepting the current control', scope => { const f = fixture(), old = f.render(), latest = vi.fn(); f.props.onSelect = latest; if (scope === 'document') f.props.document = { ...f.props.document, id: 'different-document' }; if (scope === 'asset') f.props.document = { ...f.props.document, activeAssetId: 'different-asset' }; if (scope === 'tileset') f.props.tileset = { ...f.props.tileset, id: 'different-tileset' }; if (scope === 'group') f.props.group = 'different-group'; const current = f.render(); f.click(old.buttons[1]); expect(f.onSelect).not.toHaveBeenCalled(); expect(latest).not.toHaveBeenCalled(); f.click(current.buttons[1]); expect(latest).toHaveBeenCalledExactlyOnceWith(10); });
  it('keeps browsing within the first twelve with one entry and explicit accessible instructions', () => { const f = fixture(50013, 14), view = f.render(); expect(view.buttons).toHaveLength(12); expect(view.buttons.filter(button => button.props.tabIndex === 0).map(button => button.id)).toEqual([2]); const delivery = f.key(view.buttons[0], 'End'); expect(delivery.preventDefault).toHaveBeenCalledOnce(); expect(view.buttons[11].source.focus).toHaveBeenCalledOnce(); expect(view.strip?.props['aria-describedby']).toBeTruthy(); const help = view.all.find(element => element.props.id === view.strip?.props['aria-describedby']); expect(help?.props.children).toBe('Arrow keys browse the two-column grid. Home/End reach its first/last tile. Enter or Space selects.'); expect(f.onSelect).not.toHaveBeenCalled(); });
});
