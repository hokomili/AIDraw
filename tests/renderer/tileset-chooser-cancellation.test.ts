import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser, type TilesetTileChooserProps } from '../../src/renderer/components/TilesetTileChooser';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (value: unknown) => ({ current: value }), useLayoutEffect: () => undefined }));
const parentSubject = process.env.AIDRAW_TILE_CHOOSER_CANCEL_SUBJECT === 'parent';
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(sourceKind: TilesetTileChooserProps['sourceKind']) {
  const tileIds = Object.freeze(sourceKind === 'atlas' ? [0, 1, 2] : [0, 300, 1022]), reads: string[] = [];
  const selected = { tileId: tileIds[1] }; const replies = [true, undefined, Promise.resolve(false)];
  const onSelect = vi.fn((tileId: number) => { selected.tileId = tileId; return replies[tileIds.indexOf(tileId)]; });
  const props: TilesetTileChooserProps = { sourceKind, tileIds, selectedTileId: tileIds[1], onSelect };
  const tree = TilesetTileChooser(props) as ReactElement<any>, buttons = elements(tree).filter(element => element.type === 'button');
  const sources = buttons.map(() => ({ get isConnected() { reads.push('isConnected'); return true; } }));
  tree.props.ref.current = { querySelectorAll: () => { reads.push('querySelectorAll'); return sources; } };
  const event = (index: number, canceled: boolean) => ({ defaultPrevented: canceled, get currentTarget() { reads.push('currentTarget'); return sources[index]; }, get target() { throw new Error('Tile activation must use currentTarget'); }, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  return { props, selected, onSelect, reads, buttons, event };
}

describe('tileset chooser activation cancellation', () => {
  for (const sourceKind of ['atlas', 'image-collection'] as const) {
    for (const index of [0, 1, 2]) {
      it(`refuses earlier-canceled ${sourceKind} activation at displayed index ${index}`, () => {
        const f = fixture(sourceKind), event = f.event(index, true), before = { ...f.selected };
        expect(f.buttons[index].props.onClick(event)).toBeUndefined();
        expect(f.onSelect.mock.calls).toEqual(parentSubject ? [[f.props.tileIds[index]]] : []);
        expect(f.selected).toEqual(parentSubject ? { tileId: f.props.tileIds[index] } : before);
        expect(f.reads).toEqual(parentSubject ? ['currentTarget', 'isConnected', 'querySelectorAll'] : []);
        expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
      });
      it(`keeps ordinary ${sourceKind} activation at displayed index ${index} exact`, () => {
        const f = fixture(sourceKind), event = f.event(index, false), ids = [...f.props.tileIds];
        expect(f.buttons[index].props.onClick(event)).toBeUndefined(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(ids[index]); expect(f.selected).toEqual({ tileId: ids[index] });
        expect(f.props.tileIds).toEqual(ids); expect(f.props.selectedTileId).toBe(ids[1]); expect(f.reads).toEqual(['currentTarget', 'isConnected', 'querySelectorAll']);
        expect(f.buttons[index].props.type).toBe('button'); expect(f.buttons[index].props['data-tile-id']).toBe(ids[index]); expect(f.buttons[index].props.tabIndex).toBe(index === 1 ? 0 : -1);
        expect(f.buttons[index].props['aria-label']).toBe(`${sourceKind} tile ID ${ids[index]}, ${index === 1 ? 'selected' : 'not selected'}`); expect(f.buttons[index].props['aria-pressed']).toBe(index === 1);
        expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
      });
    }
    it(`checks ${sourceKind} cancellation before any currentTarget access`, () => {
      const f = fixture(sourceKind), deliver = () => f.buttons[1].props.onClick({ defaultPrevented: true, get currentTarget() { throw new Error('Canceled source accessed'); } });
      if (parentSubject) expect(deliver).toThrow('Canceled source accessed'); else expect(deliver).not.toThrow();
      expect(f.onSelect).not.toHaveBeenCalled(); expect(f.selected).toEqual({ tileId: f.props.tileIds[1] }); expect(f.reads).toEqual([]);
    });
  }
});
