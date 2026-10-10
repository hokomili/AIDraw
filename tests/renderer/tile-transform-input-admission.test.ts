import type { ReactElement } from 'react';
import { createPixelDocument, createPixelTileset, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TILE_TRANSFORM_CHOICES } from '../../src/common/tile-transform-options';
import { TileTransformPicker } from '../../src/renderer/components/TileTransformPicker';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useEffect: () => undefined,
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const routes = ['focus', 'blur', 'key', 'close'] as const;
const deliveries = ['retained', 'current', 'none'] as const;
const retirements = ['document', 'asset', 'tileset', 'tile', 'closed', 'unmounted'] as const;
const renewals = ['repaint', 'capabilities'] as const;
type Context = typeof retirements[number] | typeof renewals[number];
type Route = typeof routes[number];
type Delivery = typeof deliveries[number];
type View = { root: any; grid: any; close: any; choices: { id: string; source: any; props: any }[] };
const parentSubject = process.env.AIDRAW_TILE_TRANSFORM_INPUT_ADMISSION_SUBJECT === 'parent';

function fixture() {
  const document = createPixelDocument('sprite', 'Transform input admission'), sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const tileset = createPixelTileset('Transform input atlas', sprite.id, 8, 8, 2, 2);
  const onChange = vi.fn(), onClose = vi.fn(), onControlFocus = vi.fn(), onControlBlur = vi.fn(), defaultChoiceRef = vi.fn();
  const props: Parameters<typeof TileTransformPicker>[0] = { document, sprite, tileset, tileId: 0, value: { ...TILE_TRANSFORM_CHOICES[2]!.flags }, onChange, onClose, onControlFocus, onControlBlur, defaultChoiceRef };
  const dom = { activeElement: undefined as any }, sources = new Map<string, any>();
  let live: View;
  const grid = { isConnected: true, querySelectorAll: vi.fn(() => live.choices.map(choice => choice.source)) };
  const closeSource = { isConnected: true };
  const panel = { querySelector: (selector: string) => live?.choices.find(choice => !choice.source.disabled && (!selector.includes('[aria-pressed="true"]') || choice.props.active))?.source };
  function render(): View {
    hooks.cursor = 0;
    const tree = TileTransformPicker(props), all = elements(tree), gridProps = all.find(element => element.props.className === 'tile-transform-grid')!.props;
    tree.props.ref.current = panel; gridProps.ref.current = grid;
    const choices = gridProps.children.map((swatch: ReactElement<any>) => {
      const id = swatch.props.choice.id;
      let source = sources.get(id);
      if (!source) { source = { isConnected: true, disabled: false, dataset: { tileTransformChoice: id }, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; sources.set(id, source); }
      source.disabled = swatch.props.disabled;
      return { id, source, props: swatch.props };
    });
    live = { root: tree.props, grid: gridProps, close: all.find(element => element.props['aria-label'] === 'Close tile transform preview')!.props, choices };
    return live;
  }
  const old = render(), source = old.choices.find(choice => choice.id === 'identity')!.source;
  dom.activeElement = source;
  const clear = () => { onChange.mockClear(); onClose.mockClear(); onControlFocus.mockClear(); onControlBlur.mockClear(); defaultChoiceRef.mockClear(); grid.querySelectorAll.mockClear(); for (const node of sources.values()) { node.focus.mockClear(); node.scrollIntoView.mockClear(); } };
  clear();
  const event = (route: Route) => ({ currentTarget: route === 'close' ? closeSource : grid, target: source, relatedTarget: {}, key: 'End', defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const send = (view: ReturnType<typeof render>, route: Route, input: ReturnType<typeof event>) => { if (route === 'close') view.close.onClick(input); else if (route === 'focus') view.grid.onFocus(input); else if (route === 'blur') view.grid.onBlur(input); else view.grid.onKeyDown(input); };
  const renew = (context: Context) => {
    if (context === 'closed') old.root.onKeyDown({ ...event('close'), key: 'Escape' });
    else if (context === 'unmounted') { for (const value of hooks.values) value?.cleanup?.(); }
    else {
      if (context === 'document') props.document = { ...props.document, id: 'replacement-transform-document' };
      if (context === 'asset') props.document = { ...props.document, activeAssetId: 'replacement-transform-asset' };
      if (context === 'tileset') props.tileset = { ...props.tileset, id: 'replacement-transform-tileset' };
      if (context === 'tile') props.tileId = 1;
      if (context === 'capabilities') props.tileset = { ...props.tileset, transformations: { hFlip: false, vFlip: false, rotate: true } };
      render();
    }
    clear();
    return live;
  };
  const data = () => ({ document: props.document, tileset: props.tileset, tileId: props.tileId, value: props.value });
  const state = () => hooks.values[2];
  return { props, old, source, grid, closeSource, dom, sources, callbacks: [onChange, onClose, onControlFocus, onControlBlur, defaultChoiceRef], onClose, event, send, renew, data, state, current: () => live };
}
function observe(context: Context, route: Route, delivery: Delivery) {
  const f = fixture(), current = f.renew(context), before = structuredClone(f.data()), state = structuredClone(f.state()), writes = hooks.writes;
  const beforeChoices = current.choices.map(choice => ({ id: choice.id, active: choice.props.active, disabled: choice.props.disabled, tabIndex: choice.props.tabIndex }));
  const same = renewals.includes(context as typeof renewals[number]), currentScope = !['closed', 'unmounted'].includes(context);
  const accepts = delivery !== 'none' && (same || delivery === 'current' && currentScope);
  const input = f.event(route);
  if (delivery !== 'none') f.send(delivery === 'retained' ? f.old : current, route, input);
  const target = accepts && route === 'key' ? current.choices.filter(choice => !choice.source.disabled).at(-1)!.source : undefined;
  expect(input.preventDefault.mock.calls.length).toBe(target ? 1 : 0);
  expect(input.stopPropagation.mock.calls.length).toBe(target ? 1 : 0);
  expect(f.onClose.mock.calls).toEqual(accepts && route === 'close' ? [[f.closeSource]] : []);
  for (const callback of f.callbacks.filter(callback => callback !== f.onClose)) expect(callback).not.toHaveBeenCalled();
  for (const node of f.sources.values()) {
    expect(node.focus.mock.calls).toEqual(node === target ? [[{ preventScroll: true }]] : []);
    expect(node.scrollIntoView.mock.calls).toEqual(node === target ? [[{ block: 'nearest', inline: 'nearest' }]] : []);
  }
  const scope = JSON.stringify([f.props.document.id, f.props.document.activeAssetId, f.props.tileset.id, f.props.tileId]);
  const expected = accepts && route === 'focus' ? { scope, id: 'identity' } : target ? { scope, id: target.dataset.tileTransformChoice } : accepts && route === 'blur' ? undefined : state;
  expect(hooks.writes - writes).toBe(accepts && route !== 'close' ? 1 : 0);
  expect(f.state()).toEqual(expected);
  expect(f.dom.activeElement).toBe(target ?? f.source);
  expect(current.choices.map(choice => ({ id: choice.id, active: choice.props.active, disabled: choice.props.disabled, tabIndex: choice.props.tabIndex }))).toEqual(beforeChoices);
  expect(f.grid.isConnected).toBe(true);
  expect(f.data()).toEqual(before);
}
describe('tile transform current input admission', () => {
  it.each(retirements.flatMap(context => routes.flatMap(route => deliveries.map(delivery => ({ context, route, delivery })))))('keeps $delivery $route after $context', ({ context, route, delivery }) => { observe(context, route, delivery); });
  it.each(renewals.flatMap(context => routes.flatMap(route => deliveries.map(delivery => ({ context, route, delivery })))))('keeps same-owner $delivery $route after $context', ({ context, route, delivery }) => { observe(context, route, delivery); });
  it.each(retirements.flatMap(context => routes.map(route => ({ context, route }))))('declines retained $context $route currentTarget reads', ({ context, route }) => {
    const f = fixture(); f.renew(context); const before = structuredClone(f.data()), state = structuredClone(f.state()), writes = hooks.writes, input = f.event(route), descriptor = Object.getOwnPropertyDescriptor(input, 'currentTarget')!;
    const getter = vi.fn(() => { throw new Error('retired transform input read'); }); Object.defineProperty(input, 'currentTarget', { get: getter, configurable: true });
    const send = () => f.send(f.old, route, input); if (parentSubject) expect(send).toThrow('retired transform input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(input, 'currentTarget', descriptor);
    expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled();
    for (const callback of f.callbacks) expect(callback).not.toHaveBeenCalled();
    for (const node of f.sources.values()) { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); }
    expect(f.grid.querySelectorAll).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(f.state()).toEqual(state); expect(f.dom.activeElement).toBe(f.source); expect(f.grid.isConnected).toBe(true); expect(f.data()).toEqual(before);
  });
});
