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
const parentSubject = process.env.AIDRAW_VARIANT_INPUT_ADMISSION_SUBJECT === 'parent';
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
      if (!source) { source = { id, isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; source.focus.mockImplementation(() => { dom.activeElement = source; }); sources.set(id, source); }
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
  return { props, onSelect, render, key, click, focus, blur, unmount, replace, event, dom };
}


const retirements = ['document', 'asset', 'tileset', 'group', 'removed', 'unmounted'] as const;
const renewals = ['weights', 'order', 'selection', 'callback', 'repaint'] as const;
const channels = ['key', 'click'] as const, deliveries = ['retired', 'current', 'none'] as const;
type Context = typeof retirements[number] | typeof renewals[number]; type Channel = typeof channels[number]; type Delivery = typeof deliveries[number];
function renew(f: ReturnType<typeof fixture>, first: ReturnType<ReturnType<typeof fixture>['render']>, context: Context) {
  if (context === 'document') f.props.document = { ...f.props.document, id: 'published-current-document' };
  else if (context === 'asset') f.props.document = { ...f.props.document, activeAssetId: 'published-current-asset' };
  else if (context === 'tileset') f.props.tileset = { ...f.props.tileset, id: 'published-current-tileset' };
  else if (context === 'group') f.props.group = 'published-current-group';
  else if (context === 'removed') f.props.candidates = f.props.candidates.filter(candidate => candidate.id !== 10);
  else if (context === 'weights') f.props.candidates = f.props.candidates.map(candidate => ({ ...candidate, probability: candidate.probability + 1 }));
  else if (context === 'order') f.props.candidates = [f.props.candidates[4], ...f.props.candidates.slice(0, 4)];
  else if (context === 'selection') f.props.selectedTileId = 47;
  else if (context === 'callback') f.props.onSelect = vi.fn();
  else if (context === 'unmounted') { f.unmount(); return first; }
  return f.render();
}
const data = (f: ReturnType<typeof fixture>) => ({ document: f.props.document, tileset: f.props.tileset, selectedTileId: f.props.selectedTileId, group: f.props.group, candidates: f.props.candidates });
function observe(context: Context, channel: Channel, delivery: Delivery) {
  const f = fixture(), first = f.render(); f.focus(first.buttons[1]);
  const old = f.render(), current = renew(f, old, context), source = old.buttons[1].source, chosen = (delivery === 'retired' ? old : current).buttons.find(button => button.id === 10), event = f.event(source, 'End'), before = structuredClone(data(f)), writes = hooks.writes, memory = hooks.values[1];
  current.buttons.forEach(button => { button.source.focus.mockClear(); button.source.scrollIntoView.mockClear(); }); source.focus.mockClear(); source.scrollIntoView.mockClear(); f.dom.activeElement = source;
  const accepts = delivery !== 'none' && context !== 'removed' && context !== 'unmounted' && (delivery === 'current' || renewals.some(renewal => renewal === context)), target = accepts && channel === 'key' ? current.buttons.at(-1) : undefined;
  if (delivery !== 'none') { if (channel === 'key') chosen?.props.onKeyDown(event); else chosen?.props.onClick(event); }
  expect(event.preventDefault.mock.calls.length).toBe(target ? 1 : 0); expect(event.stopPropagation.mock.calls.length).toBe(target ? 1 : 0);
  expect(hooks.writes).toBe(writes + (target ? 1 : 0)); expect(hooks.values[1]).toEqual(target ? { scope: JSON.stringify([f.props.document.id, f.props.document.activeAssetId, f.props.tileset.id, f.props.group]), id: target.id } : memory);
  for (const button of new Set([...old.buttons, ...current.buttons])) { expect(button.source.focus.mock.calls).toEqual(button.source === target?.source ? [[{ preventScroll: true }]] : []); expect(button.source.scrollIntoView.mock.calls).toEqual(button.source === target?.source ? [[{ block: 'nearest', inline: 'nearest' }]] : []); }
  for (const callback of new Set([f.onSelect, f.props.onSelect])) expect(vi.mocked(callback).mock.calls).toEqual(accepts && channel === 'click' && callback === f.props.onSelect ? [[10]] : []);
  expect(f.dom.activeElement).toBe(target?.source ?? source); expect(data(f)).toEqual(before);
  if (context !== 'unmounted') { const view = f.render(); if (target) expect(view.buttons.filter(button => button.props.tabIndex === 0).map(button => button.id)).toEqual([target.id]); else expect(view.buttons.map(button => button.props.tabIndex)).toEqual(current.buttons.map(button => button.props.tabIndex)); }
}
describe('weighted variant current input admission', () => {
  it.each(retirements.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ context, channel, delivery })))))('keeps $delivery $channel input after $context', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  it.each(renewals.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ context, channel, delivery })))))('keeps same-source $context $delivery $channel input', ({ context, channel, delivery }) => { observe(context, channel, delivery); });
  it.each(retirements.flatMap(context => channels.flatMap(channel => (channel === 'key' ? ['currentTarget', 'isConnected'] : ['defaultPrevented', 'currentTarget', 'isConnected']).map(field => ({ context, channel, field })))))('declines retained $context $channel $field reads', ({ context, channel, field }) => {
    const f = fixture(), first = f.render(); f.focus(first.buttons[1]); const old = f.render(), current = renew(f, old, context), source = old.buttons[1].source, event = f.event(source, 'End'), object = field === 'isConnected' ? source : event, descriptor = Object.getOwnPropertyDescriptor(object, field)!, before = structuredClone(data(f)), writes = hooks.writes, memory = hooks.values[1];
    current.buttons.forEach(button => { button.source.focus.mockClear(); button.source.scrollIntoView.mockClear(); }); source.focus.mockClear(); source.scrollIntoView.mockClear(); f.dom.activeElement = source;
    const getter = vi.fn(() => { throw new Error('retired variant input read'); }); Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => channel === 'key' ? old.buttons[1].props.onKeyDown(event) : old.buttons[1].props.onClick(event);
    if (parentSubject) expect(send).toThrow('retired variant input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(hooks.values[1]).toEqual(memory);
    for (const button of new Set([...old.buttons, ...current.buttons])) { expect(button.source.focus).not.toHaveBeenCalled(); expect(button.source.scrollIntoView).not.toHaveBeenCalled(); }
    for (const callback of new Set([f.onSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
    expect(f.dom.activeElement).toBe(source); expect(data(f)).toEqual(before);
  });
});
