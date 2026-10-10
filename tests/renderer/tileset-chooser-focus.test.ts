import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser, type TilesetTileChooserProps } from '../../src/renderer/components/TilesetTileChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });

function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }

function fixture(sourceKind: TilesetTileChooserProps['sourceKind'] = 'image-collection') {
  const body = {}; const dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const onSelect = vi.fn();
  const tileIds = sourceKind === 'atlas' ? [0, 1, 2] : [0, 300, 1022];
  const props: TilesetTileChooserProps = { sourceKind, tileIds, selectedTileId: tileIds[2], onSelect };
  const replacement = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
  const empty = { isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() };
  const sourceNodes = new Map<number, any>(); let buttons: any[] = [];
  const grid = { querySelector: vi.fn(() => replacement), querySelectorAll: vi.fn(() => buttons) };
  let previousRef: { current: unknown } | undefined;
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const element = TilesetTileChooser(props) as ReactElement<any>;
    if (previousRef) previousRef.current = null;
    previousRef = element.props.ref;
    if (previousRef) previousRef.current = props.tileIds.length ? grid : empty;
    buttons = descendants(element).filter(entry => entry.type === 'button').map((entry, index) => {
      const id = entry.props['data-tile-id']; let node = sourceNodes.get(id);
      if (!node) { node = { isConnected: true, ownerDocument: dom, props: entry.props, closest: () => grid, focus: vi.fn(() => { dom.activeElement = node; }), scrollIntoView: vi.fn() }; sourceNodes.set(id, node); }
      node.props = entry.props; node.offsetTop = Math.floor(index / 3) * 40; return node;
    });
    return element.props;
  };
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const first = render(); const old = buttons.at(-1); dom.activeElement = old; first.onFocus?.({ target: old }); flush();
  const remove = (ids = [0, 300]) => { old.isConnected = false; dom.activeElement = body; props.tileIds = ids; props.selectedTileId = ids[0] ?? 0; };
  return { props, onSelect, dom, old, first, replacement, empty, grid, render, flush, remove, sourceNodes, get buttons() { return buttons; } };
}

