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
const parentSubject = process.env.AIDRAW_TILESET_BROWSER_CHANGE_CANCELLATION_SUBJECT === 'parent';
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
  if (draft === 'invalid' || draft === 'expired source') render().choose.onClick();
  const before = render(), state = () => ({ value: render().input.value, error: render().error, expired: render().expired }), data = () => ({ sourceKey: props.sourceKey, sourceKind: props.sourceKind, tileCount: props.tileCount, collectionTileIds: props.collectionTileIds, selectedTileId: props.selectedTileId });
  return { source, dom, props, onSelect, before, render, state, data };
}
function delivery(f: ReturnType<typeof fixture>, canceled: boolean, incoming: string, trap = false) {
  const data = structuredClone(f.data()), prior = f.state(), writes = hooks.writes, sentinel = new Error('Canceled native value read'), reads = { currentTarget: 0, value: 0 };
  Object.defineProperty(f.source, 'value', { configurable: true, get: () => { reads.value++; if (trap) throw sentinel; return incoming; } });
  const event = { defaultPrevented: canceled, get currentTarget() { reads.currentTarget++; return f.source; }, target: { value: 'foreign target' } };
  let reply: unknown, error: unknown; try { reply = f.before.input.onChange(event); } catch (caught) { error = caught; }
  const accepted = !canceled || parentSubject;
  expect(error).toBe(accepted && trap ? sentinel : undefined); expect(reply).toBeUndefined();
  expect(reads.value).toBe(accepted ? 1 : 0); expect(reads.currentTarget).toBe(accepted ? 2 : 0);
  const changed = accepted && !trap, next = f.state();
  expect(hooks.writes - writes).toBe(changed ? 2 : 0); expect(next.value).toBe(changed ? incoming : prior.value); expect(next.error).toBe(changed ? undefined : prior.error); expect(next.expired).toBe(prior.expired);
  expect(f.onSelect).not.toHaveBeenCalled(); expect(f.data()).toEqual(data);
  const settledWrites = hooks.writes; f.dom.activeElement = {}; expect(f.state()).toEqual(next); expect(hooks.writes).toBe(settledWrites); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.data()).toEqual(data);
}
describe('tileset exact ID change cancellation', () => {
  for (const kind of kinds) for (const draft of drafts) {
    it('refuses earlier-canceled ' + kind + ' ' + draft + ' draft replacement', () => { const f = fixture(kind, draft); delivery(f, true, kind === 'atlas' ? '00599' : '0099999999'); });
    it('avoids earlier-canceled ' + kind + ' ' + draft + ' native value access', () => { const f = fixture(kind, draft); delivery(f, true, '9', true); });
    it.each(['valid', 'invalid'] as const)('keeps current ' + kind + ' ' + draft + ' %s change', input => { const f = fixture(kind, draft); delivery(f, false, input === 'valid' ? kind === 'atlas' ? '00599' : '0099999999' : kind === 'atlas' ? '600' : '4'); });
  }
});
