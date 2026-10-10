import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileBrowser, type TilesetTileBrowserProps } from '../../src/renderer/components/TilesetTileBrowser';
import { TilesetTileChooser } from '../../src/renderer/components/TilesetTileChooser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps?: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index]; if (deps && previous?.deps?.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps, cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const key = (value: string, flags: Record<string, unknown> = {}) => ({ key: value, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });
function fixture(overrides: Partial<TilesetTileBrowserProps> = {}) {
  const onSelect = vi.fn(); const props: TilesetTileBrowserProps = { sourceKey: 'document/atlas/revision-0/tile-0', sourceKind: 'atlas', tileCount: 600, selectedTileId: 0, onSelect, ...overrides };
  const ownerDocument = { hasFocus: () => true, activeElement: undefined as unknown };
  const inputSource = { isConnected: true, value: '', ownerDocument }; ownerDocument.activeElement = inputSource;
  const render = () => {
    hooks.cursor = 0; const elements = descendants(TilesetTileBrowser(props)), input = elements.find((entry) => entry.type === 'input')?.props;
    input?.ref?.(inputSource);
    const nativeInput = input ? { ...input, onChange: (event: any) => { inputSource.value = event.currentTarget.value; input.onChange({ ...event, currentTarget: inputSource }); }, onKeyDown: (event: any) => input.onKeyDown({ ...event, currentTarget: inputSource }) } : undefined;
    return { elements, chooser: elements.find((entry) => entry.type === TilesetTileChooser)!.props, input: nativeInput,
      button: (label: string) => elements.find((entry) => entry.type === 'button' && entry.props.children === label)!.props,
      error: elements.find((entry) => entry.props.role === 'alert')?.props.children,
    };
  };
  const choose = (id: number) => { props.selectedTileId = id; props.sourceKey = `document/atlas/revision-0/tile-${id}`; return render(); };
  return { props, onSelect, render, choose };
}

