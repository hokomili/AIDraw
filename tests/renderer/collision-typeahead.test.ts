import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollisionShapeManager } from '../../src/renderer/components/CollisionShapeManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (dependencies && old?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, old.dependencies[i]))) return; hooks.effects.push(() => { old?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const ids = ['shape,left', 'doorway-long-exact-shape-identity', 'a,b', '尾', 'tail'], guide = 'Browse shapes focuses the first card. Up/Down and Home/End browse cards; type a shape type to find it. Tab reaches selection and geometry controls.';
const types: Parameters<typeof CollisionShapeManager>[0]['shapes'][number]['type'][] = ['rectangle', 'polygon', 'polyline', 'ellipse', 'rectangle'];
function fixture(count = 5, pending = false) {
  const callbacks = { onSelect: vi.fn(), onChange: vi.fn(() => true), onInvalid: vi.fn(), onDelete: vi.fn(), onDeleteSelected: vi.fn() };
  const props: Parameters<typeof CollisionShapeManager>[0] = { tileId: 300, shapes: ids.slice(0, count).map((id, index) => ({ id, type: types[index], x: -3, y: 7, ...(types[index] === 'polygon' || types[index] === 'polyline' ? { points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 9 }] } : { width: 8, height: 9 }), properties: { material: 'stone' } })), selectedIds: ids.slice(0, count).filter((_, index) => index === 0 || index === 2), pending, fallbackWidth: 16, fallbackHeight: 16, children: 'Collision canvas remains adjacent', ...callbacks };
  const dom = { activeElement: {} as unknown, hasFocus: vi.fn(() => true) };
  const sources: any[] = ids.slice(0, count).map(id => { const source: any = { isConnected: true, disabled: false, ownerDocument: dom, dataset: { collisionShapeId: String(id) }, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; return source; });
  let queried = sources, hidden = false;
  const list: any = { isConnected: true, ownerDocument: dom, querySelectorAll: vi.fn(() => queried), closest: vi.fn(() => hidden ? {} : null), contains: (target: unknown) => sources.includes(target) };
  const entrySource: any = { isConnected: true, disabled: false, ownerDocument: dom };
  const render = () => { hooks.cursor = 0; const tree = CollisionShapeManager(props), all = elements(tree), root = all.find(element => element.props.className === 'tile-collision-list')!, cards = all.filter(element => element.type === 'fieldset' && element.props.className?.startsWith('tile-collision-card')), entry = all.find(element => element.props.className === 'collision-card-browse'); if (root.props.ref) root.props.ref.current = list; if (entry?.props.ref) entry.props.ref.current = entrySource; hooks.effects.splice(0).forEach(effect => effect()); return { tree, all, root: root.props, cards, entry: entry?.props }; };
  const key = (view: ReturnType<typeof render>, index: number, name: string, extra: Record<string, unknown> = {}, focused = true) => { if (focused) dom.activeElement = sources[index]; const event: any = { currentTarget: sources[index], target: sources[index], key: name, timeStamp: 100, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra }; view.cards[index]?.props.onKeyDown?.(event); return event; };
  const enter = (view: ReturnType<typeof render>, extra: Record<string, unknown> = {}, focused = true) => { if (focused) dom.activeElement = entrySource; view.entry?.onClick?.({ currentTarget: entrySource, ...extra }); };
  const blur = (view: ReturnType<typeof render>, relatedTarget: unknown) => view.root.onBlur?.({ currentTarget: list, relatedTarget });
  const unchanged = () => Object.values(callbacks).forEach(callback => expect(callback).not.toHaveBeenCalled());
  return { props, callbacks, dom, sources, list, entrySource, render, key, enter, blur, unchanged, hide: () => { hidden = true; }, truncate: () => { queried = sources.slice(1); }, unmount: () => hooks.values.forEach(value => value?.cleanup?.()), first: render() };
}

