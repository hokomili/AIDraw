import { createPixelDocument, createPixelTileset, type WangSet } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WangTerrainSetList } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return;
    hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; });
  },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; });
const parentSubject = process.env.AIDRAW_WANG_SET_NATIVE_FOCUS_SUBJECT === 'parent';
const types = ['edge', 'corner', 'mixed'] as const;
const routes = ['row to row', 'row to row with surviving memory', 'row to empty'] as const;
const owners = ['background document', 'another control', 'document body'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture(type: WangSet['type'], route: typeof routes[number]) {
  const document = createPixelDocument('sprite', 'Wang focus memory'), tileset = createPixelTileset('Wang source', document.activeAssetId, 16, 16, 3, 1);
  const ids = ['land/1022', 'water/300', 'road/47'];
  const sets: WangSet[] = ids.map((id, index): WangSet => ({ id, name: ['Land', 'Water', 'Road'][index], type, colors: [{ id: 17, name: 'Authored color', color: '#123456', tileId: index, probability: 1 }], tiles: [{ tileId: index, wangId: type === 'edge' ? [17, 0, 17, 0, 17, 0, 17, 0] : type === 'corner' ? [0, 17, 0, 17, 0, 17, 0, 17] : [17, 17, 17, 17, 17, 17, 17, 17] }] }));
  tileset.wangSets = sets; document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id);
  const props: Parameters<typeof WangTerrainSetList>[0] = { sets, activeSetId: ids[2], onSelect: vi.fn() };
  const body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) };
  const node = (id: string) => ({ isConnected: true, disabled: false, dataset: { wangSetId: id }, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() });
  const sources = new Map(ids.map(id => [id, node(id)])); let buttons: ReturnType<typeof node>[] = [], view: any;
  const list = { isConnected: true, ownerDocument: dom, querySelectorAll: () => buttons, contains: (source: unknown) => buttons.includes(source as ReturnType<typeof node>), closest: () => null, focus: vi.fn(), scrollIntoView: vi.fn() };
  list.focus.mockImplementation(() => { dom.activeElement = list; });
  sources.forEach(source => source.focus.mockImplementation(() => { dom.activeElement = source; view.onFocus({ currentTarget: list, target: source }); }));
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const tree = WangTerrainSetList(props) as ReactElement<any>; tree.props.ref.current = list; view = tree.props;
    buttons = elements(tree).filter(child => child.type === 'button').map(child => sources.get(child.props['data-wang-set-id'])!);
    hooks.effects.splice(0).forEach(effect => effect()); return tree;
  };
  render();
  if (route === 'row to row with surviving memory') { sources.get(ids[0])!.focus(); sources.get(ids[0])!.focus.mockClear(); }
  const source = sources.get(ids[2])!, nodes = [...sources.values(), list];
  const data = () => ({ sets: props.sets, activeSetId: props.activeSetId });
  const focus = () => view.onFocus({ currentTarget: list, target: source });
  const retire = () => {
    source.isConnected = false; props.sets = route === 'row to empty' ? [] : sets.slice(0, 2); props.activeSetId = ids[0];
    dom.hasFocus.mockReturnValue(true); dom.activeElement = body; const expected = structuredClone(data()), tree = render(); return { expected, target: route === 'row to empty' ? list : sources.get(ids[0])!, tree };
  };
  return { document, props, dom, body, other, source, nodes, data, focus, retire, render };
}
function verify(f: ReturnType<typeof fixture>, recover: boolean, result: ReturnType<ReturnType<typeof fixture>['retire']>) {
  expect(result.target.focus.mock.calls).toEqual(recover ? [[{ preventScroll: true }]] : []); expect(result.target.scrollIntoView.mock.calls).toEqual(recover ? [[{ block: 'nearest', inline: 'nearest' }]] : []);
  expect(f.dom.activeElement).toBe(recover ? result.target : f.body); expect(f.data()).toEqual(result.expected); expect(f.props.onSelect).not.toHaveBeenCalled();
  expect(f.nodes.filter(node => node !== result.target).every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
  if (f.props.sets.length === 0) { expect(result.tree.props.tabIndex).toBe(-1); expect(elements(result.tree).find(child => child.props.role === 'status')?.props.children).toBe('No Wang terrain sets.'); }
  const calls = result.target.focus.mock.calls.length, scrolls = result.target.scrollIntoView.mock.calls.length;
  f.dom.activeElement = f.body; f.props.sets = [...f.props.sets]; f.render(); expect(result.target.focus).toHaveBeenCalledTimes(calls); expect(result.target.scrollIntoView).toHaveBeenCalledTimes(scrolls); expect(f.data()).toEqual(result.expected);
}
describe('Wang set native focus memory ownership', () => {
  for (const type of types) for (const route of routes) {
    it.each(owners)('refuses late ' + type + ' ' + route + ' focus with %s ownership', owner => {
      const f = fixture(type, route), before = structuredClone(f.data()), document = structuredClone(f.document);
      if (owner === 'background document') { f.dom.activeElement = f.source; f.dom.hasFocus.mockReturnValue(false); } else f.dom.activeElement = owner === 'another control' ? f.other : f.body;
      const active = f.dom.activeElement; expect(f.focus()).toBeUndefined(); expect(f.dom.activeElement).toBe(active); expect(f.data()).toEqual(before); expect(f.document).toEqual(document);
      verify(f, parentSubject && owner === 'background document', f.retire()); expect(f.document).toEqual(document);
    });
    it('keeps current foreground ' + type + ' ' + route + ' focus', () => {
      const f = fixture(type, route), before = structuredClone(f.data()), document = structuredClone(f.document); f.dom.activeElement = f.source;
      expect(f.focus()).toBeUndefined(); expect(f.data()).toEqual(before); expect(f.document).toEqual(document); verify(f, true, f.retire()); expect(f.document).toEqual(document);
    });
  }
});
