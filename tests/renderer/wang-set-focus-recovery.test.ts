import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WangTerrainSetList } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; hooks.effects.push(() => { previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; });
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const ids = ['land', 'water', 'road'];
function fixture(selected: string | undefined = 'land') {
  const props: Parameters<typeof WangTerrainSetList>[0] = { sets: ids.map((id, index) => ({ id, name: ['Land', 'Water', 'Road'][index], type: 'mixed', colors: [], tiles: [] })), activeSetId: selected, onSelect: vi.fn() };
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) };
  const sources = new Map<string, any>(); let buttons: any[] = [], currentRoot: any;
  const list: any = { isConnected: true, ownerDocument: dom, querySelectorAll: () => buttons.map(button => button.source), contains: (source: any) => buttons.some(button => button.source === source), scrollIntoView: vi.fn() };
  list.focus = vi.fn(() => { dom.activeElement = list; currentRoot?.onFocus?.({ currentTarget: list, target: list }); });
  const render = (configure?: (view: any) => void) => {
    hooks.cursor = 0; const tree = WangTerrainSetList(props), all = elements(tree); currentRoot = tree.props;
    if (tree.props.ref) tree.props.ref.current = list;
    for (const [id, source] of sources) if (!props.sets.some(set => set.id === id)) source.isConnected = false;
    buttons = all.filter(element => element.type === 'button').map((button, index) => {
      const id = props.sets[index].id; let source = sources.get(id);
      if (!source) {
        source = { isConnected: true, disabled: false, dataset: { wangSetId: id }, ownerDocument: dom, scrollIntoView: vi.fn() };
        source.focus = vi.fn(() => { dom.activeElement = source; currentRoot?.onFocus?.({ currentTarget: list, target: source }); }); sources.set(id, source);
      }
      source.props = button.props; return { id, source, props: button.props };
    });
    const view = { root: tree.props, list, buttons: [...buttons], all }; configure?.(view);
    hooks.effects.splice(0).forEach(effect => effect()); return view;
  };
  const focus = (id: string) => { sources.get(id).focus(); sources.forEach(source => { source.focus.mockClear(); source.scrollIntoView.mockClear(); }); list.focus.mockClear(); list.scrollIntoView.mockClear(); };
  const blur = (view: ReturnType<typeof render>, id: string, relatedTarget: unknown = {}) => view.root.onBlur?.({ currentTarget: list, target: sources.get(id), relatedTarget });
  const remove = (id: string) => { props.sets = props.sets.filter(set => set.id !== id); dom.activeElement = body; };
  return { props, dom, body, sources, list, render, focus, blur, remove, first: render() };
}

