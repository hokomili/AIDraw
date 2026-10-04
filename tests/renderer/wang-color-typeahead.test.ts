import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WangTerrainSetEditor } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (dependencies && old?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, old.dependencies[i]))) return; hooks.effects.push(() => { old?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const names = [' Amber', 'Amethyst', 'Azure', 'Fire', 'E\u0301bène'];
const ids = [7, 12, 254, 3, 99], guide = 'Browse colors focuses the first card. Up/Down and Home/End browse cards; type a color name to find it. Tab reaches their controls.';
function fixture(count = 5, pending = false) {
  const callbacks = { onRename: vi.fn(() => true), onChangeType: vi.fn(), onChangeColor: vi.fn(() => true), onDeleteColor: vi.fn() };
  const props: Parameters<typeof WangTerrainSetEditor>[0] = { set: { id: 'land', name: 'Long named land terrain', type: 'mixed', colors: ids.slice(0, count).map((id, index) => ({ id, name: names[index], color: '#12345680', tileId: 0, probability: 1 })), tiles: [] }, pending, children: 'Signature remains adjacent', ...callbacks };
  const dom = { activeElement: {} as unknown, hasFocus: vi.fn(() => true) };
  const sources: any[] = ids.slice(0, count).map(id => { const source: any = { isConnected: true, disabled: false, ownerDocument: dom, dataset: { wangColorId: String(id) }, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; return source; });
  let queried = sources, hidden = false;
  const list: any = { isConnected: true, ownerDocument: dom, querySelectorAll: vi.fn(() => queried), closest: vi.fn(() => hidden ? {} : null), contains: (target: unknown) => sources.includes(target) };
  const entrySource: any = { isConnected: true, disabled: false, ownerDocument: dom };
  const render = () => { hooks.cursor = 0; const tree = WangTerrainSetEditor(props), all = elements(tree), root = all.find(element => element.props.className === 'wang-color-list')!, cards = all.filter(element => element.type === 'fieldset' && element.props.className === 'wang-color-card'), entry = all.find(element => element.props.className === 'wang-color-browse'); if (root.props.ref) root.props.ref.current = list; if (entry?.props.ref) entry.props.ref.current = entrySource; hooks.effects.splice(0).forEach(effect => effect()); return { tree, all, root: root.props, cards, entry: entry?.props }; };
  const key = (view: ReturnType<typeof render>, index: number, name: string, extra: Record<string, unknown> = {}, focused = true) => { if (focused) dom.activeElement = sources[index]; const event: any = { currentTarget: sources[index], target: sources[index], key: name, timeStamp: 100, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra }; view.cards[index]?.props.onKeyDown?.(event); return event; };
  const enter = (view: ReturnType<typeof render>, extra: Record<string, unknown> = {}, focused = true) => { if (focused) dom.activeElement = entrySource; view.entry?.onClick?.({ currentTarget: entrySource, ...extra }); };
  const blur = (view: ReturnType<typeof render>, relatedTarget: unknown) => view.root.onBlur?.({ currentTarget: list, relatedTarget });
  const unchanged = () => Object.values(callbacks).forEach(callback => expect(callback).not.toHaveBeenCalled());
  return { props, callbacks, dom, sources, list, entrySource, render, key, enter, blur, unchanged, hide: () => { hidden = true; }, truncate: () => { queried = sources.slice(1); }, unmount: () => hooks.values.forEach(value => value?.cleanup?.()), first: render() };
}

describe('Wang color name browsing', () => {
  const firstLetters = [
    { index: 4, key: 'a', next: 0, shift: false }, { index: 0, key: 'a', next: 1, shift: false },
    { index: 1, key: 'a', next: 2, shift: false }, { index: 2, key: 'a', next: 0, shift: false },
    { index: 3, key: 'a', next: 0, shift: false }, { index: 0, key: 'A', next: 1, shift: true },
    { index: 1, key: 'f', next: 3, shift: false }, { index: 3, key: 'F', next: 3, shift: true },
    { index: 0, key: 'é', next: 4, shift: false }, { index: 4, key: 'É', next: 4, shift: true },
  ];
  it.each(firstLetters)('$key from $index finds authored name at $next with Shift $shift', ({ index, key, next, shift }) => {
    const f = fixture(), before = structuredClone(f.props.set), event = f.key(f.first, index, key, { shiftKey: shift, timeStamp: 100 });
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(f.sources.map(source => source.focus.mock.calls.length)).toEqual(ids.map((_, at) => at === next && next !== index ? 1 : 0));
    if (next !== index) { expect(f.sources[next].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.sources[next].scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); }
    expect(f.props.set).toEqual(before); f.unchanged();
  });
  it('cycles repeated letters through all matching names in authored order', () => {
    const f = fixture();
    for (const [index, next, timeStamp] of [[4, 0, 100], [0, 1, 200], [1, 2, 300], [2, 0, 400]]) {
      const event = f.key(f.first, index, 'a', { timeStamp }); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources[next]);
    }
    expect(f.sources.map(source => source.focus.mock.calls.length)).toEqual([2, 1, 1, 0, 0]); f.unchanged();
  });
  it.each([{ suffix: 'm', next: 0 }, { suffix: 'z', next: 2 }, { suffix: 'f', next: 3 }])('extends or falls back from a prefix with $suffix to $next', ({ suffix, next }) => {
    const f = fixture(); expect(f.key(f.first, 4, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    expect(f.key(f.first, 0, suffix, { timeStamp: 200 }).preventDefault).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources[next]);
    expect(f.sources.map(source => source.focus.mock.calls.length)).toEqual(ids.map((_, at) => at === 0 || at === next ? 1 : 0)); f.unchanged();
  });
  it.each([{ timeStamp: 800, next: 2 }, { timeStamp: 801, next: 1 }, { timeStamp: 99, next: 1 }])('uses the exact prefix clock boundary at $timeStamp', ({ timeStamp, next }) => {
    const f = fixture(); expect(f.key(f.first, 0, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    const event = f.key(f.first, 1, 'z', { timeStamp }); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources[next]); expect(f.sources[2].focus.mock.calls.length).toBe(next === 2 ? 1 : 0); f.unchanged();
  });
  it('consumes a valid unmatched name character without focusing or editing', () => {
    const f = fixture(), event = f.key(f.first, 1, 'q'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.sources.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.unchanged();
  });
  it.each(['?', ' ', '\n', '\u0000'])('preserves unsupported name key %j', key => {
    const f = fixture(), event = f.key(f.first, 1, key); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.sources.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.unchanged();
  });
  it.each(['ArrowDown', 'End', 'Tab', 'entry', 'outside blur'])('starts a fresh name after %s', route => {
    const f = fixture(); expect(f.key(f.first, 4, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    if (route === 'entry') f.enter(f.first); else if (route === 'outside blur') f.blur(f.first, {}); else f.key(f.first, 0, route, { timeStamp: 150 });
    const index = route === 'ArrowDown' ? 1 : route === 'End' ? 4 : 0;
    expect(f.key(f.first, index, 'z', { timeStamp: 200 }).preventDefault).toHaveBeenCalledOnce(); expect(f.sources[2].focus).not.toHaveBeenCalled(); f.unchanged();
  });
  it.each(['inside blur', 'unchanged repaint'])('retains a short prefix across %s without focusing on publication', route => {
    const f = fixture(); expect(f.key(f.first, 4, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    if (route === 'inside blur') f.blur(f.first, f.sources[1]); else f.render();
    expect(f.sources[2].focus).not.toHaveBeenCalled(); expect(f.key(f.first, 0, 'z', { timeStamp: 200 }).preventDefault).toHaveBeenCalledOnce(); expect(f.sources[2].focus).toHaveBeenCalledOnce(); f.unchanged();
  });
  it.each(['set', 'onRename', 'onChangeType', 'onChangeColor', 'onDeleteColor'] as const)('starts a fresh prefix for the published %s owner', kind => {
    const f = fixture(); expect(f.key(f.first, 4, 'a', { timeStamp: 100 }).preventDefault).toHaveBeenCalledOnce();
    if (kind === 'set') f.props.set = { ...f.props.set, name: 'Published owner' }; else f.props[kind] = vi.fn();
    const current = f.render(); expect(f.key(current, 0, 'z', { timeStamp: 200 }).preventDefault).toHaveBeenCalledOnce(); expect(f.sources[2].focus).not.toHaveBeenCalled();
    if (kind !== 'set') expect(f.props[kind]).not.toHaveBeenCalled(); f.unchanged();
  });
  it.each(['background', 'unfocused', 'hidden', 'detached card', 'wrong ID', 'foreign list', 'unregistered list', 'nested field', 'modified', 'unmounted'])('refuses typed names from a %s source', kind => {
    const f = fixture(), extra: Record<string, unknown> = {};
    if (kind === 'background') f.dom.hasFocus.mockReturnValue(false); if (kind === 'hidden') f.hide(); if (kind === 'detached card') f.sources[4].isConnected = false;
    if (kind === 'wrong ID') f.sources[4].dataset.wangColorId = 'other'; if (kind === 'foreign list') f.list.ownerDocument = {}; if (kind === 'unregistered list') f.first.root.ref.current = null;
    if (kind === 'nested field') extra.target = {}; if (kind === 'modified') extra.ctrlKey = true; if (kind === 'unmounted') f.unmount();
    const event = f.key(f.first, 4, 'a', extra, kind !== 'unfocused'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.sources.every(source => source.focus.mock.calls.length === 0)).toBe(true); f.unchanged();
  });
  it.each(['detached', 'wrong ID', 'foreign document'])('refuses an unavailable %s name destination before consumption', kind => {
    const f = fixture(); if (kind === 'detached') f.sources[0].isConnected = false; if (kind === 'wrong ID') f.sources[0].dataset.wangColorId = 'other'; if (kind === 'foreign document') f.sources[0].ownerDocument = {};
    const event = f.key(f.first, 4, 'a'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.sources[0].focus).not.toHaveBeenCalled(); f.unchanged();
  });
  it('allows name browsing with pending fields and preserves their drafts and callbacks', () => {
    const f = fixture(5, true), before = structuredClone(f.props.set); expect(f.key(f.first, 4, 'a').preventDefault).toHaveBeenCalledOnce(); expect(f.sources[0].focus).toHaveBeenCalledOnce(); expect(f.props.pending).toBe(true); expect(f.props.set).toEqual(before); f.unchanged();
  });
  it('owns a single matching color name without refocusing', () => {
    const f = fixture(1), event = f.key(f.first, 0, 'a'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.sources[0].focus).not.toHaveBeenCalled(); expect(f.sources[0].scrollIntoView).not.toHaveBeenCalled(); f.unchanged();
  });
  it('names color search in the visible and accessible guide', () => {
    const f = fixture(); expect(f.first.root['aria-description']).toBe(guide); expect(f.first.all.find(element => element.props.className === 'wang-color-keyboard-note')?.props.children).toBe(guide); f.unchanged();
  });
});
