import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteControls, PaletteSwatch, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';
import { paletteNavigationIndex } from '../../src/renderer/palette-navigation';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => (() => void) | undefined)[], cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined) => { hooks.effects.push(setup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; });

function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  const result: ReactElement<Record<string, any>>[] = []; Children.forEach(node, (child) => { if (isValidElement<Record<string, any>>(child)) { result.push(child); result.push(...elements(child.props.children)); } }); return result;
}
function fixture(columns = 8, count = 16, selectedIndex = 2) {
  const dom = { activeElement: undefined as unknown, hasFocus: () => true };
  const onSelect = vi.fn(); const noop = () => undefined;
  const props: PaletteControlsProps = { palette: Array.from({ length: count }, (_, index) => ({ id: `entry-${index}`, name: `Color ${index}`, color: index === 0 ? '#00000000' : '#123456' })), selectedIndex, importMode: 'replace-slots', replacementIndex: 0, selectedUsage: 0, hasCustomOverride: false, onImportModeChange: noop, onImport: noop, onExportJson: noop, onExportGpl: noop, onSelect, onColorChange: noop, onPrevious: noop, onNext: noop, onMoveEarlier: noop, onMoveLater: noop, onAdd: noop, onDeleteUnused: noop, onReplacementChange: noop, onReplaceAndDelete: noop };
  let buttons: any[] = [];
  const grid = { querySelectorAll: () => buttons };
  const registered = new Map<string, any>();
  function Harness() { return PaletteControls(props); }
  const render = () => {
    hooks.cursor = 0; const tree = Harness();
    const swatches = elements(tree).filter(entry => entry.type === PaletteSwatch) as Array<ReactElement<Parameters<typeof PaletteSwatch>[0]>>;
    buttons = swatches.map((entry, index) => {
      let button = registered.get(entry.props.entry.id);
      if (!button) { button = { isConnected: true, ownerDocument: dom, closest: () => grid, focus: vi.fn(), scrollIntoView: vi.fn() }; registered.set(entry.props.entry.id, button); }
      Object.assign(button, { offsetTop: Math.floor(index / columns) * 40, dataset: { paletteIndex: String(index) }, props: (PaletteSwatch(entry.props) as ReactElement<Record<string, any>>).props }); return button;
    });
    const ref = elements(tree).find(entry => entry.props.className === 'palette-grid')!.props.ref; ref.current = grid;
    hooks.effects.splice(0).forEach(setup => { const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); });
  };
  render();
  const savedKey = (handler: (event: any) => void, source: any, key: string, overrides: Record<string, unknown> = {}) => {
    dom.activeElement = source;
    const event = { key, defaultPrevented: false, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, nativeEvent: { isComposing: false }, currentTarget: source, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    handler(event); return event;
  };
  const key = (index: number, key: string, overrides: Record<string, unknown> = {}) => savedKey(buttons[index].props.onKeyDown, buttons[index], key, overrides);
  return { props, get buttons() { return buttons; }, grid, key, savedKey, onSelect, render, unmount: () => hooks.cleanups.forEach(cleanup => cleanup()) };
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
    const f = fixture(8, 16, 300); expect(f.buttons[1].props.tabIndex).toBe(0); f.buttons[0].props.onClick({ currentTarget: f.buttons[0] }); expect(f.onSelect).toHaveBeenCalledWith(0, '#00000000');
  });
  it('declines invalid grid inputs and never leaves the palette bounds', () => {
    expect(paletteNavigationIndex('ArrowDown', 1, 0, 8)).toBeUndefined(); expect(paletteNavigationIndex('ArrowDown', -1, 16, 8)).toBeUndefined(); expect(paletteNavigationIndex('ArrowDown', 1, 16, 0)).toBeUndefined();
    for (const count of [1, 2, 7, 8, 9, 16, 256]) for (const columns of [7, 8]) for (let index = 0; index < count; index += 1) for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      const next = paletteNavigationIndex(key, index, count, columns)!; expect(next).toBeGreaterThanOrEqual(0); expect(next).toBeLessThan(count);
    }
  });
});