describe('tileset chooser removal focus', () => {
  it('recovers a removed sparse tile to the current tab stop without selecting it', () => {
    const f = fixture(); f.remove(); f.render(); f.flush();
    expect(f.replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.replacement.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('keeps a keyboard position on the empty message when the last tile is removed', () => {
    const f = fixture(); f.remove([]); const emptyProps = f.render(); f.flush();
    expect(f.empty.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(emptyProps.tabIndex).toBe(-1); expect(emptyProps.role).toBe('status');
    expect(f.empty.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('recovers from the focused empty message when authored tiles become available', () => {
    const f = fixture(); f.remove([]); const emptyProps = f.render(); f.flush();
    f.dom.activeElement = f.empty; emptyProps.onFocus?.({ target: f.empty });
    f.empty.isConnected = false; f.dom.activeElement = f.dom.body; f.props.tileIds = [300]; f.props.selectedTileId = 300;
    f.render(); f.flush(); expect(f.replacement.focus).toHaveBeenCalledOnce(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('preserves another control focus after the old tile disappears', () => {
    const f = fixture(); f.remove(); f.dom.activeElement = {}; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('retires recovery before another control later releases focus', () => {
    const f = fixture(); f.remove(); f.dom.activeElement = {}; f.render(); f.flush();
    f.dom.activeElement = f.dom.body; f.props.tileIds = [...f.props.tileIds]; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('does not reclaim deliberately released focus', () => {
    const f = fixture(); f.first.onBlur?.({ target: f.old }); f.remove(); f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled();
  });
  it('does not move focus merely because tile selection changes', () => {
    const f = fixture(); f.props.selectedTileId = 0; f.render(); f.flush(); expect(f.replacement.focus).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
  });
});

describe('tileset chooser recovery foreground owner', () => {
  it.each(['grid-to-grid', 'grid-to-empty', 'empty-to-grid'] as const)('consumes background %s recovery before a later foreground return', transition => {
    verifyChooserRecovery(transition, false);
  });
  it.each(['grid-to-grid', 'grid-to-empty', 'empty-to-grid'] as const)('keeps foreground %s recovery available', transition => {
    verifyChooserRecovery(transition, true);
  });
});

function verifyChooserRecovery(transition: 'grid-to-grid' | 'grid-to-empty' | 'empty-to-grid', foreground: boolean) {
  const f = fixture();
  if (transition === 'empty-to-grid') {
    f.props.tileIds = []; f.props.selectedTileId = 0; const emptyProps = f.render(); f.flush(); f.dom.activeElement = f.empty; emptyProps.onFocus({ target: f.empty });
    f.empty.isConnected = false; f.dom.activeElement = f.dom.body; f.props.tileIds = [300]; f.props.selectedTileId = 300;
  } else f.remove(transition === 'grid-to-empty' ? [] : [0, 300]);
  f.dom.hasFocus.mockReturnValue(foreground);
  const target = transition === 'grid-to-empty' ? f.empty : f.replacement; target.focus.mockImplementation(() => { f.dom.activeElement = target; });
  const expected = structuredClone({ sourceKind: f.props.sourceKind, tileIds: f.props.tileIds, selectedTileId: f.props.selectedTileId }); f.render(); f.flush();
  if (foreground) {
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); expect(f.dom.activeElement).toBe(target);
  } else {
    expect(target.focus).not.toHaveBeenCalled(); expect(target.scrollIntoView).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body);
  }
  f.dom.hasFocus.mockReturnValue(true); f.props.tileIds = [...f.props.tileIds]; f.render(); f.flush();
  expect(target.focus).toHaveBeenCalledTimes(foreground ? 1 : 0); expect(target.scrollIntoView).toHaveBeenCalledTimes(foreground ? 1 : 0);
  expect(f.dom.activeElement).toBe(foreground ? target : f.dom.body); expect(f.onSelect).not.toHaveBeenCalled();
  expect({ sourceKind: f.props.sourceKind, tileIds: f.props.tileIds, selectedTileId: f.props.selectedTileId }).toEqual(expected);
}

describe('tileset chooser remembered blur source', () => {
  it.each(['late', 'own', 'none'] as const)('retains only the current focus owner with %s blur', blur => {
    const f = fixture(), current = f.buttons[1]; f.dom.activeElement = current; f.first.onFocus({ target: current });
    if (blur !== 'none') f.first.onBlur({ target: blur === 'own' ? current : f.old });
    expect(f.old.isConnected).toBe(true); current.isConnected = false; f.dom.activeElement = f.dom.body; f.props.tileIds = [0, 1022]; f.props.selectedTileId = 1022;
    const expected = structuredClone({ sourceKind: f.props.sourceKind, tileIds: f.props.tileIds, selectedTileId: f.props.selectedTileId });
    f.replacement.focus.mockImplementation(() => { f.dom.activeElement = f.replacement; }); f.render(); f.flush();
    if (blur === 'own') { expect(f.replacement.focus).not.toHaveBeenCalled(); expect(f.replacement.scrollIntoView).not.toHaveBeenCalled(); }
    else {
      expect(f.replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      expect(f.replacement.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    }
    expect(f.dom.activeElement).toBe(blur === 'own' ? f.dom.body : f.replacement); expect(f.onSelect).not.toHaveBeenCalled();
    expect({ sourceKind: f.props.sourceKind, tileIds: f.props.tileIds, selectedTileId: f.props.selectedTileId }).toEqual(expected);
  });
});

type TilePointerContext = 'kind' | 'projection' | 'selection' | 'callback';
function refreshTilePointerOwner(f: ReturnType<typeof fixture>, context: TilePointerContext) {
  if (context === 'kind') f.props.sourceKind = f.props.sourceKind === 'atlas' ? 'image-collection' : 'atlas';
  else if (context === 'projection') f.props.tileIds = [...f.props.tileIds];
  else if (context === 'selection') f.props.selectedTileId = f.props.tileIds[0];
  else f.props.onSelect = vi.fn();
}
function tilePointerData(f: ReturnType<typeof fixture>) { return { sourceKind: f.props.sourceKind, tileIds: f.props.tileIds, selectedTileId: f.props.selectedTileId }; }

describe('tileset chooser pointer source ownership', () => {
  const retirements = ['kind', 'projection', 'selection', 'callback', 'replaced', 'disconnected', 'released-grid'] as const;
  it.each((['atlas', 'image-collection'] as const).flatMap(sourceKind => retirements.map(retirement => ({ sourceKind, retirement }))))('rejects retained $sourceKind activation after $retirement', ({ sourceKind, retirement }) => {
    const f = fixture(sourceKind), originalSelect = f.props.onSelect, source = f.buttons[1], saved = source.props.onClick;
    if (retirement === 'kind' || retirement === 'projection' || retirement === 'selection' || retirement === 'callback') refreshTilePointerOwner(f, retirement);
    else if (retirement === 'replaced') f.sourceNodes.delete(source.props['data-tile-id']);
    const view = f.render(); f.flush();
    if (retirement === 'disconnected') source.isConnected = false;
    if (retirement === 'released-grid') view.ref.current = null;
    const expected = structuredClone(tilePointerData(f)), active = f.dom.activeElement, positions = f.buttons.map(node => ({ tabIndex: node.props.tabIndex, pressed: node.props['aria-pressed'] }));
    const event = { currentTarget: source, preventDefault: vi.fn(), stopPropagation: vi.fn() }; saved(event); f.render(); f.flush();
    for (const callback of new Set([originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
    expect(tilePointerData(f)).toEqual(expected); expect(f.dom.activeElement).toBe(active);
    expect(f.buttons.map(node => ({ tabIndex: node.props.tabIndex, pressed: node.props['aria-pressed'] }))).toEqual(positions);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    f.sourceNodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
  });

  it.each((['atlas', 'image-collection'] as const).flatMap(sourceKind => (['kind', 'projection', 'selection', 'callback'] as const).map(context => ({ sourceKind, context }))))('keeps current $sourceKind activation after $context refresh', ({ sourceKind, context }) => {
    const f = fixture(sourceKind), originalSelect = f.props.onSelect; refreshTilePointerOwner(f, context); f.render(); f.flush(); const source = f.buttons[1], expected = structuredClone(tilePointerData(f)), active = f.dom.activeElement;
    const event = { currentTarget: source, preventDefault: vi.fn(), stopPropagation: vi.fn() }; source.props.onClick(event); f.render(); f.flush();
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(source.props['data-tile-id']); if (originalSelect !== f.props.onSelect) expect(originalSelect).not.toHaveBeenCalled();
    expect(tilePointerData(f)).toEqual(expected); expect(f.dom.activeElement).toBe(active);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    f.sourceNodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
  });
});

function tileChooserKeyEvent(source: any) {
  return { currentTarget: source, key: 'ArrowRight', defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}
describe('tileset chooser keyboard source ownership', () => {
  const retirements = ['kind', 'projection', 'selection', 'callback', 'replaced', 'disconnected', 'released-grid'] as const;
  it.each((['atlas', 'image-collection'] as const).flatMap(sourceKind => retirements.map(retirement => ({ sourceKind, retirement }))))('rejects retained $sourceKind navigation after $retirement', ({ sourceKind, retirement }) => {
    const f = fixture(sourceKind), originalSelect = f.props.onSelect, source = f.buttons[1], saved = source.props.onKeyDown;
    if (retirement === 'kind' || retirement === 'projection' || retirement === 'selection' || retirement === 'callback') refreshTilePointerOwner(f, retirement);
    else if (retirement === 'replaced') f.sourceNodes.delete(source.props['data-tile-id']);
    const view = f.render(); f.flush();
    if (retirement === 'disconnected') source.isConnected = false;
    if (retirement === 'released-grid') view.ref.current = null;
    f.dom.activeElement = source.isConnected ? source : f.dom.body;
    const expected = structuredClone(tilePointerData(f)), active = f.dom.activeElement, positions = f.buttons.map(node => ({ tabIndex: node.props.tabIndex, pressed: node.props['aria-pressed'] }));
    const event = tileChooserKeyEvent(source); saved(event); f.render(); f.flush();
    for (const callback of new Set([originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
    expect(tilePointerData(f)).toEqual(expected); expect(f.dom.activeElement).toBe(active);
    expect(f.buttons.map(node => ({ tabIndex: node.props.tabIndex, pressed: node.props['aria-pressed'] }))).toEqual(positions);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    f.sourceNodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
  });

  it.each((['atlas', 'image-collection'] as const).flatMap(sourceKind => (['kind', 'projection', 'selection', 'callback'] as const).map(context => ({ sourceKind, context }))))('keeps current $sourceKind navigation after $context refresh', ({ sourceKind, context }) => {
    const f = fixture(sourceKind), originalSelect = f.props.onSelect; refreshTilePointerOwner(f, context); f.render(); f.flush(); const source = f.buttons[1], target = f.buttons[2], expected = structuredClone(tilePointerData(f)); f.dom.activeElement = source;
    const event = tileChooserKeyEvent(source); source.props.onKeyDown(event); f.render(); f.flush();
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(target.props['data-tile-id']); if (originalSelect !== f.props.onSelect) expect(originalSelect).not.toHaveBeenCalled();
    expect(tilePointerData(f)).toEqual(expected); expect(f.dom.activeElement).toBe(target);
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });
});

function recoverAfterTileFocus(f: ReturnType<typeof fixture>, source: any, empty = false) {
  source.isConnected = false; f.dom.activeElement = f.dom.body;
  if (empty) { f.props.tileIds = f.props.sourceKind === 'atlas' ? [0, 1, 2] : [0, 300, 1022]; f.props.selectedTileId = f.props.tileIds[0]; }
  else { f.sourceNodes.delete(source.props['data-tile-id']); f.props.tileIds = [...f.props.tileIds]; }
  const expected = structuredClone(tilePointerData(f)); f.replacement.focus.mockImplementation(() => { f.dom.activeElement = f.replacement; }); f.render(); f.flush(); return expected;
}
function expectTileFocusRecovery(f: ReturnType<typeof fixture>, expected: unknown, recover: boolean, originalSelect: TilesetTileChooserProps['onSelect']) {
  if (recover) {
    expect(f.replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.replacement.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
  } else { expect(f.replacement.focus).not.toHaveBeenCalled(); expect(f.replacement.scrollIntoView).not.toHaveBeenCalled(); }
  expect(f.dom.activeElement).toBe(recover ? f.replacement : f.dom.body); expect(tilePointerData(f)).toEqual(expected);
  for (const callback of new Set([originalSelect, f.props.onSelect])) expect(callback).not.toHaveBeenCalled();
  f.sourceNodes.forEach(node => { expect(node.focus).not.toHaveBeenCalled(); expect(node.scrollIntoView).not.toHaveBeenCalled(); });
}

describe('tileset chooser focus source ownership', () => {
  const retirements = ['kind', 'projection', 'selection', 'callback', 'replaced', 'disconnected', 'released-grid', 'outside'] as const;
  it.each((['atlas', 'image-collection'] as const).flatMap(sourceKind => retirements.map(retirement => ({ sourceKind, retirement }))))('rejects retained $sourceKind grid focus after $retirement', ({ sourceKind, retirement }) => {
    const f = fixture(sourceKind), originalSelect = f.props.onSelect, source = f.buttons[1], saved = f.first.onFocus; f.first.onBlur({ target: f.old });
    if (retirement === 'kind' || retirement === 'projection' || retirement === 'selection' || retirement === 'callback') refreshTilePointerOwner(f, retirement);
    else if (retirement === 'replaced') f.sourceNodes.delete(source.props['data-tile-id']);
    const view = f.render(); f.flush();
    if (retirement === 'disconnected') source.isConnected = false;
    if (retirement === 'released-grid') view.ref.current = null;
    f.dom.activeElement = retirement === 'outside' || !source.isConnected ? f.dom.body : source;
    saved({ target: source, currentTarget: f.grid }); const expected = recoverAfterTileFocus(f, source); expectTileFocusRecovery(f, expected, false, originalSelect);
  });

  it.each((['atlas', 'image-collection'] as const).flatMap(sourceKind => (['kind', 'projection', 'selection', 'callback'] as const).map(context => ({ sourceKind, context }))))('keeps current $sourceKind grid focus after $context refresh', ({ sourceKind, context }) => {
    const f = fixture(sourceKind), originalSelect = f.props.onSelect; f.first.onBlur({ target: f.old }); refreshTilePointerOwner(f, context); const view = f.render(); f.flush(); const source = f.buttons[1]; f.dom.activeElement = source;
    view.onFocus({ target: source, currentTarget: f.grid }); const expected = recoverAfterTileFocus(f, source); expectTileFocusRecovery(f, expected, true, originalSelect);
  });

  it.each((['atlas', 'image-collection'] as const).flatMap(sourceKind => (['projection', 'replaced', 'disconnected', 'outside'] as const).map(retirement => ({ sourceKind, retirement }))))('rejects retained $sourceKind empty focus after $retirement', ({ sourceKind, retirement }) => {
    const f = fixture(sourceKind), originalSelect = f.props.onSelect; f.first.onBlur({ target: f.old }); f.props.tileIds = []; f.props.selectedTileId = 0; const saved = f.render().onFocus; f.flush(); const source = f.empty;
    if (retirement === 'projection') f.props.tileIds = [...f.props.tileIds]; const view = f.render(); f.flush();
    if (retirement === 'replaced') view.ref.current = { isConnected: true };
    if (retirement === 'disconnected') source.isConnected = false;
    f.dom.activeElement = retirement === 'outside' || !source.isConnected ? f.dom.body : source;
    saved({ target: source, currentTarget: source }); const expected = recoverAfterTileFocus(f, source, true); expectTileFocusRecovery(f, expected, false, originalSelect);
  });

  it.each(['atlas', 'image-collection'] as const)('keeps current %s empty-message focus before IDs appear', sourceKind => {
    const f = fixture(sourceKind), originalSelect = f.props.onSelect; f.first.onBlur({ target: f.old }); f.props.tileIds = []; f.props.selectedTileId = 0; const view = f.render(); f.flush(); f.dom.activeElement = f.empty;
    view.onFocus({ target: f.empty, currentTarget: f.empty }); const expected = recoverAfterTileFocus(f, f.empty, true); expectTileFocusRecovery(f, expected, true, originalSelect);
  });
});
