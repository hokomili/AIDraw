import { createPixelDocument, createPixelTileset, type PixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCollisionDeletionFocus } from '../../src/renderer/use-collision-deletion-focus';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
const editor = vi.hoisted(() => ({ state: undefined as any, listeners: new Set<() => void>() }));
vi.mock('../../src/renderer/store', () => ({ useEditorStore: { getState: () => editor.state, subscribe: (listener: () => void) => { editor.listeners.add(listener); return () => editor.listeners.delete(listener); } } }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++; const old = hooks.values[index]; if (old?.deps.length === deps.length && old.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; hooks.effects.push(() => { old?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() }; }); },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); expect(editor.listeners.size).toBe(0); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; editor.state = undefined; });

function eventHub() {
  const listeners = new Map<string, Set<(event: any) => void>>();
  return { listeners, addEventListener: (name: string, listen: (event: any) => void) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(listen); }, removeEventListener: (name: string, listen: (event: any) => void) => listeners.get(name)?.delete(listen), emit: (name: string, event = {}) => { for (const listen of [...listeners.get(name) ?? []]) listen(event); }, count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0) };
}
function fixture(position: 'first' | 'middle' | 'last' | 'single' = 'middle') {
  const document = createPixelDocument('project'); const tileset = createPixelTileset('Atlas', document.activeAssetId, 16, 16, 4, 4);
  const ids = position === 'single' ? ['a,b'] : ['a,b', 'c', 'd']; const index = position === 'middle' ? 1 : position === 'last' ? 2 : 0; const deleted = ids[index];
  tileset.tiles[0] = { id: 0, sourceX: 0, sourceY: 0, probability: 1, animation: [], properties: {}, collisions: ids.map(id => ({ id, type: 'rectangle', x: 0, y: 0, width: 4, height: 4, properties: {} })) };
  document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id); document.activeAssetId = tileset.id;
  const view = eventHub(); const dom = { ...eventHub(), body: {}, activeElement: undefined as unknown, defaultView: view };
  const node = () => ({ isConnected: true, ownerDocument: dom, focus: vi.fn(function (this: unknown) { dom.activeElement = this; dom.emit('focusin', { target: this }); }), scrollIntoView: vi.fn() });
  const targets = new Map<string, ReturnType<typeof node>>([...ids, 'add' as const].map(id => [id, node()]));
  const props = { document, tileset, tile: tileset.tiles[0] }; const list = { isConnected: true, querySelectorAll: () => props.tile.collisions.map(shape => targets.get(shape.id)) };
  const button = { ...targets.get(deleted)!, ...eventHub(), closest: () => list }; targets.set(deleted, button); dom.activeElement = button;
  const addButton = { current: targets.get('add')! as unknown as HTMLButtonElement }; const actionLifetime = { current: { mounted: true, choice: 0 } };
  editor.state = { snapshot: { activeDocument: document }, selectedTool: 'select' };
  const emitStore = () => { for (const listen of [...editor.listeners]) listen(); };
  function Harness() { return useCollisionDeletionFocus(props.document, props.tileset, props.tile, addButton, actionLifetime); }
  const render = () => { hooks.cursor = 0; const prepare = Harness(); for (const effect of hooks.effects.splice(0)) effect(); return prepare; };
  const prepare = render(); const completion = prepare(deleted, button as unknown as HTMLButtonElement)!;
  const publishLiveOnly = () => {
    const next = structuredClone(props.document); const asset = next.pixelAssets[tileset.id] as PixelTileset; next.revision++; asset.revision++; asset.tiles[0].collisions = asset.tiles[0].collisions.filter(shape => shape.id !== deleted);
    editor.state.snapshot.activeDocument = next; emitStore(); return next;
  };
  const adopt = (blurWhileConnected = false, next = publishLiveOnly()) => {
    const asset = next.pixelAssets[tileset.id] as PixelTileset; props.document = next; props.tileset = asset; props.tile = asset.tiles[0];
    if (blurWhileConnected) button.emit('blur', { relatedTarget: null });
    button.isConnected = false; dom.activeElement = dom.body;
  };
  const confirm = () => { actionLifetime.current.choice++; completion(actionLifetime.current.choice); };
  const focused = () => [...targets].filter(([, target]) => target.focus.mock.calls.length).map(([id]) => id);
  const clean = () => { expect(button.count()).toBe(0); expect(dom.count()).toBe(0); expect(view.count()).toBe(0); expect(editor.listeners.size).toBe(0); };
  return { props, button, list, targets, dom, view, actionLifetime, prepare, completion, confirm, render, adopt, publishLiveOnly, focused, emitStore, clean };
}

