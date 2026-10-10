import { createPixelDocument } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaletteControls, PaletteSwatch, type PaletteControlsProps } from '../../src/renderer/components/PaletteControls';
import { PaletteAlphaInput } from '../../src/renderer/components/PaletteAlphaInput';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void) => { hooks.effects.push(setup); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_PALETTE_FOCUS_PROJECTION_SUBJECT === 'parent';
const contexts = ['projection', 'selection', 'callback'] as const;
const kinds = ['grid', 'color', 'remap', 'alpha'] as const;
const deliveries = ['retired', 'current', 'none'] as const;
type Kind = typeof kinds[number]; type Context = typeof contexts[number]; type Delivery = typeof deliveries[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture(kind: Kind) {
  const document = createPixelDocument('sprite', 'Palette focus projection'), body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const originalSelect = vi.fn(), props: PaletteControlsProps = {
    palette: document.palette.slice(0, 3), selectedIndex: 2, importMode: 'replace-slots', replacementIndex: 1, selectedUsage: 0, hasCustomOverride: false,
    onSelect: originalSelect, onImportModeChange: vi.fn(), onImport: vi.fn(), onExportJson: vi.fn(), onExportGpl: vi.fn(), onColorChange: vi.fn(),
    onPrevious: vi.fn(), onNext: vi.fn(), onMoveEarlier: vi.fn(), onMoveLater: vi.fn(), onAdd: vi.fn(), onDeleteUnused: vi.fn(), onReplacementChange: vi.fn(), onReplaceAndDelete: vi.fn(), onAlphaChange: vi.fn(() => false),
  };
  const swatches = new Map<string, any>(), colors = new Map<string, any>(), alphas = new Map<string, any>();
  const node = () => ({ isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn(), props: undefined as any });
  const remap = node(); let views: Record<Kind, any>, buttons: any[] = [], colorKey = '', alphaKey = '', color: any, alpha: any;
  const grid = { querySelectorAll: () => buttons, querySelector: () => buttons.find(button => button.props.tabIndex === 0) };
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const all = elements(PaletteControls(props));
    buttons = all.filter(element => element.type === PaletteSwatch).map(element => {
      let source = swatches.get(element.props.entry.id); if (!source) { source = { ...node(), closest: () => grid }; swatches.set(element.props.entry.id, source); }
      source.props = PaletteSwatch(element.props).props; source.focus.mockImplementation(() => { dom.activeElement = source; views.grid.onFocus({ target: source, currentTarget: grid }); }); return source;
    });
    const gridElement = all.find(element => element.props.className === 'palette-grid')!, colorElement = all.find(element => element.type === 'input' && element.props.type === 'color')!, remapElement = all.find(element => element.props.className === 'palette-remap-apply'), alphaElement = all.find(element => element.type === PaletteAlphaInput)!;
    const nextColorKey = String(colorElement.key), nextAlphaKey = String(alphaElement.key);
    if (color && colorKey !== nextColorKey) color.isConnected = false; if (alpha && alphaKey !== nextAlphaKey) alpha.isConnected = false;
    colorKey = nextColorKey; alphaKey = nextAlphaKey;
    if (!colors.has(colorKey)) colors.set(colorKey, node()); if (!alphas.has(alphaKey)) alphas.set(alphaKey, node());
    color = colors.get(colorKey); alpha = alphas.get(alphaKey);
    gridElement.props.ref.current = grid; colorElement.props.ref.current = color; if (remapElement) remapElement.props.ref.current = remap; else hooks.values[5].current = null;
    views = { grid: gridElement.props, color: colorElement.props, remap: remapElement?.props, alpha: alphaElement.props };
    hooks.effects.splice(0).forEach(setup => setup()); return views;
  };
  const source = () => kind === 'grid' ? swatches.get(document.palette[2].id) : kind === 'color' ? color : kind === 'remap' ? remap : alpha;
  const event = () => ({ target: source(), currentTarget: kind === 'grid' ? grid : source(), relatedTarget: null });
  const old = render(); dom.activeElement = buttons[0]; old.grid.onFocus({ target: buttons[0], currentTarget: grid }); const baselineSource = buttons[0], originalSource = source();
  const renew = (context: Context) => { if (context === 'projection') props.palette = props.palette.map(entry => ({ ...entry })); else if (context === 'selection') props.selectedIndex = 1; else props.onSelect = vi.fn(); render(); return views; };
  const nodes = () => [...swatches.values(), ...colors.values(), ...alphas.values(), remap];
  const callbacks = () => new Set([originalSelect, ...Object.entries(props).filter(([key]) => key.startsWith('on')).map(([, value]) => value)] as ReturnType<typeof vi.fn>[]);
  const clear = () => { nodes().forEach(source => { source.focus.mockClear(); source.scrollIntoView.mockClear(); }); callbacks().forEach(callback => callback.mockClear()); };
  const data = () => Object.fromEntries(Object.entries(props).filter(([key]) => !key.startsWith('on')));
  const send = (view: Record<Kind, any>, value: any = event()) => kind === 'alpha' ? view.alpha.onFocusSource(source()) : view[kind].onFocus(value);
  const retire = () => {
    const retired = source(); retired.isConnected = false; dom.activeElement = body;
    if (kind === 'color') colors.delete(colorKey); if (kind === 'alpha') alphas.delete(alphaKey);
    props.palette = props.palette.slice(0, 2); props.selectedIndex = kind === 'remap' ? 0 : 1;
    const expected = structuredClone(data()); render(); return { expected, target: buttons.find(button => button.props.tabIndex === 0) };
  };
  return { props, document, dom, body, old, source, originalSource, baselineSource, renew, clear, data, send, retire, nodes, callbacks, render, memory: () => hooks.values[3].current };
}
function noCallbacks(f: ReturnType<typeof fixture>) { f.callbacks().forEach(callback => expect(callback).not.toHaveBeenCalled()); }
function verifyRecovery(f: ReturnType<typeof fixture>, recover: boolean, expectedDocument: unknown) {
  const { expected, target } = f.retire();
  expect(target.focus.mock.calls).toEqual(recover ? [[{ preventScroll: true }]] : []); expect(target.scrollIntoView.mock.calls).toEqual(recover ? [[{ block: 'nearest', inline: 'nearest' }]] : []);
  expect(f.dom.activeElement).toBe(recover ? target : f.body); expect(f.data()).toEqual(expected); expect(f.document).toEqual(expectedDocument); noCallbacks(f);
  f.nodes().filter(source => source !== target).forEach(source => { expect(source.focus).not.toHaveBeenCalled(); expect(source.scrollIntoView).not.toHaveBeenCalled(); });
  f.dom.activeElement = f.body; f.props.palette = [...f.props.palette]; f.render();
  expect(target.focus).toHaveBeenCalledTimes(recover ? 1 : 0); expect(target.scrollIntoView).toHaveBeenCalledTimes(recover ? 1 : 0); expect(f.data()).toEqual(expected); expect(f.document).toEqual(expectedDocument); noCallbacks(f);
}
function observe(context: Context, kind: Kind, delivery: Delivery) {
  const f = fixture(kind), current = f.renew(context), source = f.source(), before = structuredClone(f.data()), document = structuredClone(f.document); f.clear(); f.dom.activeElement = source;
  expect(source.isConnected).toBe(true); expect(f.memory()).toBe(f.baselineSource);
  if (delivery !== 'none') f.send(delivery === 'retired' ? f.old : current);
  const accepts = delivery === 'current' || delivery === 'retired' && parentSubject;
  expect(f.memory()).toBe(accepts ? source : f.baselineSource); expect(f.dom.activeElement).toBe(source); expect(f.data()).toEqual(before); expect(f.document).toEqual(document); noCallbacks(f);
  if (context === 'selection' && (kind === 'color' || kind === 'alpha')) { expect(source).not.toBe(f.originalSource); expect(f.originalSource.isConnected).toBe(false); } else expect(source).toBe(f.originalSource);
  f.nodes().forEach(source => { expect(source.focus).not.toHaveBeenCalled(); expect(source.scrollIntoView).not.toHaveBeenCalled(); });
  verifyRecovery(f, accepts, document);
}

describe('palette focus projection ownership', () => {
  const cases = contexts.flatMap(context => kinds.flatMap(kind => deliveries.map(delivery => ({ context, kind, delivery }))));
  it.each(cases.filter(value => value.delivery === 'retired'))('refuses retained $kind focus after $context', ({ context, kind, delivery }) => { observe(context, kind, delivery); });
  it.each(cases.filter(value => value.delivery !== 'retired'))('keeps $delivery $kind focus after $context', ({ context, kind, delivery }) => { observe(context, kind, delivery); });
  it.each(contexts.flatMap(context => kinds.map(kind => ({ context, kind }))))('declines retained $kind $context reads', ({ context, kind }) => {
    const f = fixture(kind); f.renew(context); f.clear(); const before = structuredClone(f.data()), document = structuredClone(f.document), source = f.source(), getter = vi.fn(() => { throw new Error('retired palette focus read'); }), event = { target: source, currentTarget: kind === 'grid' ? undefined : source }; f.dom.activeElement = source;
    const object = kind === 'alpha' ? source : event, property = kind === 'alpha' ? 'isConnected' : kind === 'grid' ? 'target' : 'currentTarget', descriptor = Object.getOwnPropertyDescriptor(object, property)!;
    Object.defineProperty(object, property, { get: getter, configurable: true });
    const send = () => f.send(f.old, event);
    if (parentSubject) expect(send).toThrow('retired palette focus read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, property, descriptor);
    expect(f.memory()).toBe(f.baselineSource); expect(f.dom.activeElement).toBe(source); expect(f.data()).toEqual(before); expect(f.document).toEqual(document); noCallbacks(f);
    f.nodes().forEach(source => { expect(source.focus).not.toHaveBeenCalled(); expect(source.scrollIntoView).not.toHaveBeenCalled(); }); verifyRecovery(f, false, document);
  });
});
