import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteControls, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; });
function fixture() {
  const noop = () => undefined;
  const props: PaletteControlsProps = { palette: Array.from({ length: 4 }, (_, index) => ({ id: 'entry-' + index, name: index ? 'Color ' + index : 'Transparent', color: index ? '#123456' : '#00000000' })), selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 0, selectedUsage: 0, hasCustomOverride: false, onPrevious: vi.fn(), onNext: vi.fn(), onSelect: noop, onImportModeChange: noop, onImport: vi.fn(), onExportJson: noop, onExportGpl: noop, onColorChange: vi.fn(), onMoveEarlier: vi.fn(), onMoveLater: vi.fn(), onAdd: vi.fn(), onDeleteUnused: vi.fn(), onReplacementChange: vi.fn(), onReplaceAndDelete: vi.fn() };
  let colorSource: { isConnected: boolean } | undefined; let colorKey: string | null | undefined;
  const render = () => {
    hooks.cursor = 0; const elements: ReactElement<any>[] = [];
    const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } }; visit(PaletteControls(props));
    const color = elements.find(e => e.type === 'input' && e.props.type === 'color');
    if (!color || color.key !== colorKey) { if (colorSource) colorSource.isConnected = false; colorSource = color ? { isConnected: true } : undefined; colorKey = color?.key; }
    if (color) color.props.ref.current = colorSource;
    const registeredColorSource = colorSource;
    return { import: elements.find(e => e.props['aria-label'] === 'Import AIDraw JSON or GIMP GPL palette')?.props, rgb: color ? { ...color.props, onChange: (event: { target: { value: string } }) => color.props.onChange({ ...event, currentTarget: registeredColorSource }) } : undefined, chooser: elements.find(e => e.type === 'select' && e.props['aria-label']?.startsWith('Replacement palette color'))?.props, replace: elements.find(e => e.props.className === 'palette-remap-apply')?.props, deleteUnused: elements.find(e => e.type === 'button' && Array.isArray(e.props.children) && e.props.children.some((child: any) => child?.props?.children === 'Delete'))?.props, add: elements.find(e => e.props['aria-label']?.startsWith('Add palette color'))?.props, previous: elements.find(e => e.props['aria-label'] === 'Select previous palette color')?.props, next: elements.find(e => e.props['aria-label'] === 'Select next palette color')?.props, earlier: elements.find(e => e.props['aria-label'] === 'Move selected palette color one slot earlier')?.props, later: elements.find(e => e.props['aria-label'] === 'Move selected palette color one slot later')?.props };
  };
  return { props, render };
}
describe('palette step action availability', () => {
  it.each([['previous', 0], ['previous', 1], ['next', 3]] as const)('keeps unavailable %s reachable at slot %i without selecting', (action, index) => {
    const f = fixture(); f.props.selectedIndex = index; const view = f.render(); expect(view[action].disabled).toBeUndefined(); expect(view[action]['aria-disabled']).toBe(true); view[action].onClick(); expect(f.props.onPrevious).not.toHaveBeenCalled(); expect(f.props.onNext).not.toHaveBeenCalled();
  });
  it('keeps both valid directions available and routes each once', () => {
    const f = fixture(); const view = f.render(); for (const action of ['previous','next'] as const) { expect(view[action].disabled).toBeUndefined(); expect(view[action]['aria-disabled']).toBe(false); view[action].onClick(); } expect(f.props.onPrevious).toHaveBeenCalledOnce(); expect(f.props.onNext).toHaveBeenCalledOnce();
  });
  it.each(['previous','next'] as const)('refuses retained %s after the committed selection reaches its boundary', action => {
    const f = fixture(); const old = f.render(); f.props.selectedIndex = action === 'previous' ? 1 : 3; f.render(); old[action].onClick(); expect(f.props.onPrevious).not.toHaveBeenCalled(); expect(f.props.onNext).not.toHaveBeenCalled();
  });
  it('uses the committed direction callback for a retained eligible action', () => {
    const f = fixture(); const oldPrevious = f.props.onPrevious, old = f.render(); f.props.onPrevious = vi.fn(); f.render(); old.previous.onClick(); expect(oldPrevious).not.toHaveBeenCalled(); expect(f.props.onPrevious).toHaveBeenCalledOnce();
  });
  it('retires both directions after component cleanup', () => {
    const f = fixture(); const old = f.render(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); old.previous.onClick(); old.next.onClick(); old.earlier.onClick(); old.later.onClick(); expect(f.props.onMoveEarlier).not.toHaveBeenCalled(); expect(f.props.onMoveLater).not.toHaveBeenCalled(); expect(f.props.onPrevious).not.toHaveBeenCalled(); expect(f.props.onNext).not.toHaveBeenCalled();
  });
  it('refuses retained navigation when current props have no palette', () => {
    const f = fixture(); const old = f.render(); f.props.palette = []; f.render(); old.previous.onClick(); old.next.onClick(); expect(f.props.onPrevious).not.toHaveBeenCalled(); expect(f.props.onNext).not.toHaveBeenCalled();
  });
});


