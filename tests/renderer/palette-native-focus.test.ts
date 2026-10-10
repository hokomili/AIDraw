import { createPixelDocument } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteControls, PaletteSwatch, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';
import { PaletteAlphaInput } from '../../src/renderer/components/PaletteAlphaInput';
const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
const scalar = vi.hoisted(() => ({ onChange: vi.fn(), onKeyDown: vi.fn(), onBlur: vi.fn() }));
vi.mock('../../src/renderer/use-confirmed-field-draft', () => ({ useConfirmedFieldDraft: () => ({ input: { readOnly: false, 'aria-busy': false, ...scalar }, error: undefined }) }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; Object.values(scalar).forEach(call => call.mockClear()); vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_PALETTE_NATIVE_FOCUS_SUBJECT === 'parent';
const kinds = ['grid', 'color', 'remap', 'alpha'] as const;
const baselines = ['no remembered control', 'surviving remembered swatch'] as const;
const owners = ['background document', 'another control', 'document body'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture() {
  const document = createPixelDocument('sprite', 'Palette native focus'), body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const props: PaletteControlsProps = { palette: document.palette.slice(0, 3), selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 1, selectedUsage: 0, hasCustomOverride: false, onSelect: vi.fn(), onImportModeChange: vi.fn(), onImport: vi.fn(), onExportJson: vi.fn(), onExportGpl: vi.fn(), onColorChange: vi.fn(), onPrevious: vi.fn(), onNext: vi.fn(), onMoveEarlier: vi.fn(), onMoveLater: vi.fn(), onAdd: vi.fn(), onDeleteUnused: vi.fn(), onReplacementChange: vi.fn(), onReplaceAndDelete: vi.fn(), onAlphaChange: vi.fn() };
  const node = () => ({ isConnected: true, ownerDocument: dom, props: undefined as any, focus: vi.fn(), scrollIntoView: vi.fn() });
  const buttons = [node(), node(), node()], color = node(), remap = node(), alpha = node(), target = node(), nodes = [...buttons, color, remap, alpha, target];
  const grid = { querySelectorAll: () => buttons, querySelector: () => target }; target.focus.mockImplementation(() => { dom.activeElement = target; });
  let views: Record<typeof kinds[number], any>;
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const all = elements(PaletteControls(props));
    all.filter(element => element.type === PaletteSwatch).forEach((element, i) => { buttons[i].props = PaletteSwatch(element.props).props; });
    const gridElement = all.find(element => element.props.className === 'palette-grid')!, colorElement = all.find(element => element.type === 'input' && element.props.type === 'color')!, remapElement = all.find(element => element.props.className === 'palette-remap-apply')!, alphaElement = all.find(element => element.type === PaletteAlphaInput)!;
    gridElement.props.ref.current = grid; colorElement.props.ref.current = color; remapElement.props.ref.current = remap;
    const alphaInput = elements(PaletteAlphaInput(alphaElement.props)).find(element => element.type === 'input')!; alphaInput.props.ref.current = alpha;
    views = { grid: gridElement.props, color: colorElement.props, remap: remapElement.props, alpha: alphaInput.props };
    hooks.effects.splice(0).forEach(effect => effect()); return all;
  };
  render();
  const data = () => Object.fromEntries(Object.entries(props).filter(([key]) => !key.startsWith('on')));
  const source = (kind: typeof kinds[number]) => kind === 'grid' ? buttons[2] : kind === 'color' ? color : kind === 'remap' ? remap : alpha;
  const event = (kind: typeof kinds[number], current = source(kind)) => ({ target: current, currentTarget: kind === 'grid' ? grid : current, relatedTarget: null });
  const focus = (kind: typeof kinds[number]) => views[kind].onFocus(event(kind));
  const seed = (baseline: typeof baselines[number]) => { if (baseline === 'surviving remembered swatch') { dom.activeElement = buttons[0]; views.grid.onFocus(event('grid', buttons[0])); } };
  const retire = (kind: typeof kinds[number]) => { source(kind).isConnected = false; props.palette = props.palette.slice(0, 2); props.selectedIndex = 1; dom.hasFocus.mockReturnValue(true); dom.activeElement = body; const before = structuredClone(data()); render(); return before; };
  return { props, document, dom, body, other, source, focus, seed, retire, render, target, nodes, data };
}
function verify(f: ReturnType<typeof fixture>, recover: boolean, expected: unknown) {
  expect(f.target.focus.mock.calls).toEqual(recover ? [[{ preventScroll: true }]] : []); expect(f.target.scrollIntoView.mock.calls).toEqual(recover ? [[{ block: 'nearest', inline: 'nearest' }]] : []); expect(f.dom.activeElement).toBe(recover ? f.target : f.body); expect(f.data()).toEqual(expected);
  expect(f.nodes.filter(node => node !== f.target).every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
  Object.entries(f.props).filter(([key]) => key.startsWith('on')).forEach(([, callback]) => { if (callback) expect(callback).not.toHaveBeenCalled(); }); Object.values(scalar).forEach(call => expect(call).not.toHaveBeenCalled());
  f.dom.activeElement = f.body; f.props.palette = [...f.props.palette]; f.render(); expect(f.target.focus).toHaveBeenCalledTimes(recover ? 1 : 0); expect(f.target.scrollIntoView).toHaveBeenCalledTimes(recover ? 1 : 0); expect(f.data()).toEqual(expected);
}
describe('palette native focus memory ownership', () => {
  for (const kind of kinds) for (const baseline of baselines) {
    it.each(owners)('refuses late ' + kind + ' focus with ' + baseline + ' and %s ownership', owner => {
      const f = fixture(); f.seed(baseline); const before = structuredClone(f.data()), document = structuredClone(f.document), source = f.source(kind);
      if (owner === 'background document') { f.dom.activeElement = source; f.dom.hasFocus.mockReturnValue(false); } else f.dom.activeElement = owner === 'another control' ? f.other : f.body;
      const active = f.dom.activeElement; expect(f.focus(kind)).toBeUndefined(); expect(f.dom.activeElement).toBe(active); expect(f.data()).toEqual(before); expect(f.document).toEqual(document);
      const expected = f.retire(kind); verify(f, parentSubject && owner === 'background document', expected); expect(f.document).toEqual(document);
    });
    it('keeps current foreground ' + kind + ' focus with ' + baseline, () => {
      const f = fixture(); f.seed(baseline); const before = structuredClone(f.data()), document = structuredClone(f.document); f.dom.activeElement = f.source(kind);
      expect(f.focus(kind)).toBeUndefined(); expect(f.data()).toEqual(before); expect(f.document).toEqual(document); const expected = f.retire(kind); verify(f, true, expected); expect(f.document).toEqual(document);
    });
  }
});
