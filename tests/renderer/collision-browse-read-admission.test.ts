import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollisionShapeManager } from '../../src/renderer/components/CollisionShapeManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (dependencies && old?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, old.dependencies[i]))) return; hooks.effects.push(() => { old?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });

const routes = ['entry', 'card'] as const;
type Route = typeof routes[number];
const retirements = ['tile', 'shapes', 'shape order', 'selection', 'onSelect', 'onChange', 'onInvalid', 'onDelete', 'onDeleteSelected', 'unmounted'] as const;
const getters = ['currentTarget', 'ownerDocument'] as const;
const parent = process.env.AIDRAW_COLLISION_BROWSE_READ_SUBJECT === 'parent';
const ids = ['shape,left', 'doorway-long-exact-shape-identity', 'a,b', '尾', 'tail'];
const types: Parameters<typeof CollisionShapeManager>[0]['shapes'][number]['type'][] = ['rectangle', 'polygon', 'polyline', 'ellipse', 'rectangle'];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(pending = false) {
  const callbacks = { onSelect: vi.fn(), onChange: vi.fn(() => true), onInvalid: vi.fn(), onDelete: vi.fn(), onDeleteSelected: vi.fn() };
  const props: Parameters<typeof CollisionShapeManager>[0] = { tileId: 300, shapes: ids.map((id, index) => ({ id, type: types[index], x: -3, y: 7, ...(types[index] === 'polygon' || types[index] === 'polyline' ? { points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 9 }] } : { width: 8, height: 9 }), properties: { material: 'stone' } })), selectedIds: [ids[0], ids[2]], pending, fallbackWidth: 16, fallbackHeight: 16, children: 'Collision canvas remains adjacent', ...callbacks };
  const dom = { activeElement: {} as unknown, hasFocus: vi.fn(() => true) };
  const cards: any[] = ids.map(id => { const node: any = { isConnected: true, disabled: false, ownerDocument: dom, dataset: { collisionShapeId: id }, focus: vi.fn(() => { dom.activeElement = node; }), scrollIntoView: vi.fn() }; return node; });
  const list = { isConnected: true, ownerDocument: dom, querySelectorAll: vi.fn(() => cards), closest: vi.fn(() => null), contains: (node: unknown) => cards.includes(node) };
  const entry = { isConnected: true, disabled: false, ownerDocument: dom };
  const render = () => {
    hooks.cursor = 0; const all = elements(CollisionShapeManager(props)), root = all.find(node => node.props.className === 'tile-collision-list')!, cardViews = all.filter(node => node.type === 'fieldset'), entryView = all.find(node => node.props.className === 'collision-card-browse')!;
    root.props.ref.current = list; entryView.props.ref.current = entry; hooks.effects.splice(0).forEach(effect => effect());
    return { root: root.props, cards: cardViews.map(node => node.props), entry: entryView.props };
  };
  const first = render();
  const sourceFor = (route: Route) => route === 'entry' ? entry : cards[4];
  const call = (view: ReturnType<typeof render>, route: Route, event: any) => route === 'entry' ? view.entry.onClick(event) : view.cards[4].onKeyDown(event);
  const eventFor = (route: Route, key = 'p', timeStamp = 100) => {
    const source = sourceFor(route); dom.activeElement = source;
    return { currentTarget: source, target: source, key, timeStamp, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  };
  const retire = (kind: typeof retirements[number]) => {
    if (kind === 'unmounted') { hooks.values.forEach(value => value?.cleanup?.()); return first; }
    if (kind === 'tile') props.tileId = 301;
    else if (kind === 'shapes') props.shapes = structuredClone(props.shapes);
    else if (kind === 'shape order') { props.shapes = [...props.shapes].reverse(); cards.reverse(); }
    else if (kind === 'selection') props.selectedIds = [...props.selectedIds];
    else props[kind] = vi.fn();
    return render();
  };
  const immutable = () => JSON.stringify({ tileId: props.tileId, shapes: props.shapes, selectedIds: props.selectedIds, pending: props.pending });
  const snapshot = () => ({ immutable: immutable(), active: dom.activeElement, search: structuredClone(hooks.values[2].current), focus: cards.map(node => node.focus.mock.calls.slice()), scroll: cards.map(node => node.scrollIntoView.mock.calls.slice()), queries: list.querySelectorAll.mock.calls.length, visibility: list.closest.mock.calls.length, foreground: dom.hasFocus.mock.calls.length, originalCallbacks: Object.values(callbacks).map(callback => callback.mock.calls.slice()), currentCallbacks: Object.keys(callbacks).map(name => (props[name as keyof typeof callbacks] as ReturnType<typeof vi.fn>).mock.calls.slice()) });
  const unchanged = () => { Object.values(callbacks).forEach(callback => expect(callback).not.toHaveBeenCalled()); Object.keys(callbacks).forEach(name => expect(props[name as keyof typeof callbacks]).not.toHaveBeenCalled()); };
  return { props, cards, list, entry, dom, first, render, sourceFor, call, eventFor, retire, immutable, snapshot, unchanged };
}
function throwingEvent(getter: typeof getters[number], reads: string[]) {
  return getter === 'currentTarget' ? { get currentTarget(): never { reads.push(getter); throw new Error('collision browse currentTarget read'); } } : { currentTarget: { get ownerDocument(): never { reads.push(getter); throw new Error('collision browse ownerDocument read'); } } };
}
function expectBrowse(f: ReturnType<typeof fixture>, route: Route, view: ReturnType<ReturnType<typeof fixture>['render']>) {
  const before = f.immutable(), event = f.eventFor(route);
  f.call(view, route, event);
  const next = route === 'entry' ? 0 : f.props.shapes.findIndex(shape => shape.type === 'polygon' || shape.type === 'polyline');
  expect(f.dom.activeElement).toBe(f.cards[next]);
  expect(f.cards[next].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  expect(f.cards[next].scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
  expect(event.preventDefault.mock.calls.length).toBe(route === 'card' ? 1 : 0);
  expect(event.stopPropagation.mock.calls.length).toBe(route === 'card' ? 1 : 0);
  expect(f.immutable()).toBe(before); f.unchanged();
}

describe('collision browse current read admission', () => {
  for (const route of routes) it.each(retirements)('keeps quiet ' + route + ' after %s ownership retirement', kind => {
    const f = fixture(); const event = f.eventFor(route); f.retire(kind); const before = f.snapshot();
    f.call(f.first, route, event);
    expect(f.snapshot()).toEqual(before); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); f.unchanged();
  });
  for (const route of routes) for (const retirement of retirements) it.each(getters)('declines retained ' + route + ' ' + retirement + ' %s getter before owner admission', getter => {
    const f = fixture(); f.retire(retirement); const before = f.snapshot(), reads: string[] = [], event = throwingEvent(getter, reads);
    if (parent) expect(() => f.call(f.first, route, event)).toThrow('collision browse ' + getter + ' read');
    else expect(() => f.call(f.first, route, event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []); expect(f.snapshot()).toEqual(before); f.unchanged();
  });
  for (const route of routes) it.each(retirements.filter(kind => kind !== 'unmounted'))('keeps current ' + route + ' after %s publication', kind => {
    const f = fixture(), current = f.retire(kind); expectBrowse(f, route, current);
  });
  it.each(routes)('keeps retained %s live across unchanged repaint', route => {
    const f = fixture(), before = f.snapshot(); f.render(); expect(f.snapshot()).toEqual(before); expectBrowse(f, route, f.first);
  });
  it.each(routes)('keeps pending %s focus-only with exact shape order and selection', route => {
    const f = fixture(true); expectBrowse(f, route, f.first); expect(f.props.pending).toBe(true);
  });
  for (const route of routes) it.each(getters)('keeps current ' + route + ' %s getter failure visible', getter => {
    const f = fixture(), before = f.snapshot(), reads: string[] = [];
    expect(() => f.call(f.first, route, throwingEvent(getter, reads))).toThrow('collision browse ' + getter + ' read');
    expect(reads).toEqual([getter]); expect(f.snapshot()).toEqual(before); f.unchanged();
  });
  for (const route of routes) it.each(['pending', 'fallbackWidth', 'fallbackHeight', 'children'] as const)('keeps retained ' + route + ' ownership across %s prop changes', kind => {
    const f = fixture();
    if (kind === 'pending') f.props.pending = true; else if (kind === 'children') f.props.children = 'Refreshed adjacent collision canvas'; else f.props[kind] = 96;
    f.render(); expectBrowse(f, route, f.first);
  });
  it.each(['current', 'retired'] as const)('keeps cancelled %s entry before event-source reads', lane => {
    const f = fixture(); if (lane === 'retired') f.retire('tile');
    const before = f.snapshot(), reads: string[] = [], event = { defaultPrevented: true };
    Object.defineProperty(event, 'currentTarget', { get() { reads.push('currentTarget'); throw new Error('cancelled entry event read'); } });
    expect(() => f.call(f.first, 'entry', event)).not.toThrow(); expect(reads).toEqual([]); expect(f.snapshot()).toEqual(before); f.unchanged();
  });
});