describe('confirmed collision deletion focus', () => {
  it.each([0, 2])('retires a missing or additional completion choice %i without revival', completedChoice => { const f = fixture(); f.adopt(); f.actionLifetime.current.choice = completedChoice; const writes = hooks.writes; f.completion(completedChoice); f.render(); expect(f.focused()).toEqual([]); f.actionLifetime.current.choice = 1; f.completion(1); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it('distinguishes ordered IDs that would collide when joined with a comma', () => { const f = fixture(); f.adopt(); f.props.tile.collisions[0].id = 'a'; f.props.tile.collisions[1].id = 'b,d'; const writes = hooks.writes; f.confirm(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  for (const position of ['first', 'middle', 'last', 'single'] as const) it.each(['publish-first', 'reply-first'])(`${position} %s recovers once to the surviving position or Add Shape`, order => {
    const f = fixture(position); const expected = position === 'first' ? 'c' : position === 'middle' ? 'd' : position === 'last' ? 'c' : 'add';
    if (order === 'publish-first') { f.adopt(); f.render(); expect(f.focused()).toEqual([]); f.confirm(); } else { f.confirm(); f.completion.dispose(); f.render(); expect(f.focused()).toEqual([]); f.adopt(); }
    const before = structuredClone(f.props.document); f.render(); expect(f.focused()).toEqual([expected]); expect(f.targets.get(expected)!.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.targets.get(expected)!.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); f.render(); expect(f.targets.get(expected)!.focus).toHaveBeenCalledOnce(); expect(f.props.document).toEqual(before); f.clean();
  });
  it('accepts a destination-less removal blur while Chromium still reports the source connected', () => { const f = fixture(); f.adopt(true); f.confirm(); f.render(); expect(f.focused()).toEqual(['d']); f.clean(); });
  it('waits when the store publishes before React adopts the corresponding collision rows', () => { const f = fixture(); const next = f.publishLiveOnly(); f.confirm(); f.completion.dispose(); f.render(); expect(f.focused()).toEqual([]); expect(f.dom.activeElement).toBe(f.button); f.adopt(false, next); f.render(); expect(f.focused()).toEqual(['d']); f.clean(); });
  it('does not arm an unfocused source or an absent shape', () => { const f = fixture(); f.completion.dispose(); f.dom.activeElement = f.dom.body; expect(f.prepare('c', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.dom.activeElement = f.button; expect(f.prepare('missing', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.clean(); });
  it('disposes a refusal without altering original focus or allowing a late completion', () => { const f = fixture(); f.completion.dispose(); const writes = hooks.writes; f.adopt(); f.confirm(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['before', 'publish-first-gap', 'reply-first-gap'])('durably preserves a later focus choice in the %s interval', interval => {
    const f = fixture(); if (interval === 'publish-first-gap') { f.adopt(); f.render(); } if (interval === 'reply-first-gap') { f.confirm(); f.completion.dispose(); f.render(); }
    f.button.emit('blur', { relatedTarget: f.targets.get('add') }); f.dom.emit('focusin', { target: f.targets.get('add') }); f.dom.activeElement = f.button.isConnected ? f.button : f.dom.body;
    if (interval !== 'publish-first-gap') f.adopt(); f.confirm(); f.render(); expect(f.focused()).toEqual([]); f.clean();
  });
  it.each(['publish-first-gap', 'reply-first-gap'])('retires window blur and return during the %s interval', interval => { const f = fixture(); if (interval === 'publish-first-gap') f.adopt(); else { f.confirm(); f.completion.dispose(); } f.render(); f.view.emit('blur'); if (interval === 'reply-first-gap') f.adopt(); f.confirm(); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['tool', 'document', 'asset'])('retires a %s store visit even if it returns before render', kind => {
    const f = fixture(); f.confirm(); f.completion.dispose(); f.render(); const previous = editor.state.snapshot.activeDocument;
    if (kind === 'tool') editor.state.selectedTool = 'brush'; else editor.state.snapshot.activeDocument = kind === 'document' ? { ...previous, id: 'other' } : { ...previous, activeAssetId: 'other' };
    f.emitStore(); editor.state.selectedTool = 'select'; editor.state.snapshot.activeDocument = previous; f.emitStore(); f.adopt(); f.render(); expect(f.focused()).toEqual([]); f.clean();
  });
  it('retires a later local tile/collision choice even when it returns in one render batch', () => { const f = fixture(); f.confirm(); f.completion.dispose(); f.render(); f.actionLifetime.current.choice += 2; f.render(); f.adopt(); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
  it('retires a tile scope visit before an unconfirmed reply', () => { const f = fixture(); const previous = f.props.tile; f.props.tile = { ...previous, id: 1 }; f.render(); f.props.tile = previous; f.render(); const writes = hooks.writes; f.adopt(); f.confirm(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it('retires unmount before a late reply', () => { const f = fixture(); for (const value of hooks.values) value?.cleanup?.(); const writes = hooks.writes; f.confirm(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['revision', 'order', 'missing-target', 'disconnected-list'])('retires a mismatching %s rather than reviving recovery later', kind => {
    const f = fixture(); f.adopt(); if (kind === 'revision') f.props.document.revision++; if (kind === 'order') f.props.tile.collisions.reverse(); if (kind === 'missing-target') f.targets.get('d')!.isConnected = false; if (kind === 'disconnected-list') f.list.isConnected = false;
    f.confirm(); f.render(); expect(f.focused()).toEqual([]); if (kind === 'revision') f.props.document.revision--; if (kind === 'order') f.props.tile.collisions.reverse(); f.targets.get('d')!.isConnected = true; f.list.isConnected = true; f.render(); expect(f.focused()).toEqual([]); f.clean();
  });
});
