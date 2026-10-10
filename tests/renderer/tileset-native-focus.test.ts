import { createPixelDocument, createPixelTileset, type TileDefinition } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser, type TilesetTileChooserProps } from '../../src/renderer/components/TilesetTileChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_TILESET_NATIVE_FOCUS_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const;
const routes = ['grid to grid', 'grid to grid with surviving memory', 'grid to empty', 'empty to grid'] as const;
const owners = ['background document', 'another control', 'document body'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture(sourceKind: typeof kinds[number], route: typeof routes[number]) {
  const document = createPixelDocument('sprite', 'Tileset native focus'), tileset = createPixelTileset('Focus tiles', document.activeAssetId, 16, 16, 3, 1);
  const ids = sourceKind === 'atlas' ? [0, 1, 2] : [0, 300, 1022];
  const tiles: TileDefinition[] = ids.map((id, index) => ({ id, sourceX: index * 16, sourceY: 0, probability: 1, animation: [], collisions: [], properties: {}, ...(sourceKind === 'image-collection' ? { imageAssetId: document.activeAssetId } : {}) }));
  tileset.tiles = Object.fromEntries(tiles.map(tile => [tile.id, tile])); if (sourceKind === 'image-collection') { delete tileset.spriteAssetId; tileset.rows = 0; }
  document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id);
  const body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const props: TilesetTileChooserProps = { sourceKind, tileIds: route === 'empty to grid' ? [] : ids, selectedTileId: ids[2], onSelect: vi.fn() };
  const node = () => ({ isConnected: true, ownerDocument: dom, props: undefined as any, focus: vi.fn(), scrollIntoView: vi.fn() });
  const sources = new Map(ids.map(id => [id, node()])), empty = node(); let buttons: ReturnType<typeof node>[] = [], previousRef: { current: unknown } | undefined, view: any;
  const nodes = [...sources.values(), empty]; nodes.forEach(source => source.focus.mockImplementation(() => { dom.activeElement = source; }));
  const grid = { querySelectorAll: () => buttons, querySelector: () => buttons.find(source => source.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const element = TilesetTileChooser(props) as ReactElement<any>;
    if (previousRef) previousRef.current = null; previousRef = element.props.ref; if (previousRef) previousRef.current = props.tileIds.length ? grid : empty;
    buttons = elements(element).filter(child => child.type === 'button').map(child => { const source = sources.get(child.props['data-tile-id'])!; source.props = child.props; return source; });
    view = element.props; hooks.effects.splice(0).forEach(effect => effect()); return view;
  };
  render();
  if (route === 'grid to grid with surviving memory') { dom.activeElement = sources.get(ids[0]); view.onFocus({ target: sources.get(ids[0]), currentTarget: grid }); }
  const source = route === 'empty to grid' ? empty : sources.get(ids[2])!;
  const focus = () => view.onFocus({ target: source, currentTarget: route === 'empty to grid' ? empty : grid });
  const data = () => ({ sourceKind: props.sourceKind, tileIds: props.tileIds, selectedTileId: props.selectedTileId });
  const retire = () => {
    source.isConnected = false; props.tileIds = route === 'grid to empty' ? [] : route === 'empty to grid' ? [...ids] : ids.slice(0, 2); props.selectedTileId = props.tileIds[0] ?? 0;
    dom.hasFocus.mockReturnValue(true); dom.activeElement = body; const expected = structuredClone(data()); render(); return { expected, target: route === 'grid to empty' ? empty : sources.get(ids[0])! };
  };
  return { props, document, dom, body, other, source, nodes, focus, data, retire, render };
}
function verify(f: ReturnType<typeof fixture>, recover: boolean, result: ReturnType<ReturnType<typeof fixture>['retire']>) {
  expect(result.target.focus.mock.calls).toEqual(recover ? [[{ preventScroll: true }]] : []); expect(result.target.scrollIntoView.mock.calls).toEqual(recover ? [[{ block: 'nearest', inline: 'nearest' }]] : []);
  expect(f.dom.activeElement).toBe(recover ? result.target : f.body); expect(f.data()).toEqual(result.expected); expect(f.props.onSelect).not.toHaveBeenCalled();
  expect(f.nodes.filter(node => node !== result.target).every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
  f.dom.activeElement = f.body; f.props.tileIds = [...f.props.tileIds]; f.render(); expect(result.target.focus).toHaveBeenCalledTimes(recover ? 1 : 0); expect(result.target.scrollIntoView).toHaveBeenCalledTimes(recover ? 1 : 0); expect(f.data()).toEqual(result.expected);
}
describe('tileset native focus memory ownership', () => {
  for (const kind of kinds) for (const route of routes) {
    it.each(owners)('refuses late ' + kind + ' ' + route + ' focus with %s ownership', owner => {
      const f = fixture(kind, route), before = structuredClone(f.data()), document = structuredClone(f.document);
      if (owner === 'background document') { f.dom.activeElement = f.source; f.dom.hasFocus.mockReturnValue(false); } else f.dom.activeElement = owner === 'another control' ? f.other : f.body;
      const active = f.dom.activeElement; expect(f.focus()).toBeUndefined(); expect(f.dom.activeElement).toBe(active); expect(f.data()).toEqual(before); expect(f.document).toEqual(document);
      verify(f, parentSubject && owner === 'background document', f.retire()); expect(f.document).toEqual(document);
    });
    it('keeps current foreground ' + kind + ' ' + route + ' focus', () => {
      const f = fixture(kind, route), before = structuredClone(f.data()), document = structuredClone(f.document); f.dom.activeElement = f.source;
      expect(f.focus()).toBeUndefined(); expect(f.data()).toEqual(before); expect(f.document).toEqual(document); verify(f, true, f.retire()); expect(f.document).toEqual(document);
    });
  }
});
