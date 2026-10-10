import { createPixelDocument, createPixelTileset, type TileDefinition } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileVariantPreview, TileVariantSwatch } from '../../src/renderer/components/TileVariantPreview';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useId: () => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = 'variant-blur-' + index); },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (setup: () => void | (() => void)) => { const index = hooks.cursor++; hooks.effects.push(() => { hooks.values[index]?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { cleanup }; if (cleanup) hooks.cleanups.push(cleanup); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; hooks.writes = 0; vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_VARIANT_BLUR_SOURCE_SUBJECT === 'parent';
const contexts = ['weight', 'order', 'callback', 'selection'] as const;
const deliveries = ['retired', 'current', 'none'] as const;
const destinations = ['inside', 'outside'] as const;
const fields = ['currentTarget', 'relatedTarget', 'isConnected'] as const;
const ids = [2, 10, 47, 1022, 4095], focusedId = 1022;
type Context = typeof contexts[number]; type Delivery = typeof deliveries[number]; type Destination = typeof destinations[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture() {
  const document = createPixelDocument('sprite', 'Variant blur projection'), tileset = createPixelTileset('Variant blur atlas', document.activeAssetId, 16, 16, 5, 1);
  const candidates: TileDefinition[] = ids.map((id, index) => ({ id, sourceX: index * 16, sourceY: 0, probability: [0, 0.25, 1, 2.5, 4][index], animation: [], collisions: [], properties: { 'aidraw:variantGroup': 'ground' } }));
  tileset.tiles = Object.fromEntries(candidates.map(tile => [tile.id, tile]));
  const initialSelect = vi.fn<(id: number) => void>(), props = { document, tileset, selectedTileId: 10, group: 'ground', candidates, onSelect: initialSelect };
  const body = {}, outside = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }, sources = new Map<number, any>(); let current: any[] = [];
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const child = elements(TileVariantPreview(props)).find(element => typeof element.type === 'function' && element.type.name === 'VariantCandidateStrip')!;
    const tree = (child.type as (props: any) => ReactElement<any>)(child.props);
    current = elements(tree).filter(element => element.type === TileVariantSwatch).map(element => {
      const button = TileVariantSwatch(element.props), id = element.props.tile.id; let source = sources.get(id);
      if (!source) { source = { id, isConnected: true, ownerDocument: dom, props: button.props, focus: vi.fn(), scrollIntoView: vi.fn() }; sources.set(id, source); }
      source.props = button.props; button.props.ref(source); return { id, source, props: button.props };
    });
    hooks.effects.splice(0).forEach(effect => effect()); return current;
  };
  const focus = () => { const view = current.find(button => button.id === focusedId)!; dom.activeElement = view.source; view.props.onFocus({ currentTarget: view.source }); };
  render(); focus(); const old = render().find(button => button.id === focusedId)!.props, source = sources.get(focusedId);
  const renew = (context: Context) => {
    if (context === 'weight') props.candidates = props.candidates.map(tile => ({ ...tile, probability: tile.probability + 1 }));
    if (context === 'order') props.candidates = [props.candidates[4], ...props.candidates.slice(0, 4)];
    if (context === 'callback') props.onSelect = vi.fn<(id: number) => void>();
    if (context === 'selection') props.selectedTileId = 47;
    render(); focus(); render(); clear();
  };
  const clear = () => { hooks.writes = 0; initialSelect.mockClear(); props.onSelect.mockClear(); dom.hasFocus.mockClear(); sources.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); }); };
  const event = (destination: Destination = 'outside') => ({ target: source, currentTarget: source, relatedTarget: destination === 'inside' ? sources.get(47) : outside });
  const data = () => ({ document: props.document, tileset: props.tileset, candidates: props.candidates, selectedTileId: props.selectedTileId, group: props.group });
  const entry = () => render().filter(button => button.props.tabIndex === 0).map(button => button.id);
  const state = () => hooks.values[1];
  return { props, source, old, current: () => current.find(button => button.id === focusedId)!.props, initialSelect, dom, sources, renew, event, data, entry, state, clear };
}
function quiet(f: ReturnType<typeof fixture>) {
  expect(f.initialSelect).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
  f.sources.forEach(source => { expect(source.focus).not.toHaveBeenCalled(); expect(source.scrollIntoView).not.toHaveBeenCalled(); });
}
function observe(context: Context, delivery: Delivery, destination: Destination) {
  const f = fixture(); f.renew(context); const before = structuredClone(f.data()), memory = structuredClone(f.state()), event = f.event(destination), callbacks = delivery === 'retired' ? f.old : f.current();
  expect(f.source.isConnected).toBe(true); expect(f.dom.activeElement).toBe(f.source);
  if (delivery !== 'none') callbacks.onBlur(event);
  const clears = destination === 'outside' && (delivery === 'current' || delivery === 'retired' && parentSubject);
  expect(hooks.writes).toBe(clears ? 1 : 0); expect(f.state()).toEqual(clears ? undefined : memory);
  expect(f.data()).toEqual(before); expect(f.dom.activeElement).toBe(f.source); quiet(f);
  expect(f.entry()).toEqual([clears ? f.props.selectedTileId : focusedId]); expect(f.data()).toEqual(before); quiet(f);
  expect(f.sources.get(focusedId)).toBe(f.source);
  const view = f.current(); expect(view['aria-pressed']).toBe(focusedId === f.props.selectedTileId);
}
const cases = contexts.flatMap(context => deliveries.flatMap(delivery => destinations.map(destination => ({ context, delivery, destination }))));
describe('weighted variant blur projection ownership', () => {
  it.each(cases.filter(value => value.delivery === 'retired' && value.destination === 'outside'))('refuses retained outside blur after $context', ({ context, delivery, destination }) => { observe(context, delivery, destination); });
  it.each(cases.filter(value => value.delivery !== 'retired' || value.destination !== 'outside'))('keeps $delivery $destination blur after $context', ({ context, delivery, destination }) => { observe(context, delivery, destination); });
  it.each(contexts.flatMap(context => fields.map(field => ({ context, field }))))('declines retained $field reads after $context', ({ context, field }) => {
    const f = fixture(); f.renew(context); const before = structuredClone(f.data()), memory = structuredClone(f.state()), event = f.event(), object = field === 'isConnected' ? f.source : event, property = field, descriptor = Object.getOwnPropertyDescriptor(object, property)!, getter = vi.fn(() => { throw new Error('retired variant blur read'); });
    Object.defineProperty(object, property, { get: getter, configurable: true }); const send = () => f.old.onBlur(event);
    if (parentSubject) expect(send).toThrow('retired variant blur read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, property, descriptor);
    expect(hooks.writes).toBe(0); expect(f.state()).toEqual(memory); expect(f.data()).toEqual(before); expect(f.dom.activeElement).toBe(f.source); quiet(f);
    expect(f.entry()).toEqual([focusedId]); expect(f.data()).toEqual(before); quiet(f);
  });
});
