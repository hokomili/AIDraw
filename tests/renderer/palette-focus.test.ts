import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteControls, PaletteSwatch, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture() {
  const body = {}; const dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const onSelect = vi.fn(); const noop = () => undefined;
  const props: PaletteControlsProps = { palette: [{ id: 'zero', name: 'Transparent', color: '#00000000' }, { id: 'red', name: 'Red', color: '#ff0000' }, { id: 'blue', name: 'Blue', color: '#0000ff' }], selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 1, selectedUsage: 0, hasCustomOverride: false, onSelect, onImportModeChange: noop, onImport: noop, onExportJson: noop, onExportGpl: noop, onColorChange: noop, onPrevious: noop, onNext: noop, onMoveEarlier: noop, onMoveLater: noop, onAdd: noop, onDeleteUnused: noop, onReplacementChange: noop, onReplaceAndDelete: noop };
  const registered = new Map<string, any>(), colorNodes = new Map<string, any>(); let buttons: any[] = [], colorNode: any, colorKey = '', gridView: any;
  const node = () => ({ isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }); let remapNode = node();
  const replacement = node();
  const grid = { querySelector: vi.fn(() => replacement), querySelectorAll: () => buttons };
  let remapView: any, colorView: any;
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const elements = descendants(PaletteControls(props));
    const swatches = elements.filter(entry => entry.type === PaletteSwatch);
    buttons = swatches.map(entry => {
      let button = registered.get(entry.props.entry.id);
      if (!button) { button = { ...node(), closest: () => grid }; registered.set(entry.props.entry.id, button); }
      button.props = (PaletteSwatch(entry.props) as ReactElement<any>).props; return button;
    });
    const remap = elements.find(entry => entry.props.className === 'palette-remap-apply'); remapView = remap?.props; if (remapView?.ref) remapView.ref.current = remapNode;
    const color = elements.find(entry => entry.type === 'input' && entry.props.type === 'color'); colorView = color?.props; colorKey = String(color?.key);
    if (!colorNodes.has(colorKey)) colorNodes.set(colorKey, node()); colorNode = colorNodes.get(colorKey); if (colorView?.ref) colorView.ref.current = colorNode;
    const element = elements.find(entry => entry.props.className === 'palette-grid')!; if (element.props.ref) element.props.ref.current = grid; gridView = element.props; return gridView;
  };
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const first = render(); const old = buttons.at(-1); dom.activeElement = old; first.onFocus?.({ target: old, currentTarget: grid }); flush();
  const remove = () => { old.isConnected = false; dom.activeElement = body; props.palette = props.palette.slice(0, 2); props.selectedIndex = 1; };
  const retireSource = (kind: PaletteFocusKind) => { if (kind === 'grid') registered.delete(props.palette[2].id); else if (kind === 'color') colorNodes.delete(colorKey); else remapNode = node(); };
  return { props, onSelect, dom, old, first, replacement, grid, render, flush, remove, retireSource, get buttons() { return buttons; }, get remap() { return remapView; }, get color() { return colorView; }, get colorNode() { return colorNode; }, get remapNode() { return remapNode; }, get view() { return gridView; } };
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

