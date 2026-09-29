import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteControls, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture() {
  const body = {}; const dom = { body, activeElement: body as unknown }; vi.stubGlobal('document', dom);
  const onSelect = vi.fn(); const noop = () => undefined;
  const props: PaletteControlsProps = { palette: [{ id: 'zero', name: 'Transparent', color: '#00000000' }, { id: 'red', name: 'Red', color: '#ff0000' }, { id: 'blue', name: 'Blue', color: '#0000ff' }], selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 1, selectedUsage: 0, hasCustomOverride: false, onSelect, onImportModeChange: noop, onImport: noop, onExportJson: noop, onExportGpl: noop, onColorChange: noop, onPrevious: noop, onNext: noop, onMoveEarlier: noop, onMoveLater: noop, onAdd: noop, onDeleteUnused: noop, onReplacementChange: noop, onReplaceAndDelete: noop };
  const replacement = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
  const grid = { querySelector: vi.fn(() => replacement) };
  const render = () => { hooks.cursor = 0; hooks.effects = []; const element = descendants(PaletteControls(props)).find((entry) => entry.props.className === 'palette-grid')!; if (element.props.ref) element.props.ref.current = grid; return element.props; };
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const first = render(); const old = { isConnected: true }; first.onFocus?.({ target: old }); dom.activeElement = old; flush();
  const remove = () => { old.isConnected = false; dom.activeElement = body; props.palette = props.palette.slice(0, 2); props.selectedIndex = 1; };
  return { props, onSelect, dom, old, first, replacement, grid, render, flush, remove };
}
describe('palette removal focus', () => {
  it('recovers a removed swatch to the current tab stop without changing paint selection', () => {
    const f = fixture(); f.remove(); f.render(); f.flush();
    expect(f.replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.replacement.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('keeps another control focused while a palette refresh removes the old swatch', () => {
    const f = fixture(); f.remove(); f.dom.activeElement = {}; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('retires recovery when another control owns focus instead of stealing it on a later refresh', () => {
    const f = fixture(); f.remove(); f.dom.activeElement = {}; f.render(); f.flush();
    f.dom.activeElement = f.dom.body; f.props.palette = [...f.props.palette]; f.render(); f.flush();
    expect(f.replacement.focus).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('consumes a successful recovery once', () => {
    const f = fixture(); f.remove(); f.render(); f.flush();
    f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).toHaveBeenCalledOnce();
  });
  it('retires recovery when the replacement is disconnected', () => {
    const f = fixture(); f.remove(); f.replacement.isConnected = false; f.render(); f.flush();
    f.replacement.isConnected = true; f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('does not reclaim focus after a deliberate blur', () => {
    const f = fixture(); f.first.onBlur?.({ target: f.old }); f.remove(); f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('leaves a surviving swatch alone when only the selected index changes', () => {
    const f = fixture(); f.props.selectedIndex = 1; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
});
