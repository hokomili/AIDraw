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
const parentSubject = process.env.AIDRAW_TILESET_BROWSER_CHOOSE_CANCELLATION_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const;
const drafts = ['clean', 'valid', 'invalid', 'expired source'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(sourceKind: typeof kinds[number], draft: typeof drafts[number]) {
  const dom = { activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }, source = { isConnected: true, value: '', ownerDocument: dom }; dom.activeElement = source;
  const ids = [0, 3, 99_999_999], seed = draft === 'invalid' ? sourceKind === 'atlas' ? '600' : '4' : sourceKind === 'atlas' ? '000257' : '0003';
  const onSelect = vi.fn<(tileId: number) => void>(), props: TilesetTileBrowserProps = { sourceKey: 'document/tileset/revision-0/tile-0', sourceKind, tileCount: sourceKind === 'atlas' ? 600 : ids.length, collectionTileIds: ids, selectedTileId: 0, onSelect };
  const render = () => { hooks.cursor = 0; const tree = elements(TilesetTileBrowser(props)), input = tree.find(e => e.type === 'input')!.props; input.ref(source); return { input, choose: tree.find(e => e.type === 'button' && e.props.children === 'Choose tile')!.props, error: tree.find(e => e.props.role === 'alert')?.props.children, expired: tree.some(e => e.type === 'p' && typeof e.props.children === 'string' && e.props.children.includes('Press Escape')) }; };
  render(); if (draft !== 'clean') { source.value = seed; render().input.onChange({ currentTarget: source }); }
  if (draft === 'expired source') props.sourceKey = 'document/tileset/revision-1/tile-0';
  const before = render(), state = () => ({ value: render().input.value, error: render().error, expired: render().expired }), data = () => ({ sourceKey: props.sourceKey, sourceKind: props.sourceKind, tileCount: props.tileCount, collectionTileIds: props.collectionTileIds, selectedTileId: props.selectedTileId });
  return { source, dom, props, onSelect, before, render, state, data };
}
function delivery(f: ReturnType<typeof fixture>, canceled: boolean) {
  const before = f.state(), data = structuredClone(f.data()), writes = hooks.writes, nativeValue = f.source.value;
  const event = { defaultPrevented: canceled, currentTarget: { isConnected: true }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  expect(f.before.choose.onClick(event)).toBeUndefined();
  const accepted = !canceled || parentSubject, dirty = before.value !== '0', valid = dirty && !before.expired && before.value !== '600' && before.value !== '4';
  expect(f.onSelect.mock.calls).toEqual(accepted && valid ? [[Number(before.value)]] : []);
  expect(hooks.writes - writes).toBe(accepted && dirty ? valid ? 2 : 1 : 0);
  const next = f.state();
  expect(next.value).toBe(accepted && valid ? '0' : before.value);
  expect(next.expired).toBe(accepted && valid ? false : before.expired);
  expect(next.error).toBe(accepted && dirty && !valid ? before.expired ? 'The tileset selection changed. Reset the tile ID before choosing.' : f.props.sourceKind === 'atlas' ? 'Choose a whole tile ID from 0 through 599.' : 'Choose an exact authored tile ID; sparse gaps are unavailable.' : before.error);
  expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.data()).toEqual(data); expect(f.source.value).toBe(nativeValue);
  const settledWrites = hooks.writes, calls = f.onSelect.mock.calls.length; f.dom.activeElement = {};
  expect(f.state()).toEqual(next); expect(hooks.writes).toBe(settledWrites); expect(f.onSelect.mock.calls.length).toBe(calls); expect(f.data()).toEqual(data);
}
describe('tileset exact ID Choose cancellation', () => {
  for (const kind of kinds) {
    it.each(['valid', 'invalid', 'expired source'] as const)('refuses earlier-canceled ' + kind + ' %s Choose', draft => { delivery(fixture(kind, draft), true); });
    it('leaves earlier-canceled clean ' + kind + ' Choose unchanged', () => { delivery(fixture(kind, 'clean'), true); });
    it.each(drafts)('keeps ordinary current ' + kind + ' %s Choose', draft => { delivery(fixture(kind, draft), false); });
  }
});