describe('Collision shape type browsing', () => {
  const firstLetters = [
    { index: 4, key: 'r', next: 0, shift: false }, { index: 0, key: 'r', next: 4, shift: false },
    { index: 1, key: 'r', next: 4, shift: false }, { index: 4, key: 'p', next: 1, shift: false },
    { index: 1, key: 'p', next: 2, shift: false }, { index: 2, key: 'p', next: 1, shift: false },
    { index: 4, key: 'e', next: 3, shift: false }, { index: 3, key: 'E', next: 3, shift: true },
    { index: 4, key: 'R', next: 0, shift: true }, { index: 4, key: 'P', next: 1, shift: true },
  ];
  it.each(firstLetters)('$key from $index finds authored type at $next with Shift $shift', ({ index, key, next, shift }) => {
    const f = fixture(), before = structuredClone({ shapes: f.props.shapes, selectedIds: f.props.selectedIds }), event = f.key(f.first, index, key, { shiftKey: shift, timeStamp: 100 });
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(f.sources.map(source => source.focus.mock.calls.length)).toEqual(ids.map((_, at) => at === next && next !== index ? 1 : 0));
    if (next !== index) { expect(f.sources[next].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.sources[next].scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); }
    expect({ shapes: f.props.shapes, selectedIds: f.props.selectedIds }).toEqual(before); f.unchanged();
  });
  it('cycles repeated letters through matching types in authored shape order', () => {
    const f = fixture();
    for (const [index, next, timeStamp] of [[4, 1, 100], [1, 2, 200], [2, 1, 300], [1, 2, 400]]) {
      const event = f.key(f.first, index, 'p', { timeStamp }); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources[next]);
    }
    expect(f.sources.map(source => source.focus.mock.calls.length)).toEqual([0, 2, 2, 0, 0]); f.unchanged();
  });
  const startPoly = (f: ReturnType<typeof fixture>) => {
    for (const [index, key, timeStamp] of [[4, 'p', 100], [1, 'o', 200], [1, 'l', 300], [1, 'y', 400]] as const) expect(f.key(f.first, index, key, { timeStamp }).preventDefault).toHaveBeenCalledOnce();
  };
  it.each([{ suffix: 'g', next: 1 }, { suffix: 'l', next: 2 }, { suffix: 'e', next: 3 }])('extends or falls back from poly with $suffix to $next', ({ suffix, next }) => {
    const f = fixture(); startPoly(f);
    expect(f.key(f.first, 1, suffix, { timeStamp: 500 }).preventDefault).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources[next]);
    expect(f.sources.map(source => source.focus.mock.calls.length)).toEqual(ids.map((_, at) => at === 1 || at === next ? 1 : 0)); f.unchanged();
  });
  it.each([{ timeStamp: 1100, next: 2 }, { timeStamp: 1101, next: 1 }, { timeStamp: 399, next: 1 }])('uses the exact prefix clock boundary at $timeStamp', ({ timeStamp, next }) => {
    const f = fixture(); startPoly(f);
    const event = f.key(f.first, 1, 'l', { timeStamp }); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources[next]); expect(f.sources[2].focus.mock.calls.length).toBe(next === 2 ? 1 : 0); f.unchanged();
  });
  it('consumes a valid unmatched type character without focus, selection or geometry changes', () => {
    const f = fixture(), event = f.key(f.first, 1, 'q'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.sources.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.unchanged();
  });
  it.each(['?', ' ', '\n', '\u0000'])('preserves unsupported type key %j', key => {
    const f = fixture(), event = f.key(f.first, 1, key); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.sources.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.unchanged();
  });
  it.each(['ArrowDown', 'End', 'Tab', 'entry', 'outside blur'])('starts a fresh type after %s', route => {
    const f = fixture(); startPoly(f);
    if (route === 'entry') f.enter(f.first); else if (route === 'outside blur') f.blur(f.first, {}); else f.key(f.first, 1, route, { timeStamp: 450 });
    f.sources.forEach(source => source.focus.mockClear());
    expect(f.key(f.first, 4, 'l', { timeStamp: 500 }).preventDefault).toHaveBeenCalledOnce(); expect(f.sources.every(source => source.focus.mock.calls.length === 0)).toBe(true); expect(f.dom.activeElement).toBe(f.sources[4]); f.unchanged();
  });
  it.each(['inside blur', 'unchanged repaint'])('retains a short type prefix across %s without focusing on publication', route => {
    const f = fixture(); startPoly(f);
    if (route === 'inside blur') f.blur(f.first, f.sources[1]); else f.render();
    expect(f.sources[2].focus).not.toHaveBeenCalled(); expect(f.key(f.first, 1, 'l', { timeStamp: 500 }).preventDefault).toHaveBeenCalledOnce(); expect(f.sources[2].focus).toHaveBeenCalledOnce(); f.unchanged();
  });
  it.each(['tile', 'shapes', 'selection', 'onSelect', 'onChange', 'onInvalid', 'onDelete', 'onDeleteSelected'] as const)('starts a fresh prefix for the published %s owner and retires its old handler', kind => {
    const f = fixture(); startPoly(f);
    if (kind === 'tile') f.props.tileId = 301; else if (kind === 'shapes') f.props.shapes = structuredClone(f.props.shapes); else if (kind === 'selection') f.props.selectedIds = [...f.props.selectedIds]; else f.props[kind] = vi.fn();
    const current = f.render(); expect(f.key(f.first, 1, 'l', { timeStamp: 500 }).preventDefault).not.toHaveBeenCalled();
    expect(f.key(current, 1, 'l', { timeStamp: 500 }).preventDefault).toHaveBeenCalledOnce(); expect(f.sources[2].focus).not.toHaveBeenCalled(); f.unchanged();
  });
  it.each(['background', 'unfocused', 'hidden', 'detached card', 'wrong ID', 'foreign list', 'unregistered list', 'nested field', 'modified', 'unmounted'])('refuses typed types from a %s source', kind => {
    const f = fixture(), extra: Record<string, unknown> = {};
    if (kind === 'background') f.dom.hasFocus.mockReturnValue(false); if (kind === 'hidden') f.hide(); if (kind === 'detached card') f.sources[4].isConnected = false;
    if (kind === 'wrong ID') f.sources[4].dataset.collisionShapeId = 'other'; if (kind === 'foreign list') f.list.ownerDocument = {}; if (kind === 'unregistered list') f.first.root.ref.current = null;
    if (kind === 'nested field') extra.target = {}; if (kind === 'modified') extra.ctrlKey = true; if (kind === 'unmounted') f.unmount();
    const event = f.key(f.first, 4, 'r', extra, kind !== 'unfocused'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.sources.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.unchanged();
  });
  it.each(['detached', 'disabled', 'wrong ID', 'foreign document'])('refuses an unavailable %s type destination before consumption', kind => {
    const f = fixture(); if (kind === 'detached') f.sources[0].isConnected = false; if (kind === 'disabled') f.sources[0].disabled = true; if (kind === 'wrong ID') f.sources[0].dataset.collisionShapeId = 'other'; if (kind === 'foreign document') f.sources[0].ownerDocument = {};
    const event = f.key(f.first, 4, 'r'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.sources[0].focus).not.toHaveBeenCalled(); f.unchanged();
  });
  it('allows type browsing with pending fields while preserving shapes, selection and callbacks', () => {
    const f = fixture(5, true), before = structuredClone({ shapes: f.props.shapes, selectedIds: f.props.selectedIds }); expect(f.key(f.first, 4, 'r').preventDefault).toHaveBeenCalledOnce(); expect(f.sources[0].focus).toHaveBeenCalledOnce(); expect(f.props.pending).toBe(true); expect({ shapes: f.props.shapes, selectedIds: f.props.selectedIds }).toEqual(before); f.unchanged();
  });
  it('owns a single matching type without refocusing', () => {
    const f = fixture(1), event = f.key(f.first, 0, 'r'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.sources[0].focus).not.toHaveBeenCalled(); expect(f.sources[0].scrollIntoView).not.toHaveBeenCalled(); f.unchanged();
  });
  it('names shape type search in the visible and accessible guide', () => {
    const f = fixture(); expect(f.first.root['aria-description']).toBe(guide); expect(f.first.all.find(element => element.props.className === 'collision-card-keyboard-note')?.props.children).toBe(guide); f.unchanged();
  });
});
