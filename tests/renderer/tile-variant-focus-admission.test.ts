import { createPixelDocument, createPixelTileset, type TileDefinition } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileVariantPreview, TileVariantSwatch } from '../../src/renderer/components/TileVariantPreview';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useId: () => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = 'variant-focus-admission-' + index); },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (setup: () => void | (() => void)) => { const index = hooks.cursor++; hooks.effects.push(() => { hooks.values[index]?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { cleanup }; if (cleanup) hooks.cleanups.push(cleanup); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; hooks.writes = 0; vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_VARIANT_FOCUS_ADMISSION_SUBJECT === 'parent';
const retirements = ['document', 'asset', 'tileset', 'group', 'removed', 'unmounted'] as const;
const renewals = ['weight', 'order', 'callback', 'selection'] as const;
const deliveries = ['retired', 'current', 'none'] as const;
const fields = ['currentTarget', 'isConnected'] as const;
const ids = [2, 10, 47, 1022, 4095], focusedId = 1022;
type Context = typeof retirements[number] | typeof renewals[number];
type Delivery = typeof deliveries[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture() {
  const document = createPixelDocument('sprite', 'Variant focus admission'), tileset = createPixelTileset('Variant focus atlas', document.activeAssetId, 16, 16, 5, 1);
  const candidates: TileDefinition[] = ids.map((id, index) => ({ id, sourceX: index * 16, sourceY: 0, probability: [0, 0.25, 1, 2.5, 4][index], animation: [], collisions: [], properties: { 'aidraw:variantGroup': 'ground' } }));
  tileset.tiles = Object.fromEntries(candidates.map(tile => [tile.id, tile]));
  const initialSelect = vi.fn<(id: number) => void>(), props = { document, tileset, selectedTileId: 10, group: 'ground', candidates, onSelect: initialSelect };
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }, sources = new Map<number, any>(); let current: any[] = [], inactive = false;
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
  const old = render().find(button => button.id === focusedId)!.props, source = sources.get(focusedId);
  const renew = (context: Context) => {
    if (context === 'document') props.document = { ...props.document, id: props.document.id + '-next' };
    if (context === 'asset') props.document = { ...props.document, activeAssetId: props.document.activeAssetId + '-next' };
    if (context === 'tileset') props.tileset = { ...props.tileset, id: props.tileset.id + '-next' };
    if (context === 'group') props.group = 'next-ground';
    if (context === 'removed') props.candidates = props.candidates.filter(tile => tile.id !== focusedId);
    if (context === 'weight') props.candidates = props.candidates.map(tile => ({ ...tile, probability: tile.probability + 1 }));
    if (context === 'order') props.candidates = [props.candidates[4], ...props.candidates.slice(0, 4)];
    if (context === 'callback') props.onSelect = vi.fn<(id: number) => void>();
    if (context === 'selection') props.selectedTileId = 47;
    if (context === 'unmounted') { hooks.cleanups.forEach(cleanup => cleanup()); inactive = true; } else render();
    clear();
  };
  const clear = () => { hooks.writes = 0; initialSelect.mockClear(); props.onSelect.mockClear(); dom.hasFocus.mockClear(); sources.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); }); };
  const latest = () => current.find(button => button.id === focusedId) ?? current.find(button => button.id === 47)!;
  const data = () => ({ document: props.document, tileset: props.tileset, candidates: props.candidates, selectedTileId: props.selectedTileId, group: props.group });
  const entry = () => (inactive ? current : render()).filter(button => button.props.tabIndex === 0).map(button => button.id);
  const state = () => hooks.values[1];
  return { props, source, old, latest, initialSelect, dom, sources, renew, data, entry, state };
}
function quiet(f: ReturnType<typeof fixture>) {
  expect(f.initialSelect).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
  f.sources.forEach(source => { expect(source.focus).not.toHaveBeenCalled(); expect(source.scrollIntoView).not.toHaveBeenCalled(); });
}
function observe(context: Context, delivery: Delivery) {
  const f = fixture(); f.renew(context); const before = structuredClone(f.data()), latest = f.latest(), source = delivery === 'current' ? latest.source : f.source;
  f.dom.activeElement = source;
  expect(f.state()).toBeUndefined();
  if (delivery !== 'none') expect((delivery === 'retired' ? f.old : latest.props).onFocus({ currentTarget: source })).toBeUndefined();
  const accepts = context !== 'unmounted' && (delivery === 'current' || delivery === 'retired' && renewals.some(value => value === context));
  expect(hooks.writes).toBe(accepts ? 1 : 0); expect(f.state()?.id).toBe(accepts ? source.id : undefined);
  expect(f.dom.activeElement).toBe(source); expect(f.data()).toEqual(before); quiet(f);
  expect(f.entry()).toEqual([accepts ? source.id : f.props.selectedTileId]); expect(f.data()).toEqual(before); quiet(f);
}
describe('weighted variant focus admission ownership', () => {
  it.each(retirements.flatMap(context => deliveries.map(delivery => ({ context, delivery }))))('keeps $delivery focus after $context retirement', ({ context, delivery }) => { observe(context, delivery); });
  it.each(renewals.flatMap(context => deliveries.map(delivery => ({ context, delivery }))))('keeps latest descriptor for $delivery focus after $context renewal', ({ context, delivery }) => { observe(context, delivery); });
  it.each(retirements.flatMap(context => fields.map(field => ({ context, field }))))('declines retired $field reads after $context', ({ context, field }) => {
    const f = fixture(); f.renew(context); f.dom.activeElement = f.source; const before = structuredClone(f.data()), event = { currentTarget: f.source }, object = field === 'isConnected' ? f.source : event;
    const descriptor = Object.getOwnPropertyDescriptor(object, field)!, getter = vi.fn(() => { throw new Error('retired variant focus read'); });
    Object.defineProperty(object, field, { get: getter, configurable: true }); const send = () => f.old.onFocus(event);
    if (parentSubject) expect(send).toThrow('retired variant focus read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(hooks.writes).toBe(0); expect(f.state()).toBeUndefined(); expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before); quiet(f);
    expect(f.entry()).toEqual([f.props.selectedTileId]); expect(f.data()).toEqual(before); quiet(f);
  });
});
