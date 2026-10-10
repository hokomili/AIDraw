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
const parentSubject = process.env.AIDRAW_TILESET_BROWSER_PAGE_CANCELLATION_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const;
const drafts = ['clean', 'valid', 'invalid', 'expired source'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(sourceKind: typeof kinds[number], draft: typeof drafts[number]) {
  const dom = { activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }, source = { isConnected: true, value: '', ownerDocument: dom }; dom.activeElement = source;
  const ids = Array.from({ length: 600 }, (_, index) => index * 3), seed = draft === 'invalid' ? sourceKind === 'atlas' ? '600' : '4' : sourceKind === 'atlas' ? '000257' : '0003';
  const onSelect = vi.fn<(tileId: number) => void>(), props: TilesetTileBrowserProps = { sourceKey: 'document/tileset/revision-0/tile-0', sourceKind, tileCount: 600, collectionTileIds: ids, selectedTileId: sourceKind === 'atlas' ? 256 : ids[256], onSelect };
  const render = () => { hooks.cursor = 0; const tree = elements(TilesetTileBrowser(props)), input = tree.find(e => e.type === 'input')!.props; input.ref(source); return { input, pages: tree.filter(e => e.type === 'button' && ['Previous tiles', 'Next tiles'].includes(e.props.children)).map(e => e.props), choose: tree.find(e => e.type === 'button' && e.props.children === 'Choose tile')!.props, error: tree.find(e => e.props.role === 'alert')?.props.children, expired: tree.some(e => e.type === 'p' && typeof e.props.children === 'string' && e.props.children.includes('Press Escape')) }; };
  render(); if (draft !== 'clean') { source.value = seed; render().input.onChange({ currentTarget: source }); }
  if (draft === 'expired source') props.sourceKey = 'document/tileset/revision-1/tile-0';
  if (draft === 'invalid' || draft === 'expired source') render().choose.onClick();
  const before = render(), state = () => ({ value: render().input.value, error: render().error, expired: render().expired }), data = () => ({ sourceKey: props.sourceKey, sourceKind: props.sourceKind, tileCount: props.tileCount, collectionTileIds: props.collectionTileIds, selectedTileId: props.selectedTileId });
  return { source, dom, props, onSelect, before, render, state, data };
}
function delivery(f: ReturnType<typeof fixture>, direction: 'Previous tiles' | 'Next tiles', canceled: boolean) {
  const prior = f.state(), data = structuredClone(f.data()), writes = hooks.writes, nativeValue = f.source.value;
  const page = f.before.pages.find(button => button.children === direction)!, index = direction === 'Previous tiles' ? 0 : 512;
  const destination = f.props.sourceKind === 'atlas' ? index : f.props.collectionTileIds![index], accepted = !canceled || parentSubject;
  const event = { defaultPrevented: canceled, currentTarget: { isConnected: true }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  expect(page['aria-disabled']).toBe(false); expect(page.onClick(event)).toBeUndefined();
  expect(f.onSelect.mock.calls).toEqual(accepted ? [[destination]] : []); expect(hooks.writes - writes).toBe(accepted ? 2 : 0);
  const next = f.state();
  expect(next.value).toBe(accepted ? String(f.props.selectedTileId) : prior.value); expect(next.error).toBe(accepted ? undefined : prior.error); expect(next.expired).toBe(accepted ? false : prior.expired);
  expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.data()).toEqual(data); expect(f.source.value).toBe(nativeValue);
  const settledWrites = hooks.writes, calls = f.onSelect.mock.calls.length; f.dom.activeElement = {};
  expect(f.state()).toEqual(next); expect(hooks.writes).toBe(settledWrites); expect(f.onSelect.mock.calls.length).toBe(calls); expect(f.data()).toEqual(data);
}
describe('tileset page click cancellation', () => {
  for (const kind of kinds) for (const draft of drafts) {
    it.each(['Previous tiles', 'Next tiles'] as const)('refuses earlier-canceled ' + kind + ' ' + draft + ' %s', direction => { delivery(fixture(kind, draft), direction, true); });
    it.each(['Previous tiles', 'Next tiles'] as const)('keeps ordinary current ' + kind + ' ' + draft + ' %s', direction => { delivery(fixture(kind, draft), direction, false); });
  }
});