describe('palette move action availability', () => {
  it('refuses retained directions while the committed move lane is pending', () => {
    const f = fixture(); const old = f.render(); Object.assign(f.props, { actionPending: true }); const pending = f.render(); old.earlier.onClick(); old.later.onClick();
    expect(f.props.onMoveEarlier).not.toHaveBeenCalled(); expect(f.props.onMoveLater).not.toHaveBeenCalled(); for (const action of ['earlier','later'] as const) { expect(pending[action].disabled).toBeUndefined(); expect(pending[action]['aria-disabled']).toBe(true); }
  });
  it('uses committed move bounds after a selected index change', () => {
    const f = fixture(); const old = f.render(); f.props.selectedIndex = 1; f.render(); old.earlier.onClick(); old.later.onClick(); expect(f.props.onMoveEarlier).not.toHaveBeenCalled(); expect(f.props.onMoveLater).toHaveBeenCalledOnce();
    f.props.selectedIndex = 0; f.render(); old.later.onClick(); expect(f.props.onMoveLater).toHaveBeenCalledOnce();
  });
  it('uses the current eligible move callback for a retained action', () => {
    const f = fixture(); const old = f.render(), original = f.props.onMoveEarlier; f.props.onMoveEarlier = vi.fn(); f.render(); old.earlier.onClick(); expect(original).not.toHaveBeenCalled(); expect(f.props.onMoveEarlier).toHaveBeenCalledOnce();
  });
});


describe('palette Add action availability', () => {
  it.each([0, 256])('refuses a retained Add after the palette reaches %i entries', length => {
    const f = fixture(); const old = f.render(); f.props.palette = Array.from({ length }, (_, index) => ({ id: 'entry-' + index, name: 'Color ' + index, color: '#123456' })); const current = f.render(); old.add.onClick(); expect(f.props.onAdd).not.toHaveBeenCalled(); if (length) { expect(current.add.disabled).toBeUndefined(); expect(current.add['aria-disabled']).toBe(true); }
  });
  it('refuses retained Add while the committed action lane is pending', () => {
    const f = fixture(); const old = f.render(); Object.assign(f.props, { actionPending: true }); const current = f.render(); old.add.onClick(); expect(f.props.onAdd).not.toHaveBeenCalled(); expect(current.add.disabled).toBeUndefined(); expect(current.add['aria-disabled']).toBe(true);
  });
  it('uses the current eligible Add callback for a retained action', () => {
    const f = fixture(); const old = f.render(), original = f.props.onAdd; f.props.onAdd = vi.fn(); f.render(); old.add.onClick(); expect(original).not.toHaveBeenCalled(); expect(f.props.onAdd).toHaveBeenCalledOnce();
  });
  it('retires retained Add after control cleanup', () => {
    const f = fixture(); const old = f.render(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); old.add.onClick(); expect(f.props.onAdd).not.toHaveBeenCalled();
  });
});


