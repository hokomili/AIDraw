import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WangTerrainSetList } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const parentSubject = process.env.AIDRAW_WANG_KEYBOARD_SUBJECT === 'parent';

function fixture() {
  const onSelect = vi.fn(), sets = ['Brick', 'Berry', 'Sand'].map(name => ({ id: name.toLowerCase(), name, type: 'mixed' as const, colors: [], tiles: [] }));
  const props: Parameters<typeof WangTerrainSetList>[0] = { sets, activeSetId: 'berry', onSelect };
  const dom = { activeElement: {} as unknown, hasFocus: vi.fn(() => true) };
  const sources = sets.map(set => { const source: any = { isConnected: true, disabled: false, ownerDocument: dom, dataset: { wangSetId: set.id }, scrollIntoView: vi.fn() }; source.focus = vi.fn(() => { dom.activeElement = source; }); return source; });
  let hidden = false;
  const list: any = { isConnected: true, ownerDocument: dom, closest: vi.fn(() => hidden ? {} : null), querySelectorAll: () => sources, contains: (source: unknown) => sources.includes(source) };
  const render = () => { hooks.cursor = 0; const tree = WangTerrainSetList(props), rows = elements(tree).filter(element => element.type === 'button'); tree.props.ref.current = list; hooks.effects.splice(0).forEach(effect => effect()); return rows; };
  const deliver = (rows: ReturnType<typeof render>, index: number, key: string, extra: Record<string, unknown> = {}) => {
    const event: any = { currentTarget: sources[index], target: sources[index], key, timeStamp: 1000, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra };
    rows[index].props.onKeyDown(event); return event;
  };
  dom.activeElement = sources[0];
  return { props, dom, list, sources, render, deliver, hide: () => { hidden = true; }, show: () => { hidden = false; }, rows: render(), onSelect };
}

describe('Wang set keyboard focus ownership', () => {
  const refusals = ['background window', 'focus outside the list', 'focus on another row', 'nested target', 'hidden list ancestor', 'foreign list document'] as const;
  for (const key of ['ArrowDown', 'End', 'b']) it.each(refusals)(`${key} refuses %s without consuming input or moving focus`, reason => {
    const f = fixture(), before = structuredClone(f.props.sets), extra: Record<string, unknown> = {};
    if (reason === 'background window') f.dom.hasFocus.mockReturnValue(false);
    if (reason === 'focus outside the list') f.dom.activeElement = {};
    if (reason === 'focus on another row') f.dom.activeElement = f.sources[2];
    if (reason === 'nested target') extra.target = { parentElement: f.sources[0] };
    if (reason === 'hidden list ancestor') f.hide();
    if (reason === 'foreign list document') f.list.ownerDocument = {};
    const event = f.deliver(f.rows, 0, key, extra), destination = key === 'End' ? 2 : 1;
    expect(event.preventDefault.mock.calls.length).toBe(parentSubject ? 1 : 0);
    expect(event.stopPropagation.mock.calls.length).toBe(parentSubject ? 1 : 0);
    expect(f.sources[destination].focus.mock.calls.length).toBe(parentSubject ? 1 : 0);
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.props.sets).toEqual(before);
  });
  it.each(['End', 's'])('refuses the foreign-document destination for %s', key => {
    const f = fixture(); f.sources[2].ownerDocument = {};
    const event = f.deliver(f.rows, 0, key);
    expect(event.preventDefault.mock.calls.length).toBe(parentSubject ? 1 : 0);
    expect(event.stopPropagation.mock.calls.length).toBe(parentSubject ? 1 : 0);
    expect(f.sources[2].focus.mock.calls.length).toBe(parentSubject ? 1 : 0);
    expect(f.onSelect).not.toHaveBeenCalled();
  });
  it.each(['background window', 'focus outside the list', 'hidden list ancestor'])('preserves a live typeahead prefix while rejecting %s', reason => {
    const f = fixture(); f.dom.activeElement = f.sources[2]; f.deliver(f.rows, 2, 'b', { timeStamp: 1000 });
    // Focus the source before deliberate delivery; a refused key must not extend 'b'.
    f.dom.activeElement = f.sources[0]; f.sources.forEach(source => source.focus.mockClear());
    if (reason === 'background window') f.dom.hasFocus.mockReturnValue(false);
    if (reason === 'focus outside the list') f.dom.activeElement = {};
    if (reason === 'hidden list ancestor') f.hide();
    f.deliver(f.rows, 0, 'e', { timeStamp: 1050 });
    f.dom.hasFocus.mockReturnValue(true); f.dom.activeElement = f.sources[0]; f.show(); f.sources.forEach(source => source.focus.mockClear());
    const next = f.deliver(f.rows, 0, 'r', { timeStamp: 1100 });
    expect(next.preventDefault).toHaveBeenCalledOnce();
    expect(f.sources[0].focus.mock.calls.length).toBe(0);
    expect(f.sources[1].focus.mock.calls.length).toBe(parentSubject ? 1 : 0);
    expect(f.onSelect).not.toHaveBeenCalled();
  });
  it.each(['ArrowDown', 'End', 'b', 'z'])('admits focused current %s without selecting', key => {
    const f = fixture(), before = structuredClone(f.props.sets), event = f.deliver(f.rows, 0, key);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(f.sources.map(source => source.focus.mock.calls.length)).toEqual(key === 'z' ? [0, 0, 0] : key === 'End' ? [0, 0, 1] : [0, 1, 0]);
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.props.sets).toEqual(before);
  });
  it.each(['Tab', 'Enter', ' ', 'ArrowLeft'])('preserves native focused %j', key => {
    const f = fixture(), event = f.deliver(f.rows, 0, key);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(f.sources.every(source => source.focus.mock.calls.length === 0)).toBe(true); expect(f.onSelect).not.toHaveBeenCalled();
  });
});
