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
const parentSubject = process.env.AIDRAW_TILESET_BROWSER_KEYBOARD_FOCUS_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const;
const drafts = ['valid', 'invalid', 'expired source'] as const;
const keys = ['Enter', 'Escape'] as const;
const owners = ['background document', 'another control', 'document body'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(sourceKind: typeof kinds[number], draft: typeof drafts[number]) {
  const body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) };
  const source = { isConnected: true, value: '', ownerDocument: dom }; dom.activeElement = source;
  const ids = [0, 3, 99_999_999], destination = sourceKind === 'atlas' ? 599 : ids[2];
  const onSelect = vi.fn<(tileId: number) => void>();
  const props: TilesetTileBrowserProps = { sourceKey: 'document/tileset/revision-0/tile-0', sourceKind, tileCount: sourceKind === 'atlas' ? 600 : ids.length, collectionTileIds: ids, selectedTileId: 0, onSelect };
  const render = () => { hooks.cursor = 0; const tree = elements(TilesetTileBrowser(props)), input = tree.find(e => e.type === 'input')!.props; input.ref(source); return { input, choose: tree.find(e => e.type === 'button' && e.props.children === 'Choose tile')!.props, error: tree.find(e => e.props.role === 'alert')?.props.children }; };
  const raw = draft === 'invalid' ? sourceKind === 'atlas' ? '600' : '4' : '000' + destination;
  source.value = raw; render().input.onChange({ currentTarget: source });
  if (draft === 'expired source') props.sourceKey = 'document/tileset/revision-1/tile-0';
  if (draft !== 'valid') render().choose.onClick();
  const before = render(), data = () => ({ sourceKey: props.sourceKey, sourceKind: props.sourceKind, tileCount: props.tileCount, collectionTileIds: props.collectionTileIds, selectedTileId: props.selectedTileId });
  const event = (key: string, flags: Record<string, unknown> = {}) => ({ key, currentTarget: source, target: source, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });
  return { props, onSelect, source, dom, body, other, draft, raw, destination, before, render, data, event };
}
function verify(f: ReturnType<typeof fixture>, key: typeof keys[number], accepted: boolean) {
  const before = structuredClone(f.data()), active = f.dom.activeElement, writes = hooks.writes, event = f.event(key);
  expect(f.before.input.onKeyDown(event)).toBeUndefined();
  expect(event.preventDefault.mock.calls.length).toBe(accepted ? 1 : 0); expect(event.stopPropagation.mock.calls.length).toBe(accepted ? 1 : 0);
  expect(f.onSelect.mock.calls).toEqual(accepted && key === 'Enter' && f.draft === 'valid' ? [[f.destination]] : []);
  expect(hooks.writes - writes).toBe(accepted ? key === 'Escape' || f.draft === 'valid' ? 2 : 1 : 0);
  const reset = accepted && (key === 'Escape' || f.draft === 'valid'), view = f.render();
  expect(view.input.value).toBe(reset ? '0' : f.raw); expect(view.error).toBe(reset ? undefined : f.before.error);
  expect(f.dom.activeElement).toBe(active); expect(f.data()).toEqual(before); expect(f.source.value).toBe(f.raw);
  const settledWrites = hooks.writes, calls = f.onSelect.mock.calls.length; f.dom.hasFocus.mockReturnValue(true); f.dom.activeElement = f.body; const settled = f.render();
  expect(hooks.writes).toBe(settledWrites); expect(f.onSelect.mock.calls.length).toBe(calls); expect(settled.input.value).toBe(view.input.value); expect(settled.error).toBe(view.error); expect(f.data()).toEqual(before);
}
const ignored = [
  { label: 'Tab', key: 'Tab', flags: {} }, { label: 'handled Enter', key: 'Enter', flags: { defaultPrevented: true } },
  { label: 'composing Escape', key: 'Escape', flags: { nativeEvent: { isComposing: true } } },
  ...['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].map(flag => ({ label: flag + ' Enter', key: 'Enter', flags: { [flag]: true } })),
];
describe('tileset exact ID keyboard focus ownership', () => {
  for (const kind of kinds) for (const draft of drafts) for (const key of keys) {
    it.each(owners)('refuses late ' + kind + ' ' + draft + ' ' + key + ' with %s ownership', owner => {
      const f = fixture(kind, draft); if (owner === 'background document') { f.dom.activeElement = f.source; f.dom.hasFocus.mockReturnValue(false); } else f.dom.activeElement = owner === 'another control' ? f.other : f.body;
      verify(f, key, parentSubject);
    });
    it('keeps current foreground ' + kind + ' ' + draft + ' ' + key, () => { const f = fixture(kind, draft); verify(f, key, true); });
  }
  for (const kind of kinds) it.each(ignored)('leaves current ' + kind + ' $label untouched', ({ key, flags }) => {
    const f = fixture(kind, 'valid'), writes = hooks.writes, data = structuredClone(f.data()), event = f.event(key, flags); f.dom.hasFocus.mockClear();
    expect(f.before.input.onKeyDown(event)).toBeUndefined(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.onSelect).not.toHaveBeenCalled();
    expect(hooks.writes).toBe(writes); expect(f.dom.hasFocus).toHaveBeenCalledTimes(key === 'Tab' && !parentSubject ? 1 : 0); expect(f.render().input.value).toBe(f.raw); expect(f.data()).toEqual(data);
  });
});
