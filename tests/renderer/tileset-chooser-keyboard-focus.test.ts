import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser, type TilesetTileChooserProps } from '../../src/renderer/components/TilesetTileChooser';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (value: unknown) => ({ current: value }), useLayoutEffect: () => undefined }));
const parentSubject = process.env.AIDRAW_TILE_CHOOSER_FOCUS_SUBJECT === 'parent';
const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'] as const;
const destinations = { ArrowLeft: 2, ArrowRight: 4, ArrowUp: 0, ArrowDown: 6, Home: 0, End: 6 } as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(sourceKind: TilesetTileChooserProps['sourceKind']) {
  const tileIds = Object.freeze(sourceKind === 'atlas' ? [0, 1, 2, 3, 4, 5, 6] : [0, 3, 9, 12, 19, 28, 30]);
  const selected = { tileId: tileIds[3] }, body = {}, otherControl = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) };
  const onSelect = vi.fn((tileId: number) => { selected.tileId = tileId; return true; });
  const props: TilesetTileChooserProps = { sourceKind, tileIds, selectedTileId: tileIds[3], onSelect }, tree = TilesetTileChooser(props) as ReactElement<any>;
  let nodes: any[] = []; const grid = { querySelectorAll: () => nodes };
  nodes = elements(tree).filter(element => element.type === 'button').map((element, index) => {
    const node: any = { isConnected: true, ownerDocument: dom, closest: () => grid, props: element.props, offsetTop: Math.floor(index / 3) * 40, focus: vi.fn(), scrollIntoView: vi.fn() };
    node.focus.mockImplementation(() => { dom.activeElement = node; }); return node;
  });
  tree.props.ref.current = grid; dom.activeElement = nodes[3];
  const event = (key: typeof keys[number]) => { const value: any = { key, currentTarget: nodes[3], target: nodes[3], defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }; value.preventDefault.mockImplementation(() => { value.defaultPrevented = true; }); return value; };
  return { props, selected, onSelect, nodes, dom, otherControl, event };
}

describe('tileset chooser keyboard focus ownership', () => {
  for (const sourceKind of ['atlas', 'image-collection'] as const) for (const key of keys) {
    it.each(['background document', 'another control', 'document body'] as const)(`refuses ${sourceKind} ${key} after %s takes focus ownership`, owner => {
      const f = fixture(sourceKind), event = f.event(key), next = destinations[key], before = { ...f.selected };
      if (owner === 'background document') f.dom.hasFocus.mockReturnValue(false); else f.dom.activeElement = owner === 'another control' ? f.otherControl : f.dom.body;
      const active = f.dom.activeElement; expect(f.nodes[3].props.onKeyDown(event)).toBeUndefined();
      expect(f.onSelect.mock.calls).toEqual(parentSubject ? [[f.props.tileIds[next]]] : []); expect(f.selected).toEqual(parentSubject ? { tileId: f.props.tileIds[next] } : before);
      expect(event.preventDefault.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(event.stopPropagation.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(event.defaultPrevented).toBe(parentSubject);
      expect(f.dom.activeElement).toBe(parentSubject ? f.nodes[next] : active);
      f.nodes.forEach((node, index) => { expect(node.focus.mock.calls).toEqual(parentSubject && index === next ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(parentSubject && index === next ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
      expect(f.props.selectedTileId).toBe(f.props.tileIds[3]);
    });
    it(`keeps foreground focused ${sourceKind} ${key} navigation exact`, () => {
      const f = fixture(sourceKind), event = f.event(key), next = destinations[key], before = [...f.props.tileIds];
      expect(f.nodes[3].props.onKeyDown(event)).toBeUndefined(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(before[next]); expect(f.selected).toEqual({ tileId: before[next] });
      expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.nodes[next]);
      expect(f.nodes[next].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.nodes[next].scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
      expect(f.props.tileIds).toEqual(before); expect(f.props.selectedTileId).toBe(before[3]); expect(f.nodes.map(node => node.props.tabIndex)).toEqual([-1, -1, -1, 0, -1, -1, -1]);
    });
  }
});
