import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser, type TilesetTileChooserProps } from '../../src/renderer/components/TilesetTileChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const parentSubject = process.env.AIDRAW_TILESET_CHOOSER_FOCUS_PROJECTION_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const, routes = ['grid', 'empty'] as const;
const contexts = ['kind', 'projection', 'selection', 'callback'] as const, deliveries = ['retired', 'current', 'none'] as const;
type Context = typeof contexts[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture(kind: typeof kinds[number], route: typeof routes[number]) {
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const ids = kind === 'atlas' ? [0, 1, 2] : [0, 300, 1022], originalSelect = vi.fn();
  const props: TilesetTileChooserProps = { sourceKind: kind, tileIds: route === 'empty' ? [] : ids, selectedTileId: route === 'empty' ? 0 : ids[2], onSelect: originalSelect };
  const node = () => ({ isConnected: true, ownerDocument: dom, props: undefined as any, focus: vi.fn(), scrollIntoView: vi.fn() });
  const nodes = new Map(ids.map(id => [id, node()])), empty = node(); let buttons: ReturnType<typeof node>[] = [], priorRef: { current: unknown } | undefined;
  const grid = { querySelectorAll: () => buttons, querySelector: () => buttons.find(source => source.props.tabIndex === 0) }, allNodes = [...nodes.values(), empty];
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const element = TilesetTileChooser(props) as ReactElement<any>;
    if (priorRef) priorRef.current = null; priorRef = element.props.ref; priorRef!.current = props.tileIds.length ? grid : empty;
    buttons = elements(element).filter(child => child.type === 'button').map(child => { const source = nodes.get(child.props['data-tile-id'])!; source.props = child.props; return source; });
    hooks.effects.splice(0).forEach(effect => effect()); return element.props;
  };
  const old = render(), source = route === 'empty' ? empty : nodes.get(ids[1])!;
  const renew = (context: Context) => {
    if (context === 'kind') props.sourceKind = props.sourceKind === 'atlas' ? 'image-collection' : 'atlas';
    if (context === 'projection') props.tileIds = [...props.tileIds];
    if (context === 'selection') props.selectedTileId = route === 'empty' ? 1 : ids[0];
    if (context === 'callback') props.onSelect = vi.fn();
    const current = render(); dom.activeElement = source; return current;
  };
  const data = () => ({ sourceKind: props.sourceKind, tileIds: props.tileIds, selectedTileId: props.selectedTileId });
  const memory = () => hooks.values[2].current;
  return { props, originalSelect, old, source, renew, render, dom, allNodes, data, memory };
}
function quiet(f: ReturnType<typeof fixture>) {
  for (const callback of new Set([f.originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
  f.allNodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
}
const combinations = kinds.flatMap(kind => routes.flatMap(route => contexts.map(context => ({ kind, route, context }))));

describe('tileset chooser focus projection ownership', () => {
  it.each(combinations.flatMap(value => deliveries.map(delivery => ({ ...value, delivery }))))('keeps $delivery $kind $route focus memory after $context renewal', ({ kind, route, context, delivery }) => {
    const f = fixture(kind, route), current = f.renew(context), before = structuredClone(f.data());
    expect(f.memory()).toBe(null);
    if (delivery !== 'none') expect((delivery === 'retired' ? f.old : current).onFocus({ target: f.source })).toBeUndefined();
    expect(f.memory()).toBe(delivery === 'current' ? f.source : null); expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before);
    const view = f.render();
    if (route === 'empty') { expect(view.role).toBe('status'); expect(view.tabIndex).toBe(-1); }
    else { expect(elements({ props: view }).filter(e => e.type === 'button' && e.props.tabIndex === 0).map(e => e.props['data-tile-id'])).toEqual([f.props.selectedTileId]); }
    expect(f.memory()).toBe(delivery === 'current' ? f.source : null); expect(f.data()).toEqual(before); quiet(f);
  });

  it.each(combinations.flatMap(value => (['target', 'isConnected'] as const).map(property => ({ ...value, property }))))('declines retained $kind $route $context focus $property reads', ({ kind, route, context, property }) => {
    const f = fixture(kind, route); f.renew(context); const before = structuredClone(f.data()), event = {}, getter = vi.fn(() => { throw new Error('retired tileset focus '+property+' read'); });
    if (property === 'target') Object.defineProperty(event, property, { get: getter });
    else { Object.defineProperty(f.source, property, { get: getter, configurable: true }); Object.defineProperty(event, 'target', { value: f.source }); }
    if (parentSubject) expect(() => f.old.onFocus(event)).toThrow('retired tileset focus '+property+' read'); else expect(() => f.old.onFocus(event)).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); expect(f.memory()).toBe(null);
    if (property === 'isConnected') Object.defineProperty(f.source, property, { value: true, writable: true, configurable: true });
    expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before); quiet(f);
  });
});
