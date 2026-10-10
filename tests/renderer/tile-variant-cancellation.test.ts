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
  const observed = { tileId: selectedTileId };
  const onSelect = vi.fn<(id: number) => void>(id => { observed.tileId = id; });
  const props: Parameters<typeof TileVariantPreview>[0] = { document, tileset, selectedTileId, group: 'ground', candidates, onSelect };
  const dom = { activeElement: undefined as unknown, hasFocus: () => true };
  const reads: string[] = [];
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
      if (!source) { source = { id, get isConnected() { reads.push('isConnected'); return true; }, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; sources.set(id, source); }
      button.props.ref?.(source);
      return { id, source, props: button.props };
    });
    return { strip, buttons, all: elements(tree) };
  };
  const event = (source: any, key = '', overrides: Record<string, unknown> = {}) => ({ currentTarget: source, target: source, relatedTarget: null, key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides });
  const key = (button: ReturnType<typeof render>['buttons'][number], value: string, overrides: Record<string, unknown> = {}) => { dom.activeElement = button.source; const delivery = event(button.source, value, overrides); button.props.onKeyDown?.(delivery); return delivery; };
  const click = (button: ReturnType<typeof render>['buttons'][number], source = button.source) => button.props.onClick?.(event(source));
  const focus = (button: ReturnType<typeof render>['buttons'][number]) => button.props.onFocus?.(event(button.source));
  const blur = (button: ReturnType<typeof render>['buttons'][number], relatedTarget: any = null) => button.props.onBlur?.(event(button.source, '', { relatedTarget }));
  const unmount = () => hooks.cleanups.forEach(cleanup => cleanup());
  const replace = (id: number) => { const source = { id, isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; sources.set(id, source); return source; };
  return { props, onSelect, observed, reads, dom, render, key, click, focus, blur, unmount, replace, event };
}

const parentSubject = process.env.AIDRAW_VARIANT_CANCEL_SUBJECT === 'parent';
const modes = ['initial control', 'weight refresh', 'candidate reorder', 'selection refresh', 'callback refresh', 'older null cleanup'] as const;
function prepared(mode: typeof modes[number]) {
  const f = fixture(), original = f.render(), source = original.buttons[2], action = source.props.onClick;
  let currentCallback = f.onSelect;
  if (mode === 'weight refresh') f.props.candidates = f.props.candidates.map(tile => ({ ...tile, probability: tile.probability + 1 }));
  if (mode === 'candidate reorder') f.props.candidates = [f.props.candidates[4], ...f.props.candidates.slice(0, 4)];
  if (mode === 'selection refresh') { f.props.selectedTileId = 4095; f.observed.tileId = 4095; }
  if (mode === 'callback refresh') { currentCallback = vi.fn((id: number) => { f.observed.tileId = id; }); f.props.onSelect = currentCallback; }
  const view = f.render(); if (mode === 'older null cleanup') source.props.ref(null);
  f.reads.length = 0;
  const event = (canceled: boolean) => ({ defaultPrevented: canceled, get currentTarget() { f.reads.push('currentTarget'); return source.source; }, get target() { throw new Error('Variant activation must use currentTarget'); }, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  return { f, view, action, currentCallback, event };
}

describe('weighted variant activation cancellation', () => {
  it.each(modes)('refuses earlier-canceled activation through %s', mode => {
    const { f, view, action, currentCallback, event } = prepared(mode), delivery = event(true), before = { ...f.observed }, document = structuredClone(f.props.document), candidates = structuredClone(f.props.candidates), selected = f.props.selectedTileId, writes = hooks.writes;
    expect(action(delivery)).toBeUndefined(); expect(currentCallback.mock.calls).toEqual(parentSubject ? [[47]] : []); expect(f.observed).toEqual(parentSubject ? { tileId: 47 } : before); expect(f.reads).toEqual(parentSubject ? ['currentTarget', 'isConnected'] : []);
    if (mode === 'callback refresh') expect(f.onSelect).not.toHaveBeenCalled();
    expect(hooks.writes).toBe(writes); expect(f.props.document).toEqual(document); expect(f.props.candidates).toEqual(candidates); expect(f.props.selectedTileId).toBe(selected); expect(view.buttons.every(button => button.source.focus.mock.calls.length === 0 && button.source.scrollIntoView.mock.calls.length === 0)).toBe(true);
    expect(delivery.preventDefault).not.toHaveBeenCalled(); expect(delivery.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(modes)('retains one current exact native ID selection through %s', mode => {
    const { f, view, action, currentCallback, event } = prepared(mode), delivery = event(false), document = structuredClone(f.props.document), candidates = structuredClone(f.props.candidates), selected = f.props.selectedTileId, writes = hooks.writes;
    expect(action(delivery)).toBeUndefined(); expect(currentCallback).toHaveBeenCalledExactlyOnceWith(47); expect(f.observed).toEqual({ tileId: 47 }); expect(f.reads).toEqual(['currentTarget', 'isConnected']);
    if (mode === 'callback refresh') expect(f.onSelect).not.toHaveBeenCalled();
    const button = view.buttons.find(button => button.id === 47)!, candidate = candidates.find(tile => tile.id === 47)!;
    expect(button.props.type).toBe('button'); expect(button.props['aria-label']).toBe(`Variant tile ID 47, authored weight ${candidate.probability}, ${selected === 47 ? 'selected' : 'not selected'}`); expect(button.props['aria-pressed']).toBe(selected === 47);
    expect(hooks.writes).toBe(writes); expect(f.props.document).toEqual(document); expect(f.props.candidates).toEqual(candidates); expect(f.props.selectedTileId).toBe(selected); expect(view.buttons.every(button => button.source.focus.mock.calls.length === 0 && button.source.scrollIntoView.mock.calls.length === 0)).toBe(true);
    expect(delivery.preventDefault).not.toHaveBeenCalled(); expect(delivery.stopPropagation).not.toHaveBeenCalled();
  });
  for (const sourceRead of ['currentTarget', 'isConnected'] as const) {
    it(`checks cancellation before ${sourceRead} source access`, () => {
      const { f, action } = prepared('initial control'), before = { ...f.observed }, reads: string[] = [];
      const source = { get isConnected() { reads.push('isConnected'); throw new Error('Canceled variant connectivity accessed'); } };
      const delivery = { defaultPrevented: true, get currentTarget() { reads.push('currentTarget'); if (sourceRead === 'currentTarget') throw new Error('Canceled variant source accessed'); return source; } };
      const invoke = () => action(delivery);
      if (parentSubject) expect(invoke).toThrow(sourceRead === 'currentTarget' ? 'Canceled variant source accessed' : 'Canceled variant connectivity accessed'); else expect(invoke).not.toThrow();
      expect(reads).toEqual(parentSubject ? sourceRead === 'currentTarget' ? ['currentTarget'] : ['currentTarget', 'isConnected'] : []); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.observed).toEqual(before); expect(f.reads).toEqual([]);
    });
  }
});