describe('unused palette Delete action availability', () => {
  it.each([{ selectedIndex: 0 }, { selectedUsage: 1 }, { hasCustomOverride: true }, { palette: [{ id: 'zero', name: 'Transparent', color: '#00000000' }] }, { palette: [] }])('refuses retained Delete after current availability changes (%j)', changes => {
    const f = fixture(); const old = f.render(); Object.assign(f.props, changes); f.render(); old.deleteUnused.onClick(); expect(f.props.onDeleteUnused).not.toHaveBeenCalled();
  });
  it('refuses retained Delete while another palette action is pending', () => {
    const f = fixture(); const old = f.render(); f.props.actionPending = true; const current = f.render(); old.deleteUnused.onClick(); expect(f.props.onDeleteUnused).not.toHaveBeenCalled(); expect(current.deleteUnused.disabled).toBeUndefined(); expect(current.deleteUnused['aria-disabled']).toBe(true);
  });
  it('uses the current eligible Delete callback for a retained action', () => {
    const f = fixture(); const old = f.render(), original = f.props.onDeleteUnused; f.props.onDeleteUnused = vi.fn(); f.render(); old.deleteUnused.onClick(); expect(original).not.toHaveBeenCalled(); expect(f.props.onDeleteUnused).toHaveBeenCalledOnce();
  });
  it('retires retained Delete after control cleanup', () => {
    const f = fixture(); const old = f.render(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); old.deleteUnused.onClick(); expect(f.props.onDeleteUnused).not.toHaveBeenCalled();
  });
});


describe('palette Replace and delete action availability', () => {
  it('refuses a retained replacement while current admission is pending', () => {
    const f = fixture(); const old = f.render(); f.props.actionPending = true; const current = f.render(); old.replace.onClick(); expect(f.props.onReplaceAndDelete).not.toHaveBeenCalled(); expect(current.replace.disabled).toBeUndefined(); expect(current.replace['aria-disabled']).toBe(true);
  });
  it.each([{ selectedIndex: 0 }, { palette: [] }])('refuses a retained replacement after current availability changes (%j)', changes => {
    const f = fixture(); const old = f.render(); Object.assign(f.props, changes); f.render(); old.replace.onClick(); expect(f.props.onReplaceAndDelete).not.toHaveBeenCalled();
  });
  it('uses the current eligible replacement callback for a retained action', () => {
    const f = fixture(); const old = f.render(), original = f.props.onReplaceAndDelete; f.props.onReplaceAndDelete = vi.fn(); const current = f.render(); old.replace.onClick(); expect(original).not.toHaveBeenCalled(); expect(f.props.onReplaceAndDelete).toHaveBeenCalledOnce(); expect(current.replace['aria-disabled']).toBe(false);
  });
  it('retires replacement after control cleanup', () => {
    const f = fixture(); const old = f.render(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); old.replace.onClick(); expect(f.props.onReplaceAndDelete).not.toHaveBeenCalled();
  });
});


