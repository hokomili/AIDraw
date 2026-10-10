import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PaletteControls, PaletteSwatch, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (value: unknown) => ({ current: value }), useLayoutEffect: () => undefined }));
const parentSubject = process.env.AIDRAW_PALETTE_FOCUS_SUBJECT === 'parent';
const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'] as const;
const destinations = { ArrowLeft: 4, ArrowRight: 6, ArrowUp: 1, ArrowDown: 9, Home: 0, End: 9 } as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture() {
  const colors = ['#00000000', '#11223380', '#223344ff', '#334455', '#44556680', '#556677', '#66778880', '#778899', '#8899aa80', '#99aabb'];
  const palette = Object.freeze(colors.map((color, index) => Object.freeze({ id: `focus-entry-${index}`, name: `Color ${index}`, color }))), selected = { index: 5, color: colors[5] }, noop = () => undefined;
  const onSelect = vi.fn((index: number, color: string) => { selected.index = index; selected.color = color; });
  const props: PaletteControlsProps = { palette, selectedIndex: 5, importMode: 'replace-slots', replacementIndex: 0, selectedUsage: 0, hasCustomOverride: false, onImportModeChange: noop, onImport: noop, onExportJson: noop, onExportGpl: noop, onSelect, onColorChange: noop, onPrevious: noop, onNext: noop, onMoveEarlier: noop, onMoveLater: noop, onAdd: noop, onDeleteUnused: noop, onReplacementChange: noop, onReplaceAndDelete: noop };
  const tree = PaletteControls(props), body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) };
  let buttons: any[] = []; const grid = { querySelectorAll: () => buttons };
  buttons = elements(tree).filter(element => element.type === PaletteSwatch).map((element, index) => {
    const button = PaletteSwatch(element.props as Parameters<typeof PaletteSwatch>[0]) as ReactElement<any>;
    const node: any = { isConnected: true, ownerDocument: dom, closest: () => grid, offsetTop: Math.floor(index / 4) * 40, props: button.props, focus: vi.fn(), scrollIntoView: vi.fn() };
    node.focus.mockImplementation(() => { dom.activeElement = node; }); return node;
  });
  elements(tree).find(element => element.props.className === 'palette-grid')!.props.ref.current = grid; dom.activeElement = buttons[5];
  const event = (key: typeof keys[number]) => { const value: any = { key, currentTarget: buttons[5], target: buttons[5], defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }; value.preventDefault.mockImplementation(() => { value.defaultPrevented = true; }); return value; };
  return { props, selected, onSelect, buttons, dom, other, event };
}

describe('palette keyboard focus ownership', () => {
  for (const key of keys) {
    it.each(['background document', 'another control', 'document body'] as const)(`refuses ${key} after %s takes focus ownership`, owner => {
      const f = fixture(), next = destinations[key], before = { ...f.selected }, palette = structuredClone(f.props.palette);
      if (owner === 'background document') f.dom.hasFocus.mockReturnValue(false); else f.dom.activeElement = owner === 'another control' ? f.other : f.dom.body;
      const active = f.dom.activeElement, event = f.event(key); expect(f.buttons[5].props.onKeyDown(event)).toBeUndefined();
      expect(f.onSelect.mock.calls).toEqual(parentSubject ? [[next, f.props.palette[next].color]] : []); expect(f.selected).toEqual(parentSubject ? { index: next, color: f.props.palette[next].color } : before);
      expect(event.preventDefault.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(event.stopPropagation.mock.calls).toHaveLength(parentSubject ? 1 : 0); expect(event.defaultPrevented).toBe(parentSubject); expect(f.dom.activeElement).toBe(parentSubject ? f.buttons[next] : active);
      f.buttons.forEach((node, index) => { expect(node.focus.mock.calls).toEqual(parentSubject && index === next ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(parentSubject && index === next ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
      expect(f.props.palette).toEqual(palette); expect(f.props.selectedIndex).toBe(5); expect(f.buttons.map(node => node.props.tabIndex)).toEqual([-1, -1, -1, -1, -1, 0, -1, -1, -1, -1]);
    });
    it(`keeps foreground focused ${key} selection and RGBA routing exact`, () => {
      const f = fixture(), next = destinations[key], palette = structuredClone(f.props.palette), event = f.event(key);
      expect(f.buttons[5].props.onKeyDown(event)).toBeUndefined(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(next, palette[next].color); expect(f.selected).toEqual({ index: next, color: palette[next].color });
      expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.buttons[next]);
      f.buttons.forEach((node, index) => { expect(node.focus.mock.calls).toEqual(index === next ? [[{ preventScroll: true }]] : []); expect(node.scrollIntoView.mock.calls).toEqual(index === next ? [[{ block: 'nearest', inline: 'nearest' }]] : []); });
      expect(f.props.palette).toEqual(palette); expect(f.props.selectedIndex).toBe(5);
    });
  }
});
