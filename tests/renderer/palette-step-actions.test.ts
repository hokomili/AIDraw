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
  const props: PaletteControlsProps = { palette: Array.from({ length: 4 }, (_, index) => ({ id: 'entry-' + index, name: index ? 'Color ' + index : 'Transparent', color: index ? '#123456' : '#00000000' })), selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 0, selectedUsage: 0, hasCustomOverride: false, onPrevious: vi.fn(), onNext: vi.fn(), onSelect: noop, onImportModeChange: noop, onImport: noop, onExportJson: noop, onExportGpl: noop, onColorChange: noop, onMoveEarlier: noop, onMoveLater: noop, onAdd: noop, onDeleteUnused: noop, onReplacementChange: noop, onReplaceAndDelete: noop };
  const render = () => {
    hooks.cursor = 0; const elements: ReactElement<any>[] = [];
    const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } }; visit(PaletteControls(props));
    return { previous: elements.find(e => e.props['aria-label'] === 'Select previous palette color')?.props, next: elements.find(e => e.props['aria-label'] === 'Select next palette color')?.props };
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
    const f = fixture(); const old = f.render(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); old.previous.onClick(); old.next.onClick(); expect(f.props.onPrevious).not.toHaveBeenCalled(); expect(f.props.onNext).not.toHaveBeenCalled();
  });
  it('refuses retained navigation when current props have no palette', () => {
    const f = fixture(); const old = f.render(); f.props.palette = []; f.render(); old.previous.onClick(); old.next.onClick(); expect(f.props.onPrevious).not.toHaveBeenCalled(); expect(f.props.onNext).not.toHaveBeenCalled();
  });
});