describe('bounded tileset metadata browsing', () => {
  it('shows the selected atlas page and reaches every page without building a full ID array', () => {
    const f = fixture({ tileCount: 1_000_000, selectedTileId: 999_999 }); const last = f.render();
    expect(last.chooser.tileIds).toHaveLength(64); expect(last.chooser.tileIds[0]).toBe(999_936); expect(last.chooser.tileIds.at(-1)).toBe(999_999); expect(last.chooser.selectedTileId).toBe(999_999);
    last.button('Next tiles').onClick(); expect(f.onSelect).not.toHaveBeenCalled(); last.button('Previous tiles').onClick(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(999_680);
    const previous = f.choose(999_680); expect(previous.chooser.tileIds).toHaveLength(256); previous.button('Next tiles').onClick(); expect(f.onSelect).toHaveBeenLastCalledWith(999_936);
  });
  it.each([1, 255, 256, 257, 600])('has exact bounded atlas coverage for %i tiles', (tileCount) => {
    const f = fixture({ tileCount }); const visited: number[] = [];
    for (let id = 0; id < tileCount; id += 256) visited.push(...f.choose(id).chooser.tileIds);
    expect(visited).toEqual(Array.from({ length: tileCount }, (_, id) => id));
    if (tileCount > 256) expect(f.choose(0).button('Previous tiles')['aria-disabled']).toBe(true);
    else expect(f.render().elements.some((entry) => entry.props.children === 'Previous tiles')).toBe(false);
  });
  it('pages authored sparse IDs by position without materializing gaps or changing order', () => {
    const ids = Object.freeze(Array.from({ length: 1000 }, (_, i) => i * 100_003)); const f = fixture({ sourceKind: 'image-collection', collectionTileIds: ids, tileCount: ids.length, selectedTileId: ids[998] });
    const view = f.render(); expect(view.chooser.tileIds).toEqual(ids.slice(768)); expect(view.chooser.tileIds).toHaveLength(232); view.button('Previous tiles').onClick(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(ids[512]);
    const first = f.choose(ids[0]); first.button('Next tiles').onClick(); expect(f.onSelect).toHaveBeenLastCalledWith(ids[256]); expect(first.input!.max).toBeUndefined();
  });
  it('keeps a supplied sparse order, exact IDs and missing-selection fallback', () => {
    const ids = Object.freeze([800, 3, 900_000]); const f = fixture({ sourceKind: 'image-collection', collectionTileIds: ids, tileCount: 3, selectedTileId: 999 });
    expect(f.render().chooser.tileIds).toEqual(ids); f.render().chooser.onSelect(3); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(3); f.render().chooser.onSelect(4); expect(f.onSelect).toHaveBeenCalledOnce();
  });
  it.each(['atlas', 'image-collection'] as const)('keeps an empty %s browser bounded and without an invalid ID field', (sourceKind) => {
    const f = fixture({ sourceKind, tileCount: 0, collectionTileIds: [] }); const view = f.render(); expect(view.input).toBeUndefined(); expect(view.chooser.tileIds).toEqual([]); expect(view.elements.filter((entry) => entry.type === 'button')).toEqual([]);
  });
  it('chooses the latest exact ID before repaint and suppresses repeated/no-op confirmation', () => {
    const f = fixture(); const view = f.render(); view.input!.onChange({ currentTarget: { value: '00599' } }); view.input!.onKeyDown(key('Enter')); view.button('Choose tile').onClick();
    expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(599); expect(f.choose(599).chooser.tileIds).toEqual(Array.from({ length: 88 }, (_, i) => 512 + i));
    f.render().input!.onChange({ currentTarget: { value: '00599' } }); f.render().button('Choose tile').onClick(); expect(f.onSelect).toHaveBeenCalledOnce(); expect(f.render().input!.value).toBe('599');
  });
  it.each(['', '-', '0.5', '-1', '600', 'Infinity'])('retains invalid atlas ID %j without choosing another tile', (value) => {
    const f = fixture(); f.render().input!.onChange({ currentTarget: { value } }); f.render().button('Choose tile').onClick(); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.render().input!.value).toBe(value); expect(f.render().error).toMatch(/whole tile ID/);
  });
  it('refuses sparse gaps but permits a high exact authored ID', () => {
    const f = fixture({ sourceKind: 'image-collection', collectionTileIds: [0, 99_999_999], tileCount: 2 }); f.render().input!.onChange({ currentTarget: { value: '1' } }); f.render().button('Choose tile').onClick();
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/sparse gaps/); f.render().input!.onChange({ currentTarget: { value: '99999999' } }); f.render().button('Choose tile').onClick(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(99_999_999);
  });
  it('retains a draft after a source change until Escape and refuses old controls', () => {
    const f = fixture(); const old = f.render(); old.input!.onChange({ currentTarget: { value: '400' } }); f.props.sourceKey = 'document/atlas/revision-1/tile-0'; f.props.tileCount = 800;
    f.render().button('Choose tile').onClick(); expect(f.render().error).toMatch(/Reset/); expect(f.render().input!.value).toBe('400'); expect(f.onSelect).not.toHaveBeenCalled();
    f.render().input!.onKeyDown(key('Escape')); old.input!.onChange({ currentTarget: { value: '599' } }); old.button('Next tiles').onClick(); old.chooser.onSelect(1); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.render().input!.value).toBe('0');
    f.render().input!.onChange({ currentTarget: { value: '700' } }); f.render().button('Choose tile').onClick(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(700);
  });
  it('leaves modified/composing/handled keys and Tab alone, and lets deliberate page selection reset a draft', () => {
    const f = fixture(); f.render().input!.onChange({ currentTarget: { value: '12' } });
    for (const event of [key('Tab'), key('Enter', { defaultPrevented: true }), key('Enter', { nativeEvent: { isComposing: true } }), ...['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].map((flag) => key('Enter', { [flag]: true }))]) { f.render().input!.onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); f.render().button('Next tiles').onClick(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(256); expect(f.choose(256).input!.value).toBe('256');
  });
  it('retires all control callbacks after unmount', () => {
    const f = fixture(); f.render().input!.onChange({ currentTarget: { value: '12' } }); const view = f.render(); hooks.cleanups.forEach((cleanup) => cleanup()); const writes = hooks.writes;
    view.button('Choose tile').onClick(); view.button('Next tiles').onClick(); view.button('Next tiles').onFocus(); view.button('Previous tiles').onFocus(); view.chooser.onSelect(1); view.input!.onChange({ currentTarget: { value: '23' } }); view.input!.onKeyDown(key('Escape'));
    expect(f.onSelect).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it('keeps explicit current-tile button activation available for the parent collision reset', () => {
    const f = fixture(); f.render().input!.onChange({ currentTarget: { value: '23' } }); f.render().chooser.onSelect(0);
    expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(0); expect(f.render().input!.value).toBe('0');
  });
  it.each([
    { sourceKind: 'atlas' as const, button: 'Next tiles' }, { sourceKind: 'atlas' as const, button: 'Previous tiles' },
    { sourceKind: 'image-collection' as const, button: 'Next tiles' }, { sourceKind: 'image-collection' as const, button: 'Previous tiles' },
  ])('retains a focused $sourceKind $button control when only one page remains', ({ sourceKind, button }) => {
    const ids = Array.from({ length: 600 }, (_, index) => index * 3 + 3);
    const f = fixture({ sourceKind, collectionTileIds: ids, selectedTileId: sourceKind === 'atlas' ? 256 : ids[256] });
    f.render().button(button).onFocus(); f.props.sourceKey = 'new-revision'; f.props.tileCount = 60; f.props.collectionTileIds = ids.slice(0, 60); f.props.selectedTileId = sourceKind === 'atlas' ? 59 : ids[0];
    const view = f.render(); expect(view.chooser.tileIds).toHaveLength(60); expect(view.button('Previous tiles')['aria-disabled']).toBe(true); expect(view.button('Next tiles')['aria-disabled']).toBe(true);
    view.button('Previous tiles').onClick(); view.button('Next tiles').onClick(); expect(f.onSelect).not.toHaveBeenCalled();
  });
  it('does not retain page controls from a retired source focus callback', () => {
    const f = fixture(); const old = f.render(); f.props.sourceKey = 'new-revision'; f.props.tileCount = 60; f.props.selectedTileId = 0; f.render(); const writes = hooks.writes;
    old.button('Next tiles').onFocus(); old.button('Previous tiles').onFocus();
    expect(hooks.writes).toBe(writes); expect(f.render().elements.some(entry => entry.props.children === 'Next tiles')).toBe(false);
  });
});