describe('palette keyboard source ownership', () => {
  it('refuses a disconnected captured swatch without selecting, consuming or moving focus', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown; source.isConnected = false;
    const event = f.savedKey(handler, source, 'ArrowRight'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.buttons[3].focus).not.toHaveBeenCalled();
  });
  it('refuses a connected foreign button outside the registered slot', () => {
    const f = fixture(), source = f.buttons[2]; const event = f.savedKey(source.props.onKeyDown, { ...source }, 'ArrowRight'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('refuses a swatch that resolves to another grid', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown; source.closest = () => ({ querySelectorAll: () => f.buttons });
    const event = f.savedKey(handler, source, 'ArrowRight'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('rejects a captured old position after reorder while its current DOM key retains exact navigation', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown; const original = [...f.props.palette]; f.props.palette = [original[0], original[1], original[3], original[2], ...original.slice(4)]; f.render();
    expect(f.buttons[3]).toBe(source); const event = f.savedKey(handler, source, 'ArrowRight'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
    f.key(3, 'ArrowLeft'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(2, original[3].color); expect(f.buttons[2].focus).toHaveBeenCalledOnce();
  });
  it('does not route a removed tail through its old callback', () => {
    const f = fixture(), source = f.buttons[15], handler = source.props.onKeyDown; f.props.palette = f.props.palette.slice(0, -1); source.isConnected = false; source.closest = () => null; f.render();
    const event = f.savedKey(handler, source, 'ArrowLeft'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('does not route a captured key after unmount even if its old subtree remains reachable', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown; f.unmount(); const event = f.savedKey(handler, source, 'ArrowRight'); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('uses the latest committed target RGB for a retained same-owner key', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown; f.props.palette = f.props.palette.map((entry, index) => index === 3 ? { ...entry, color: '#0099dd80' } : entry); f.render();
    f.savedKey(handler, source, 'ArrowRight'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(3, '#0099dd80'); expect(f.buttons[3].focus).toHaveBeenCalledOnce();
  });
  it('uses the complete current palette range after a same-owner append', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown; f.props.palette = [...f.props.palette, { id: 'appended', name: 'Added color', color: '#aabbcc80' }]; f.render();
    f.savedKey(handler, source, 'End'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(16, '#aabbcc80'); expect(f.buttons[16].focus).toHaveBeenCalledOnce();
  });
  it('uses the latest committed selection callback for a surviving source', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown, latest = vi.fn(); f.props.onSelect = latest; f.render(); f.savedKey(handler, source, 'ArrowRight');
    expect(f.onSelect).not.toHaveBeenCalled(); expect(latest).toHaveBeenCalledExactlyOnceWith(3, f.props.palette[3].color);
  });
  it('keeps a same-entry name refresh navigable through its retained key', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown; f.props.palette = f.props.palette.map(entry => ({ ...entry, name: entry.name + ' renamed' })); f.render(); f.savedKey(handler, source, 'ArrowRight'); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(3, f.props.palette[3].color);
  });
  it('still leaves a modified retained key alone after palette publication', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onKeyDown; f.props.palette = [...f.props.palette]; f.render(); const event = f.savedKey(handler, source, 'ArrowRight', { ctrlKey: true }); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
});


describe('palette pointer source ownership', () => {
  const savedClick = (handler: (event: any) => void, source: any, extra = {}) => { const event = { currentTarget: source, ctrlKey: false, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra }; handler(event); return event; };
  it('declines a disconnected captured click without selecting or consuming', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onClick; source.isConnected = false; const event = savedClick(handler, source); expect(f.onSelect).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
  it('declines a connected foreign button outside the registered slot', () => {
    const f = fixture(), source = f.buttons[2]; savedClick(source.props.onClick, { ...source }); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('declines a source that resolves to another grid', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onClick; source.closest = () => ({ querySelectorAll: () => f.buttons }); savedClick(handler, source); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('declines a captured old position after reorder but accepts its current click', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onClick, original = [...f.props.palette]; f.props.palette = [original[0], original[1], original[3], original[2], ...original.slice(4)]; f.render(); expect(f.buttons[3]).toBe(source); savedClick(handler, source); expect(f.onSelect).not.toHaveBeenCalled(); savedClick(source.props.onClick, source); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(3, original[2].color);
  });
  it('declines a removed tail through its captured click', () => {
    const f = fixture(), source = f.buttons[15], handler = source.props.onClick; f.props.palette = f.props.palette.slice(0, -1); source.isConnected = false; source.closest = () => null; f.render(); savedClick(handler, source); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('declines a click from an unmounted reachable subtree', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onClick; f.unmount(); savedClick(handler, source); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('selects the latest committed same-owner RGB through a retained click', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onClick; f.props.palette = f.props.palette.map((entry, index) => index === 2 ? { ...entry, color: '#0099dd80' } : entry); f.render(); savedClick(handler, source); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(2, '#0099dd80');
  });
  it('uses the latest selection callback for a surviving pointer source', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onClick, latest = vi.fn(); f.props.onSelect = latest; f.render(); savedClick(handler, source); expect(f.onSelect).not.toHaveBeenCalled(); expect(latest).toHaveBeenCalledExactlyOnceWith(2, f.props.palette[2].color);
  });
  it('keeps same-entry name refresh selectable through its retained click', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onClick; f.props.palette = f.props.palette.map(entry => ({ ...entry, name: entry.name + ' refreshed' })); f.render(); savedClick(handler, source); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(2, f.props.palette[2].color);
  });
  it('keeps a surviving source selectable after palette append', () => {
    const f = fixture(), source = f.buttons[2], handler = source.props.onClick; f.props.palette = [...f.props.palette, { id: 'extra', name: 'Extra', color: '#aabbcc80' }]; f.render(); savedClick(handler, source); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(2, f.props.palette[2].color);
  });
  it('retains modified current click selection without extra consumption', () => {
    const f = fixture(), source = f.buttons[2]; const event = savedClick(source.props.onClick, source, { ctrlKey: true }); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(2, f.props.palette[2].color); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
});