describe('palette color input retirement focus', () => {
  const colorFixture = () => {
    const f = fixture(); f.first.onBlur({ target: f.old });
    const input = f.colorNode; f.dom.activeElement = input;
    const event = { currentTarget: input }; const handlers = f.color; handlers.onFocus?.(event);
    const remove = () => { input.isConnected = false; f.dom.activeElement = f.dom.body; f.props.palette = f.props.palette.slice(0, 2); f.props.selectedIndex = 1; };
    return { ...f, input, event, handlers, remove };
  };
  it('recovers a removed focused color field to the selected swatch once without selecting paint', () => {
    const f = colorFixture(); f.remove(); f.render(); f.flush(); f.render(); f.flush();
    expect(f.replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.replacement.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('retains a surviving color field through a same-owner palette refresh', () => {
    const f = colorFixture(); f.props.palette = f.props.palette.map(entry => ({ ...entry, name: entry.name + ' refreshed' })); f.render(); f.flush();
    expect(f.dom.activeElement).toBe(f.input); expect(f.replacement.focus).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('respects deliberate input blur before removal', () => {
    const f = colorFixture(); f.handlers.onBlur(f.event); f.remove(); f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('consumes recovery when another control owns focus, including its later blur', () => {
    const f = colorFixture(); f.remove(); f.dom.activeElement = {}; f.render(); f.flush(); f.dom.activeElement = f.dom.body; f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('consumes recovery while the document is in the background', () => {
    const f = colorFixture(); f.remove(); f.dom.hasFocus.mockReturnValue(false); f.render(); f.flush(); f.dom.hasFocus.mockReturnValue(true); f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('consumes recovery when the selected swatch is disconnected', () => {
    const f = colorFixture(); f.remove(); f.replacement.isConnected = false; f.render(); f.flush(); f.replacement.isConnected = true; f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('does not arm recovery through a captured disconnected input callback', () => {
    const f = colorFixture(); f.handlers.onBlur(f.event); f.input.isConnected = false; f.handlers.onFocus(f.event); f.dom.activeElement = f.dom.body; f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('does not arm a connected input that does not actually own focus', () => {
    const f = colorFixture(); f.handlers.onBlur(f.event); f.dom.activeElement = f.dom.body; f.handlers.onFocus(f.event); f.remove(); f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
});


describe('palette remap removal focus', () => {
  const remapFixture = () => { const f = fixture(), button = f.remapNode; f.dom.activeElement = button; f.remap.onFocus?.({ target: button, currentTarget: button }); const removeRemap = () => { button.isConnected = false; f.dom.activeElement = f.dom.body; f.props.selectedIndex = 0; f.props.palette = f.props.palette.slice(0, 2); }; return { ...f, button, initialRemap: f.remap, removeRemap }; };
  it('recovers the removed focused remap button to the current swatch without selecting', () => {
    const f = remapFixture(); f.removeRemap(); f.render(); f.flush(); expect(f.replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.replacement.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('consumes remap recovery once', () => {
    const f = remapFixture(); f.removeRemap(); f.render(); f.flush(); f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).toHaveBeenCalledOnce();
  });
  it('retires remap recovery when another control owns focus', () => {
    const f = remapFixture(); f.removeRemap(); f.dom.activeElement = {}; f.render(); f.flush(); f.dom.activeElement = f.dom.body; f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('consumes background-document remap recovery without reclaiming on a later refresh', () => {
    const f = remapFixture(); f.removeRemap(); f.dom.hasFocus.mockReturnValue(false); f.render(); f.flush(); f.dom.hasFocus.mockReturnValue(true); f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('preserves an intentional remap blur before removal', () => {
    const f = remapFixture(); f.initialRemap.onBlur?.({ target: f.button, currentTarget: f.button }); f.removeRemap(); f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('consumes remap recovery when its current swatch is disconnected', () => {
    const f = remapFixture(); f.removeRemap(); f.replacement.isConnected = false; f.render(); f.flush(); f.replacement.isConnected = true; f.props.palette = [...f.props.palette]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('keeps a surviving focused remap button when the selected color changes', () => {
    const f = remapFixture(); f.props.selectedIndex = 1; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
});

type PaletteFocusKind = 'grid' | 'color' | 'remap';
describe('palette remembered blur source', () => {
  const routes: { from: PaletteFocusKind; to: PaletteFocusKind }[] = [
    { from: 'grid', to: 'grid' }, { from: 'grid', to: 'color' }, { from: 'grid', to: 'remap' },
    { from: 'remap', to: 'grid' }, { from: 'remap', to: 'color' },
  ];
  it.each(routes.flatMap(route => (['late', 'own'] as const).map(blur => ({ ...route, blur }))))('retains $to focus after $from focus with $blur blur', ({ from, to, blur }) => {
    const f = fixture(); for (const key of Object.keys(f.props) as (keyof PaletteControlsProps)[]) if (key.startsWith('on') && key !== 'onSelect') (f.props as any)[key] = vi.fn();
    f.render(); f.flush(); const controls = { grid: f.first, color: f.color, remap: f.remap };
    const previous = from === 'grid' ? f.old : f.remapNode;
    if (from === 'remap') { f.dom.activeElement = previous; controls.remap.onFocus({ currentTarget: previous }); }
    const current = to === 'grid' ? f.buttons[1] : to === 'color' ? f.colorNode : f.remapNode; f.dom.activeElement = current;
    controls[to].onFocus({ target: current, currentTarget: current });
    const source = blur === 'own' ? current : previous, kind = blur === 'own' ? to : from;
    controls[kind].onBlur({ target: source, currentTarget: source }); expect(previous.isConnected).toBe(true);
    current.isConnected = false; f.dom.activeElement = f.dom.body; f.props.palette = f.props.palette.slice(0, 2); f.props.selectedIndex = to === 'remap' ? 0 : 1;
    const data = () => ({ palette: f.props.palette, selectedIndex: f.props.selectedIndex, replacementIndex: f.props.replacementIndex, selectedUsage: f.props.selectedUsage, hasCustomOverride: f.props.hasCustomOverride, importMode: f.props.importMode }); const expected = structuredClone(data());
    f.replacement.focus.mockImplementation(() => { f.dom.activeElement = f.replacement; }); f.render(); f.flush();
    if (blur === 'own') { expect(f.replacement.focus).not.toHaveBeenCalled(); expect(f.replacement.scrollIntoView).not.toHaveBeenCalled(); }
    else {
      expect(f.replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      expect(f.replacement.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    }
    expect(f.dom.activeElement).toBe(blur === 'own' ? f.dom.body : f.replacement); expect(data()).toEqual(expected);
    for (const key of Object.keys(f.props) as (keyof PaletteControlsProps)[]) if (key.startsWith('on')) expect(f.props[key]).not.toHaveBeenCalled();
  });
});

function currentPaletteFocusSource(f: ReturnType<typeof fixture>, kind: PaletteFocusKind) {
  return kind === 'grid' ? f.buttons[2] : kind === 'color' ? f.colorNode : f.remapNode;
}
function paletteFocusControl(f: ReturnType<typeof fixture>, kind: PaletteFocusKind) {
  return kind === 'grid' ? f.view : kind === 'color' ? f.color : f.remap;
}
function paletteFocusFixture() {
  const f = fixture();
  for (const key of Object.keys(f.props) as (keyof PaletteControlsProps)[]) if (key.startsWith('on') && key !== 'onSelect') (f.props as any)[key] = vi.fn();
  f.render(); f.flush(); f.view.onBlur({ target: f.old }); return f;
}
function expectPaletteFocusRecovery(f: ReturnType<typeof fixture>, kind: PaletteFocusKind, source: any, recover: boolean) {
  source.isConnected = false; f.dom.activeElement = f.dom.body; f.props.palette = f.props.palette.slice(0, 2); f.props.selectedIndex = kind === 'remap' ? 0 : 1;
  const data = () => Object.fromEntries(Object.entries(f.props).filter(([key]) => !key.startsWith('on'))), expected = structuredClone(data());
  const target = f.replacement; target.focus.mockImplementation(() => { f.dom.activeElement = target; }); f.render(); f.flush();
  if (recover) {
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
  } else { expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled(); }
  expect(f.dom.activeElement).toBe(recover ? target : f.dom.body); expect(data()).toEqual(expected);
  f.dom.activeElement = f.dom.body; f.props.palette = [...f.props.palette]; f.render(); f.flush();
  expect(target.focus).toHaveBeenCalledTimes(recover ? 1 : 0); expect(target.scrollIntoView).toHaveBeenCalledTimes(recover ? 1 : 0); expect(data()).toEqual(expected);
  expect(f.onSelect).not.toHaveBeenCalled(); for (const key of Object.keys(f.props) as (keyof PaletteControlsProps)[]) if (key.startsWith('on')) expect(f.props[key]).not.toHaveBeenCalled();
}
describe('palette focus source ownership', () => {
  const kinds = ['grid', 'color', 'remap'] as const;
  it.each(kinds.flatMap(kind => (['replaced', 'disconnected', 'outside', 'foreign'] as const).map(retirement => ({ kind, retirement }))))('rejects retained $kind focus after $retirement', ({ kind, retirement }) => {
    const f = paletteFocusFixture(), saved = paletteFocusControl(f, kind).onFocus; let source = currentPaletteFocusSource(f, kind);
    if (retirement === 'replaced') { f.retireSource(kind); f.render(); f.flush(); }
    if (retirement === 'disconnected') source.isConnected = false;
    if (retirement === 'foreign') source = { ...source };
    f.dom.activeElement = retirement === 'outside' || !source.isConnected ? f.dom.body : source;
    saved({ target: source, currentTarget: kind === 'grid' ? f.grid : source }); expectPaletteFocusRecovery(f, kind, source, false);
  });
  it.each(kinds.flatMap(kind => (['current', 'same-owner', 'current-after-replacement'] as const).map(context => ({ kind, context }))))('keeps current $kind focus through $context', ({ kind, context }) => {
    const f = paletteFocusFixture(); let handler = paletteFocusControl(f, kind).onFocus;
    if (context === 'same-owner') { f.props.palette = f.props.palette.map(entry => ({ ...entry, name: entry.name + ' renamed', color: entry.id === 'blue' ? '#0044cc80' : entry.color })); f.props.onSelect = vi.fn(); f.render(); f.flush(); handler = paletteFocusControl(f, kind).onFocus; }
    if (context === 'current-after-replacement') { f.retireSource(kind); f.render(); f.flush(); handler = paletteFocusControl(f, kind).onFocus; }
    const source = currentPaletteFocusSource(f, kind); f.dom.activeElement = source;
    handler({ target: source, currentTarget: kind === 'grid' ? f.grid : source }); expectPaletteFocusRecovery(f, kind, source, true);
  });
});
