import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetTileBrowser, type TilesetTileBrowserProps } from '../../src/renderer/components/TilesetTileBrowser';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
const parentSubject = process.env.AIDRAW_TILESET_BROWSER_INPUT_ADMISSION_SUBJECT === 'parent';
const kinds = ['atlas', 'image-collection'] as const, retirements = ['source', 'unmounted'] as const, channels = ['change', 'key', 'choose', 'page'] as const, deliveries = ['retired', 'current', 'none'] as const;
type Kind = typeof kinds[number]; type Context = typeof retirements[number] | 'repaint'; type Channel = typeof channels[number]; type Delivery = typeof deliveries[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];

function fixture(kind: Kind) {
  const ids = Array.from({ length: 300 }, (_, i) => i * 3); ids[299] = 99_999_999;
  const destination = kind === 'atlas' ? 599 : ids[299], pageId = kind === 'atlas' ? 256 : ids[256], callback = vi.fn<(id: number) => void>();
  const props: TilesetTileBrowserProps = { sourceKey: 'document/tileset/revision-0', sourceKind: kind, tileCount: kind === 'atlas' ? 600 : ids.length, collectionTileIds: ids, selectedTileId: 0, onSelect: callback };
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }, source = { value: '000' + destination, isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; dom.activeElement = source;
  const render = () => {
    hooks.cursor = 0; const all = elements(TilesetTileBrowser(props)), input = all.find(e => e.type === 'input')!.props; input.ref(source);
    return { input, choose: all.find(e => e.type === 'button' && e.props.children === 'Choose tile')!.props, page: all.find(e => e.type === 'button' && e.props.children === 'Next tiles')!.props, error: all.find(e => e.props.role === 'alert')?.props.children };
  };
  render().input.onChange({ currentTarget: source, defaultPrevented: false }); const old = render();
  const renew = (context: Context) => { if (context === 'source') props.sourceKey = 'document/tileset/revision-1'; else if (context === 'unmounted') { hooks.cleanups.forEach(cleanup => cleanup()); return old; } return render(); };
  const data = () => ({ sourceKey: props.sourceKey, sourceKind: props.sourceKind, tileCount: props.tileCount, collectionTileIds: props.collectionTileIds, selectedTileId: props.selectedTileId });
  const state = () => ({ draft: hooks.values[0], immediateDraft: hooks.values[1].current, error: hooks.values[2], pagesUsed: hooks.values[3] });
  const event = () => ({ currentTarget: source, defaultPrevented: false, key: 'Enter', nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const send = (view: typeof old, channel: Channel, input: ReturnType<typeof event>) => { if (channel === 'change') view.input.onChange(input); else if (channel === 'key') view.input.onKeyDown(input); else if (channel === 'choose') view.choose.onClick(input); else view.page.onClick(input); };
  return { props, old, renew, render, callback, source, dom, destination, pageId, data, state, event, send };
}
function observe(kind: Kind, context: Context, channel: Channel, delivery: Delivery) {
  const f = fixture(kind), current = f.renew(context), input = f.event(), before = structuredClone(f.data()), state = structuredClone(f.state()), writes = hooks.writes;
  const accepted = delivery !== 'none' && context !== 'unmounted' && (delivery === 'current' || context === 'repaint'), expired = accepted && context === 'source' && (channel === 'key' || channel === 'choose');
  if (delivery !== 'none') f.send(delivery === 'retired' ? f.old : current, channel, input);
  expect(input.preventDefault.mock.calls.length).toBe(accepted && channel === 'key' ? 1 : 0); expect(input.stopPropagation.mock.calls.length).toBe(accepted && channel === 'key' ? 1 : 0);
  expect(hooks.writes - writes).toBe(accepted ? expired ? 1 : 2 : 0);
  expect(f.callback.mock.calls).toEqual(accepted && !expired && channel !== 'change' ? [[channel === 'page' ? f.pageId : f.destination]] : []);
  if (!accepted) expect(f.state()).toEqual(state);
  else if (channel === 'change') expect(f.state()).toEqual({ ...state, error: undefined });
  else if (expired) expect(f.state()).toEqual({ ...state, error: 'The tileset selection changed. Reset the tile ID before choosing.' });
  else expect(f.state()).toEqual({ ...state, draft: undefined, immediateDraft: undefined, error: undefined });
  const view = context === 'unmounted' ? current : f.render();
  expect(view.input.value).toBe(accepted && !expired && channel !== 'change' ? '0' : '000' + f.destination);
  expect(view.error).toBe(expired ? 'The tileset selection changed. Reset the tile ID before choosing.' : current.error);
  expect(f.source.value).toBe('000' + f.destination); expect(f.source.focus).not.toHaveBeenCalled(); expect(f.source.scrollIntoView).not.toHaveBeenCalled();
  expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before);
}
describe('tileset browser current input admission', () => {
  it.each(kinds.flatMap(kind => retirements.flatMap(context => channels.flatMap(channel => deliveries.map(delivery => ({ kind, context, channel, delivery }))))))('keeps $delivery $kind $channel after $context', ({ kind, context, channel, delivery }) => { observe(kind, context, channel, delivery); });
  it.each(kinds.flatMap(kind => channels.flatMap(channel => deliveries.map(delivery => ({ kind, channel, delivery })))))('keeps unchanged $delivery $kind $channel repaint', ({ kind, channel, delivery }) => { observe(kind, 'repaint', channel, delivery); });
  it.each(kinds.flatMap(kind => retirements.flatMap(context => channels.flatMap(channel => (channel === 'change' ? ['defaultPrevented', 'currentTarget', 'isConnected'] : channel === 'key' ? ['currentTarget', 'isConnected'] : ['defaultPrevented']).map(field => ({ kind, context, channel, field }))))))('declines retained $kind $context $channel $field reads', ({ kind, context, channel, field }) => {
    const f = fixture(kind); f.renew(context); const input = f.event(), before = structuredClone(f.data()), state = structuredClone(f.state()), writes = hooks.writes, object = field === 'isConnected' ? f.source : input, descriptor = Object.getOwnPropertyDescriptor(object, field)!;
    const getter = vi.fn(() => { throw new Error('retired tileset browser input read'); }); Object.defineProperty(object, field, { get: getter, configurable: true });
    const send = () => f.send(f.old, channel, input); if (parentSubject) expect(send).toThrow('retired tileset browser input read'); else expect(send).not.toThrow();
    expect(getter).toHaveBeenCalledTimes(parentSubject ? 1 : 0); Object.defineProperty(object, field, descriptor);
    expect(input.preventDefault).not.toHaveBeenCalled(); expect(input.stopPropagation).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
    expect(f.callback).not.toHaveBeenCalled(); expect(f.source.focus).not.toHaveBeenCalled(); expect(f.source.scrollIntoView).not.toHaveBeenCalled();
    expect(f.state()).toEqual(state); expect(f.dom.activeElement).toBe(f.source); expect(f.data()).toEqual(before);
  });
});
