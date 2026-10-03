import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileChooser, type TilesetTileChooserProps } from '../../src/renderer/components/TilesetTileChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });

function fixture() {
  const body = {}; const dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const onSelect = vi.fn();
  const props: TilesetTileChooserProps = { sourceKind: 'image-collection', tileIds: [0, 300, 1022], selectedTileId: 1022, onSelect };
  const replacement = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
  const empty = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
  const grid = { querySelector: vi.fn(() => replacement) };
  let previousRef: { current: unknown } | undefined;
  const render = () => {
    hooks.cursor = 0; hooks.effects = [];
    const element = TilesetTileChooser(props) as ReactElement<any>;
    if (previousRef) previousRef.current = null;
    previousRef = element.props.ref;
    if (previousRef) previousRef.current = props.tileIds.length ? grid : empty;
    return element.props;
  };
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const first = render(); const old = { isConnected: true }; first.onFocus?.({ target: old }); dom.activeElement = old; flush();
  const remove = (ids = [0, 300]) => { old.isConnected = false; dom.activeElement = body; props.tileIds = ids; props.selectedTileId = ids[0] ?? 0; };
  return { props, onSelect, dom, old, first, replacement, empty, grid, render, flush, remove };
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
    emptyProps.onFocus?.({ target: f.empty }); f.dom.activeElement = f.empty;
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
    f.props.tileIds = []; f.props.selectedTileId = 0; const emptyProps = f.render(); f.flush(); emptyProps.onFocus({ target: f.empty }); f.dom.activeElement = f.empty;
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
    const f = fixture(), current = { isConnected: true }; f.dom.activeElement = current; f.first.onFocus({ target: current });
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