describe('Wang terrain removed focus recovery', () => {
  const destinations = [
    { removed: 'land', selected: 'land', target: 'water' }, { removed: 'land', selected: 'water', target: 'water' }, { removed: 'land', selected: 'missing', target: 'water' }, { removed: 'land', selected: undefined, target: 'water' },
    { removed: 'water', selected: 'land', target: 'land' }, { removed: 'water', selected: 'water', target: 'land' }, { removed: 'water', selected: 'missing', target: 'land' }, { removed: 'water', selected: undefined, target: 'land' },
    { removed: 'road', selected: 'land', target: 'land' }, { removed: 'road', selected: 'water', target: 'water' }, { removed: 'road', selected: 'missing', target: 'land' }, { removed: 'road', selected: undefined, target: 'land' },
  ];
  it.each(destinations)('recovers removed $removed with selection $selected to exact $target without selecting', ({ removed, selected, target }) => { const f = fixture(); f.focus(removed); f.remove(removed); f.props.activeSetId = selected; const before = structuredClone(f.props.sets), current = f.render(); expect(f.sources.get(target).focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.sources.get(target).scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' }); expect(f.dom.activeElement).toBe(f.sources.get(target)); expect(current.buttons.map(button => button.props['aria-pressed'])).toEqual(current.buttons.map(button => button.id === selected)); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.sets).toEqual(before); });
  it.each(ids)('recovers removed last visible %s to the named empty group', removed => { const f = fixture(); f.focus(removed); f.props.sets = []; f.dom.activeElement = f.body; const current = f.render(); expect(f.list.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.list.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' }); expect(f.dom.activeElement).toBe(f.list); expect(current.root.tabIndex).toBe(-1); expect(current.root['aria-label']).toBe('Wang terrain sets'); expect(current.all.find(element => element.props.role === 'status')?.props.children).toBe('No Wang terrain sets.'); expect(current.buttons).toEqual([]); expect(f.props.onSelect).not.toHaveBeenCalled(); });
  it.each(ids)('keeps connected focused %s through metadata and selection refresh without refocusing', id => { const f = fixture(); f.focus(id); f.props.sets = f.props.sets.map(set => ({ ...set, name: set.name + ' refreshed' })); f.props.activeSetId = 'water'; f.render(); expect(f.sources.get(id).focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.sources.get(id)); expect(f.props.onSelect).not.toHaveBeenCalled(); });
  it.each(ids)('does not reclaim an unrecorded removed %s', id => { const f = fixture(); f.dom.activeElement = f.sources.get(id); f.remove(id); f.render(); expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); expect(f.list.focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); });
  it.each(ids)('honors explicit connected blur before removing %s', id => { const f = fixture(); f.focus(id); f.blur(f.first, id); f.remove(id); f.render(); expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); expect(f.list.focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); });
  it.each(['unfocused window', 'another control', 'another current row', 'other document'] as const)('retires recovery while focus belongs to %s and does not retry later', mode => { const f = fixture(); f.focus('road'); f.remove('road'); if (mode === 'unfocused window') f.dom.hasFocus.mockReturnValue(false); else f.dom.activeElement = mode === 'another current row' ? f.sources.get('water') : {}; if (mode === 'other document') f.list.ownerDocument = {}; f.render(); expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); f.dom.hasFocus.mockReturnValue(true); f.dom.activeElement = f.body; f.list.ownerDocument = f.dom; f.props.sets = f.props.sets.map(set => ({ ...set })); f.render(); expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); expect(f.list.focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); });
  it.each(['detached list', 'foreign list document', 'no connected current row'] as const)('refuses an unavailable destination: %s', mode => { const f = fixture(); f.focus('road'); f.remove('road'); f.render(view => { if (mode === 'detached list') f.list.isConnected = false; if (mode === 'foreign list document') f.list.ownerDocument = {}; if (mode === 'no connected current row') view.buttons.forEach((button: any) => { button.source.isConnected = false; }); }); expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); expect(f.list.focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); });
  it.each(['foreign source', 'unfocused source'] as const)('does not record a %s focus delivery', mode => { const f = fixture(), source = f.sources.get('road'); f.dom.activeElement = mode === 'foreign source' ? source : {}; f.first.root.onFocus?.({ currentTarget: f.list, target: mode === 'foreign source' ? { ...source } : source }); f.remove('road'); f.render(); expect([...f.sources.values()].every(node => node.focus.mock.calls.length === 0)).toBe(true); expect(f.props.onSelect).not.toHaveBeenCalled(); });
  it.each(['selected disabled', 'all disabled'] as const)('uses only current available destinations when %s', mode => { const f = fixture('water'); f.focus('road'); f.remove('road'); f.render(view => { view.buttons.find((button: any) => button.id === 'water').source.disabled = true; if (mode === 'all disabled') view.buttons.forEach((button: any) => { button.source.disabled = true; }); }); expect(f.sources.get('water').focus).not.toHaveBeenCalled(); expect(f.sources.get('land').focus.mock.calls.length).toBe(mode === 'selected disabled' ? 1 : 0); expect(f.list.focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); });
  it('names the empty group without adding a native Tab stop or changing data', () => { const f = fixture(); f.props.sets = []; const current = f.render(); expect(current.root.tabIndex).toBe(-1); expect(current.all.find(element => element.props.role === 'status')?.props.children).toBe('No Wang terrain sets.'); expect(current.buttons).toEqual([]); expect(f.props.onSelect).not.toHaveBeenCalled(); });
});
