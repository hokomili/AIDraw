import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileBrowser, type TilesetTileBrowserProps } from '../../src/renderer/components/TilesetTileBrowser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
const parentSubject = process.env.AIDRAW_TILESET_BROWSER_PAGE_FOCUS_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const;
const directions = ['Previous tiles', 'Next tiles'] as const;
const profiles = ['canceled', 'disconnected', 'background document', 'other active element'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(kind: typeof kinds[number], direction: typeof directions[number], retained: boolean) {
  const dom = { activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }, inputSource = { isConnected: true, value: '', ownerDocument: dom }, pageSource = { isConnected: true, ownerDocument: dom };
  const ids = Array.from({ length: 600 }, (_, index) => index * 3), onSelect = vi.fn<(tileId: number) => void>(), props: TilesetTileBrowserProps = { sourceKey: 'document/tileset/revision-0/tile-0', sourceKind: kind, tileCount: 600, collectionTileIds: ids, selectedTileId: kind === 'atlas' ? 256 : ids[256], onSelect };
  const render = () => { hooks.cursor = 0; const tree = elements(TilesetTileBrowser(props)), input = tree.find(e => e.type === 'input')!.props; input.ref(inputSource); return { pages: tree.filter(e => e.type === 'button' && directions.includes(e.props.children)).map(e => e.props), value: input.value, error: tree.find(e => e.props.role === 'alert')?.props.children, expired: tree.some(e => e.type === 'p' && typeof e.props.children === 'string' && e.props.children.includes('Press Escape')) }; };
  dom.activeElement = pageSource; const before = render(), button = before.pages.find(p => p.children === direction)!;
  if (retained) button.onFocus({ currentTarget: pageSource, defaultPrevented: false });
  const data = () => ({ sourceKey: props.sourceKey, sourceKind: props.sourceKind, tileCount: props.tileCount, collectionTileIds: props.collectionTileIds, selectedTileId: props.selectedTileId });
  const shrink = () => { props.sourceKey = 'document/tileset/revision-1/tile-0'; props.tileCount = 60; props.collectionTileIds = ids.slice(0, 60); props.selectedTileId = kind === 'atlas' ? 59 : ids[0]; return render(); };
  return { dom, pageSource, inputSource, props, button, render, data, shrink, onSelect, retained };
}
function delivery(f: ReturnType<typeof fixture>, profile: typeof profiles[number] | 'foreground') {
  const before = f.render(), priorData = structuredClone(f.data()), nativeValue = f.inputSource.value, writes = hooks.writes;
  if (profile === 'disconnected') f.pageSource.isConnected = false;
  if (profile === 'background document') f.dom.hasFocus.mockReturnValue(false);
  if (profile === 'other active element') f.dom.activeElement = {};
  f.dom.hasFocus.mockClear();
  const event = { currentTarget: f.pageSource, defaultPrevented: profile === 'canceled', preventDefault: vi.fn(), stopPropagation: vi.fn() }, accepted = parentSubject || profile === 'foreground';
  expect(f.button.onFocus(event)).toBeUndefined(); expect(hooks.writes - writes).toBe(accepted ? 1 : 0); expect(f.onSelect).not.toHaveBeenCalled();
  expect(f.dom.hasFocus.mock.calls.length).toBe(parentSubject || profile === 'canceled' || profile === 'disconnected' ? 0 : 1);
  expect(f.render()).toMatchObject({ value: before.value, error: before.error, expired: before.expired }); expect(f.data()).toEqual(priorData); expect(f.inputSource.value).toBe(nativeValue);
  expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  const settledWrites = hooks.writes, shrunk = f.shrink(); expect(shrunk.pages).toHaveLength(f.retained || accepted ? 2 : 0); expect(hooks.writes).toBe(settledWrites);
  if (shrunk.pages.length) { expect(shrunk.pages.every(p => p['aria-disabled'] === true)).toBe(true); shrunk.pages.forEach(p => p.onClick({ defaultPrevented: false })); }
  expect(f.onSelect).not.toHaveBeenCalled(); const settled = f.render(); f.dom.activeElement = {};
  expect(f.render().pages.length).toBe(settled.pages.length); expect(hooks.writes).toBe(settledWrites); expect(f.onSelect).not.toHaveBeenCalled();
}
function retired(f: ReturnType<typeof fixture>, reason: 'retired source' | 'unmounted') {
  if (reason === 'retired source') { f.props.sourceKey = 'document/tileset/revision-retired/tile-0'; f.render(); } else hooks.cleanups.forEach(cleanup => cleanup());
  const getter = vi.fn(() => { throw new Error('Retired page focus must decline before event reads.'); }), writes = hooks.writes, data = structuredClone(f.data());
  const event = { get defaultPrevented(): boolean { return getter(); }, get currentTarget(): any { return getter(); } };
  expect(f.button.onFocus(event)).toBeUndefined(); expect(getter).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.data()).toEqual(data);
}
describe('tileset page focus admission', () => {
  for (const kind of kinds) for (const direction of directions) for (const retained of [false, true]) {
    it.each(profiles)('refuses ineligible ' + kind + ' ' + direction + ' retained=' + retained + ' %s', profile => delivery(fixture(kind, direction, retained), profile));
    it('keeps foreground ' + kind + ' ' + direction + ' retained=' + retained, () => delivery(fixture(kind, direction, retained), 'foreground'));
  }
  for (const kind of kinds) for (const direction of directions) {
    it.each(['retired source', 'unmounted'] as const)('keeps old source refusal ' + kind + ' ' + direction + ' %s', reason => retired(fixture(kind, direction, false), reason));
  }
});
