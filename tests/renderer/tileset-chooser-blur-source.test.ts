import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser, type TilesetTileChooserProps } from '../../src/renderer/components/TilesetTileChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_TILESET_CHOOSER_BLUR_SOURCE_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const;
const routes = ['grid', 'empty'] as const;
const contexts = ['kind', 'projection', 'selection', 'callback'] as const;
type Context = typeof contexts[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture(kind: typeof kinds[number], route: typeof routes[number]) {
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const ids = kind === 'atlas' ? [0, 1, 2] : [0, 300, 1022], originalSelect = vi.fn();
  const props: TilesetTileChooserProps = { sourceKind: kind, tileIds: route === 'empty' ? [] : ids, selectedTileId: route === 'empty' ? 0 : ids[2], onSelect: originalSelect };
  const makeNode = () => ({ isConnected: true, ownerDocument: dom, props: undefined as any, focus: vi.fn(), scrollIntoView: vi.fn() });
  const nodes = new Map(ids.map(id => [id, makeNode()])), empty = makeNode(); let buttons: ReturnType<typeof makeNode>[] = [], priorRef: { current: unknown } | undefined;
  const allNodes = [...nodes.values(), empty]; allNodes.forEach(node => node.focus.mockImplementation(() => { dom.activeElement = node; }));
  const grid = { querySelectorAll: () => buttons, querySelector: () => buttons.find(node => node.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const element = TilesetTileChooser(props) as ReactElement<any>;
    if (priorRef) priorRef.current = null; priorRef = element.props.ref; priorRef!.current = props.tileIds.length ? grid : empty;
    buttons = elements(element).filter(child => child.type === 'button').map(child => { const node = nodes.get(child.props['data-tile-id'])!; node.props = child.props; return node; });
    hooks.effects.splice(0).forEach(effect => effect()); return element.props;
  };
  const old = render(), source = route === 'empty' ? empty : nodes.get(ids[1])!;
  const data = () => ({ sourceKind: props.sourceKind, tileIds: props.tileIds, selectedTileId: props.selectedTileId });
  const renew = (context: Context) => {
    if (context === 'kind') props.sourceKind = props.sourceKind === 'atlas' ? 'image-collection' : 'atlas';
    if (context === 'projection') props.tileIds = [...props.tileIds];
    if (context === 'selection') props.selectedTileId = route === 'empty' ? 1 : ids[0];
    if (context === 'callback') props.onSelect = vi.fn();
    const current = render(); dom.activeElement = source; current.onFocus({ target: source, currentTarget: route === 'empty' ? empty : grid }); return current;
  };
  const recover = () => {
    source.isConnected = false; dom.activeElement = body;
    props.tileIds = route === 'empty' ? [...ids] : ids.filter(id => id !== ids[1]); props.selectedTileId = props.tileIds[0];
    const expected = structuredClone(data()); render(); return { expected, target: nodes.get(ids[0])! };
  };
  return { props, originalSelect, old, source, dom, body, allNodes, data, render, renew, recover };
}

function verifyRecovery(f: ReturnType<typeof fixture>, retain: boolean) {
  const result = f.recover();
  expect(result.target.focus.mock.calls).toEqual(retain ? [[{ preventScroll: true }]] : []);
  expect(result.target.scrollIntoView.mock.calls).toEqual(retain ? [[{ block: 'nearest', inline: 'nearest' }]] : []);
  expect(f.dom.activeElement).toBe(retain ? result.target : f.body);
  expect(f.data()).toEqual(result.expected);
  for (const callback of new Set([f.originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
  expect(f.allNodes.filter(node => node !== result.target).every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
  f.dom.activeElement = f.body; f.props.tileIds = [...f.props.tileIds]; f.render();
  expect(result.target.focus).toHaveBeenCalledTimes(retain ? 1 : 0);
  expect(result.target.scrollIntoView).toHaveBeenCalledTimes(retain ? 1 : 0);
  expect(f.dom.activeElement).toBe(f.body); expect(f.data()).toEqual(result.expected);
}

describe('tileset chooser blur source ownership', () => {
  const combinations = kinds.flatMap(kind => routes.flatMap(route => contexts.map(context => ({ kind, route, context }))));
  it.each(combinations)('preserves current $kind $route memory against retired $context blur', ({ kind, route, context }) => {
    const f = fixture(kind, route); f.renew(context);
    const expected = structuredClone(f.data()), callback = f.props.onSelect;
    expect(hooks.values[2].current).toBe(f.source);
    f.old.onBlur({ target: f.source });
    expect(hooks.values[2].current).toBe(parentSubject ? null : f.source);
    expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(expected); expect(f.props.onSelect).toBe(callback);
    f.allNodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
    verifyRecovery(f, !parentSubject);
  });

  it.each(combinations.flatMap(value => (['current', 'none'] as const).map(delivery => ({ ...value, delivery }))))('keeps $delivery $kind $route blur behavior after $context renewal', ({ kind, route, context, delivery }) => {
    const f = fixture(kind, route), current = f.renew(context), expected = structuredClone(f.data()), callback = f.props.onSelect;
    expect(hooks.values[2].current).toBe(f.source);
    if (delivery === 'current') current.onBlur({ target: f.source });
    expect(hooks.values[2].current).toBe(delivery === 'current' ? null : f.source);
    expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(expected); expect(f.props.onSelect).toBe(callback);
    verifyRecovery(f, delivery === 'none');
  });

  it.each(combinations)('declines target reads on retired $kind $route $context blur', ({ kind, route, context }) => {
    const f = fixture(kind, route); f.renew(context);
    const expected = structuredClone(f.data()), target = vi.fn(() => { throw new Error('retired blur target read'); }), event = Object.defineProperty({}, 'target', { get: target });
    expect(hooks.values[2].current).toBe(f.source);
    if (parentSubject) expect(() => f.old.onBlur(event)).toThrow('retired blur target read');
    else expect(() => f.old.onBlur(event)).not.toThrow();
    expect(target).toHaveBeenCalledTimes(parentSubject ? 1 : 0);
    expect(hooks.values[2].current).toBe(f.source);
    expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(expected);
    verifyRecovery(f, true);
  });
});
