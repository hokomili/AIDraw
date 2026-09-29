import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PaletteControls, PaletteSwatch, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';
import { paletteNavigationIndex } from '../../src/renderer/palette-navigation';

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useRef: (current: unknown) => ({ current }), useLayoutEffect: () => undefined }));

function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  const result: ReactElement<Record<string, any>>[] = []; Children.forEach(node, (child) => { if (isValidElement<Record<string, any>>(child)) { result.push(child); result.push(...elements(child.props.children)); } }); return result;
}
function fixture(columns = 8, count = 16, selectedIndex = 2) {
  const onSelect = vi.fn(); const noop = () => undefined;
  const props: PaletteControlsProps = { palette: Array.from({ length: count }, (_, index) => ({ id: `entry-${index}`, name: `Color ${index}`, color: index === 0 ? '#00000000' : '#123456' })), selectedIndex, importMode: 'replace-slots', replacementIndex: 0, selectedUsage: 0, hasCustomOverride: false, onImportModeChange: noop, onImport: noop, onExportJson: noop, onExportGpl: noop, onSelect, onColorChange: noop, onPrevious: noop, onNext: noop, onMoveEarlier: noop, onMoveLater: noop, onAdd: noop, onDeleteUnused: noop, onReplacementChange: noop, onReplaceAndDelete: noop };
  const swatches = elements(PaletteControls(props)).filter((entry) => entry.type === PaletteSwatch) as Array<ReactElement<Parameters<typeof PaletteSwatch>[0]>>;
  const buttons = swatches.map((entry, index) => ({ offsetTop: Math.floor(index / columns) * 40, dataset: { paletteIndex: String(index) }, focus: vi.fn(), scrollIntoView: vi.fn(), props: (PaletteSwatch(entry.props) as ReactElement<Record<string, any>>).props }));
  const grid = { querySelectorAll: () => buttons };
  const key = (index: number, key: string, overrides: Record<string, unknown> = {}) => {
    const event = { key, defaultPrevented: false, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, nativeEvent: { isComposing: false }, currentTarget: { closest: () => grid }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    buttons[index].props.onKeyDown(event); return event;
  };
  return { props, buttons, key, onSelect };
}
describe('palette keyboard navigation', () => {
  it('provides one palette tab stop instead of every swatch', () => {
    const f = fixture(8, 256, 102); expect(f.buttons.filter((button) => (button.props.tabIndex ?? 0) === 0)).toHaveLength(1); expect(f.buttons[102].props.tabIndex).toBe(0);
  });
  it('selects and focuses an exact color one visual row down', () => {
    const f = fixture(); const event = f.key(2, 'ArrowDown'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.onSelect).toHaveBeenCalledWith(10, '#123456'); expect(f.buttons[10].focus).toHaveBeenCalledOnce();
  });
  it('uses the compact grid row width and scrolls the chosen color into view', () => {
    const f = fixture(7, 16); f.key(2, 'ArrowDown'); expect(f.onSelect).toHaveBeenCalledWith(9, '#123456'); expect(f.buttons[9].scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });
  it.each([['ArrowRight', 7, 8], ['ArrowLeft', 8, 7], ['Home', 8, 0], ['End', 2, 15], ['ArrowUp', 10, 2]] as const)('handles %s from %s as exact index %s', (key, from, to) => {
    const f = fixture(); f.key(from, key); expect(f.onSelect).toHaveBeenCalledWith(to, f.props.palette[to].color); expect(f.buttons[to].focus).toHaveBeenCalledOnce();
  });
  it.each([['ArrowLeft', 0], ['ArrowRight', 15], ['ArrowUp', 2], ['ArrowDown', 10]] as const)('keeps boundary %s at %s without redundant selection', (key, from) => {
    const f = fixture(); const event = f.key(from, key); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('reaches the nearest valid column in an incomplete last row', () => {
    const f = fixture(8, 10); f.key(7, 'ArrowDown'); expect(f.onSelect).toHaveBeenCalledWith(9, '#123456');
  });
  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { defaultPrevented: true }, { nativeEvent: { isComposing: true } }])('leaves modified, handled or composing keys alone (%j)', (overrides) => {
    const f = fixture(); const event = f.key(2, 'ArrowRight', overrides); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it.each(['Tab', 'Enter', ' ', 'a'])('preserves native %j behavior', (key) => {
    const f = fixture(); const event = f.key(2, key); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('keeps pointer/native button activation and unavailable-index fallback exact', () => {
    const f = fixture(8, 16, 300); expect(f.buttons[1].props.tabIndex).toBe(0); f.buttons[0].props.onClick(); expect(f.onSelect).toHaveBeenCalledWith(0, '#00000000');
  });
  it('declines invalid grid inputs and never leaves the palette bounds', () => {
    expect(paletteNavigationIndex('ArrowDown', 1, 0, 8)).toBeUndefined(); expect(paletteNavigationIndex('ArrowDown', -1, 16, 8)).toBeUndefined(); expect(paletteNavigationIndex('ArrowDown', 1, 16, 0)).toBeUndefined();
    for (const count of [1, 2, 7, 8, 9, 16, 256]) for (const columns of [7, 8]) for (let index = 0; index < count; index += 1) for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      const next = paletteNavigationIndex(key, index, count, columns)!; expect(next).toBeGreaterThanOrEqual(0); expect(next).toBeLessThan(count);
    }
  });
});