describe('palette replacement target control admission', () => {
  it('holds a retained target callback while current palette admission is pending', () => { const f = fixture(), old = f.render(); f.props.actionPending = true; const current = f.render(); old.chooser.onChange({ target: { value: '1' } }); expect(f.props.onReplacementChange).not.toHaveBeenCalled(); expect(current.chooser.disabled).toBeUndefined(); expect(current.chooser['aria-disabled']).toBe(true); });
  it.each([{ selectedIndex: 0 }, { palette: [] }])('refuses a retained target after the current form disappears (%j)', changes => { const f = fixture(), old = f.render(); Object.assign(f.props, changes); f.render(); old.chooser.onChange({ target: { value: '1' } }); expect(f.props.onReplacementChange).not.toHaveBeenCalled(); });
  it('uses the current eligible target callback for retained input', () => { const f = fixture(), old = f.render(), original = f.props.onReplacementChange; f.props.onReplacementChange = vi.fn(); const current = f.render(); old.chooser.onChange({ target: { value: '1' } }); expect(original).not.toHaveBeenCalled(); expect(f.props.onReplacementChange).toHaveBeenCalledExactlyOnceWith(1); expect(current.chooser['aria-disabled']).toBe(false); });
  it('retires target input after control cleanup', () => { const f = fixture(), old = f.render(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); old.chooser.onChange({ target: { value: '1' } }); expect(f.props.onReplacementChange).not.toHaveBeenCalled(); });
  it.each(['-1', '2', '4', 'NaN'])('refuses a target outside the current options (%s)', value => { const f = fixture(); f.render().chooser.onChange({ target: { value } }); expect(f.props.onReplacementChange).not.toHaveBeenCalled(); });
});


describe('palette RGB control admission', () => {
  it('refuses retained RGB input while current palette admission is pending', () => { const f = fixture(), old = f.render(); f.props.actionPending = true; const current = f.render(); old.rgb.onChange({ target: { value: '#abcdef' } }); expect(f.props.onColorChange).not.toHaveBeenCalled(); expect(current.rgb.disabled).toBeUndefined(); expect(current.rgb['aria-disabled']).toBe(true); });
  it('refuses retained RGB input when the current palette disappears', () => { const f = fixture(), old = f.render(); f.props.palette = []; f.render(); old.rgb.onChange({ target: { value: '#abcdef' } }); expect(f.props.onColorChange).not.toHaveBeenCalled(); });
  it('uses the current eligible RGB callback for retained input', () => { const f = fixture(), old = f.render(), original = f.props.onColorChange; f.props.onColorChange = vi.fn(); f.render(); old.rgb.onChange({ target: { value: '#abcdef' } }); expect(original).not.toHaveBeenCalled(); expect(f.props.onColorChange).toHaveBeenCalledExactlyOnceWith('#abcdef'); });
  it('retires RGB input after control cleanup', () => { const f = fixture(), old = f.render(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); old.rgb.onChange({ target: { value: '#abcdef' } }); expect(f.props.onColorChange).not.toHaveBeenCalled(); });
  it('preserves available protected-transparent RGB input', () => { const f = fixture(); f.props.selectedIndex = 0; const current = f.render(); expect(current.rgb.disabled).toBeUndefined(); expect(current.rgb['aria-disabled']).not.toBe(true); current.rgb.onChange({ target: { value: '#abcdef' } }); expect(f.props.onColorChange).toHaveBeenCalledExactlyOnceWith('#abcdef'); });
});


describe('palette import control admission', () => {
  it.each(['actionPending', 'filePending'] as const)('guards retained Import when current %s is true', flag => { const f = fixture(); const old = f.render(); f.props[flag] = true; const current = f.render(); old.import.onClick(); expect(f.props.onImport).not.toHaveBeenCalled(); expect(current.import['aria-disabled']).toBe(true); expect(current.import.disabled).toBeUndefined(); });
  it('uses the current eligible import callback for a retained control', () => { const f = fixture(); const oldCallback = f.props.onImport, old = f.render(); f.props.onImport = vi.fn(); f.render(); old.import.onClick(); expect(oldCallback).not.toHaveBeenCalled(); expect(f.props.onImport).toHaveBeenCalledOnce(); });
  it('retires Import after control cleanup', () => { const f = fixture(); const old = f.render(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); old.import.onClick(); expect(f.props.onImport).not.toHaveBeenCalled(); });
  it('keeps ordinary Import focusable and invokes it once', () => { const f = fixture(); const current = f.render(); expect(current.import['aria-disabled']).toBe(false); expect(current.import.disabled).toBeUndefined(); current.import.onClick(); expect(f.props.onImport).toHaveBeenCalledOnce(); });
});
