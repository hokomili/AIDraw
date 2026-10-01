import { createPixelDocument, createPixelTileset, type PixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePropertyDeletionFocus } from '../../src/renderer/use-property-deletion-focus';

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
  return { addEventListener: (name: string, listen: (event: any) => void) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(listen); }, removeEventListener: (name: string, listen: (event: any) => void) => listeners.get(name)?.delete(listen), emit: (name: string, event = {}) => { for (const listen of [...listeners.get(name) ?? []]) listen(event); }, count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0) };
}
function fixture(position: 'first' | 'middle' | 'last' | 'single' = 'middle', selectors?: { list: string; deleteButton: string }) {
  const document = createPixelDocument('project'); const tileset = createPixelTileset('Atlas', document.activeAssetId, 16, 16, 4, 4);
  const properties = Object.fromEntries(position === 'single' ? [['__proto__', '00123']] : [['first', -0], ['__proto__', '00123'], ['  spaced  ', false]]) as Record<string, string | number | boolean>;
  const keys = Object.keys(properties); const index = position === 'middle' ? 1 : position === 'last' ? 2 : 0; const deleted = keys[index];
  tileset.tiles[0] = { id: 0, sourceX: 0, sourceY: 0, probability: 1, animation: [], properties, collisions: [] };
  document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id); document.activeAssetId = tileset.id;
  const view = eventHub(); const dom = { ...eventHub(), body: {}, activeElement: undefined as unknown, defaultView: view };
  const node = () => ({ isConnected: true, disabled: false, ownerDocument: dom, focus: vi.fn(function (this: unknown) { dom.activeElement = this; dom.emit('focusin', { target: this }); }), scrollIntoView: vi.fn() });
  const targets = new Map([...keys, 'name'].map(key => [key, node()]));
  const props = { properties, scope: 'Tile', disabled: false }; const list = { isConnected: true, querySelectorAll: (selector: string) => selector === (selectors?.deleteButton ?? '.custom-property-delete') ? Object.keys(props.properties).map(key => targets.get(key)) : [] };
  const button = { ...targets.get(deleted)!, ...eventHub(), closest: (selector: string) => selector === (selectors?.list ?? '.custom-property-list') ? list : undefined }; targets.set(deleted, button); dom.activeElement = button;
  const nameInput = { current: targets.get('name')! as unknown as HTMLInputElement }; const disabledRef = { current: false }; const draft = { current: { version: 0 } };
  editor.state = { snapshot: { activeDocument: document }, selectedTool: 'select' };
  const emitStore = () => { for (const listen of [...editor.listeners]) listen(); };
  function Harness() { return usePropertyDeletionFocus(props.properties, props.scope, nameInput, props.disabled, disabledRef, draft, selectors); }
  const render = () => { hooks.cursor = 0; disabledRef.current = props.disabled; const prepare = Harness(); for (const effect of hooks.effects.splice(0)) effect(); return prepare; };
  const prepare = render(); const after = Object.fromEntries(Object.entries(properties).filter(([key]) => key !== deleted)); const completion = prepare(deleted, after, button as unknown as HTMLButtonElement)!;
  const publishLiveOnly = () => {
    const next = structuredClone(document); const asset = next.pixelAssets[tileset.id] as PixelTileset; next.revision++; asset.revision++; asset.tiles[0].properties = after;
    editor.state.snapshot.activeDocument = next; emitStore(); return next;
  };
  const adopt = (blurWhileConnected = false, next = publishLiveOnly()) => {
    props.properties = (next.pixelAssets[tileset.id] as PixelTileset).tiles[0].properties;
    if (blurWhileConnected) button.emit('blur', { relatedTarget: null }); button.isConnected = false; dom.activeElement = dom.body;
  };
  const focused = () => [...targets].filter(([, target]) => target.focus.mock.calls.length).map(([key]) => key);
  const clean = () => { expect(button.count()).toBe(0); expect(dom.count()).toBe(0); expect(view.count()).toBe(0); expect(editor.listeners.size).toBe(0); };
  return { props, button, list, targets, dom, view, draft, prepare, completion, render, adopt, publishLiveOnly, focused, emitStore, clean, after };
}

describe('confirmed property deletion focus', () => {
  for (const position of ['middle', 'single'] as const) it.each(['publish-first', 'reply-first'])(`tile selectors ${position} ${'%s'} recover only within their own property list`, order => {
    const f = fixture(position, { list: '.tile-object-property-list', deleteButton: '.tile-object-property-delete' }); expect(f.completion).toBeDefined();
    if (order === 'publish-first') { f.adopt(); f.render(); f.completion(); } else { f.completion(); f.completion.dispose(); f.render(); f.adopt(); }
    f.render(); expect(f.focused()).toEqual([position === 'single' ? 'name' : '  spaced  ']); f.clean();
  });

  for (const position of ['first', 'middle', 'last', 'single'] as const) it.each(['publish-first', 'reply-first'])(`${position} %s recovers once to the surviving position or Name`, order => {
    const f = fixture(position); const expected = position === 'first' ? '__proto__' : position === 'middle' ? '  spaced  ' : position === 'last' ? '__proto__' : 'name';
    if (order === 'publish-first') { f.adopt(); f.render(); expect(f.focused()).toEqual([]); f.completion(); } else { f.completion(); f.completion.dispose(); f.render(); expect(f.focused()).toEqual([]); f.adopt(); }
    const before = structuredClone(f.props.properties); f.render(); expect(f.focused()).toEqual([expected]); expect(f.targets.get(expected)!.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.targets.get(expected)!.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); f.render(); expect(f.targets.get(expected)!.focus).toHaveBeenCalledOnce(); expect(f.props.properties).toEqual(before); f.clean();
  });
  it('accepts destination-less removal blur while Chromium still reports the source connected', () => { const f = fixture(); f.adopt(true); f.completion(); f.render(); expect(f.focused()).toEqual(['  spaced  ']); f.clean(); });
  it('waits when the store publishes before React adopts the property rows', () => { const f = fixture(); const next = f.publishLiveOnly(); f.completion(); f.completion.dispose(); f.render(); expect(f.focused()).toEqual([]); expect(f.dom.activeElement).toBe(f.button); f.adopt(false, next); f.render(); expect(f.focused()).toEqual(['  spaced  ']); f.clean(); });
  it('does not arm an unfocused source or absent key', () => { const f = fixture(); f.completion.dispose(); f.dom.activeElement = f.dom.body; expect(f.prepare('__proto__', f.after, f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.dom.activeElement = f.button; expect(f.prepare('missing', f.after, f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.clean(); });
  it('disposes refusal without altering focus or accepting a late completion', () => { const f = fixture(); f.completion.dispose(); const writes = hooks.writes; f.adopt(); f.completion(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['before', 'publish-first-gap', 'reply-first-gap'])('durably preserves later focus during %s', interval => {
    const f = fixture(); if (interval === 'publish-first-gap') { f.adopt(); f.render(); } if (interval === 'reply-first-gap') { f.completion(); f.completion.dispose(); f.render(); }
    f.button.emit('blur', { relatedTarget: f.targets.get('name') }); f.dom.emit('focusin', { target: f.targets.get('name') }); f.dom.activeElement = f.button.isConnected ? f.button : f.dom.body;
    if (interval !== 'publish-first-gap') f.adopt(); f.completion(); f.render(); expect(f.focused()).toEqual([]); f.clean();
  });
  it.each(['publish-first-gap', 'reply-first-gap'])('retires window blur and return during %s', interval => { const f = fixture(); if (interval === 'publish-first-gap') f.adopt(); else { f.completion(); f.completion.dispose(); } f.render(); f.view.emit('blur'); if (interval === 'reply-first-gap') f.adopt(); f.completion(); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['tool', 'document', 'asset', 'selection', 'frame'])('retires a %s store visit even if it returns before render', kind => {
    const f = fixture(); f.completion(); f.completion.dispose(); f.render(); const previous = editor.state.snapshot.activeDocument;
    if (kind === 'tool') editor.state.selectedTool = 'brush'; else if (kind === 'selection') editor.state.selectedEntityId = 'other'; else if (kind === 'frame') editor.state.canvasAnimation = { activeFrameId: 'other' }; else editor.state.snapshot.activeDocument = kind === 'document' ? { ...previous, id: 'other' } : { ...previous, activeAssetId: 'other' };
    f.emitStore(); editor.state.selectedTool = 'select'; editor.state.selectedEntityId = undefined; editor.state.canvasAnimation = undefined; editor.state.snapshot.activeDocument = previous; f.emitStore(); f.adopt(); f.render(); expect(f.focused()).toEqual([]); f.clean();
  });
  it('retires a draft change even if its text returns before repaint', () => { const f = fixture(); f.completion(); f.completion.dispose(); f.render(); f.draft.current.version += 2; f.render(); f.adopt(); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
  it('retires committed protection even when it is removed before reply', () => { const f = fixture(); f.props.disabled = true; f.render(); f.props.disabled = false; f.render(); const writes = hooks.writes; f.adopt(); f.completion(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it('retires a property scope visit before an unconfirmed reply', () => { const f = fixture(); f.props.scope = 'Map'; f.render(); f.props.scope = 'Tile'; f.render(); const writes = hooks.writes; f.adopt(); f.completion(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it('retires unmount before a late reply', () => { const f = fixture(); for (const value of hooks.values) value?.cleanup?.(); const writes = hooks.writes; f.completion(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['revision', 'order', 'value-type', 'own-key', 'missing-target', 'disabled-target', 'disconnected-list'])('retires mismatching %s without revival', kind => {
    const f = fixture(); f.adopt(); if (kind === 'revision') editor.state.snapshot.activeDocument.revision++; if (kind === 'order') f.props.properties = Object.fromEntries(Object.entries(f.props.properties).reverse()); if (kind === 'value-type') f.props.properties = { ...f.props.properties, first: '0' }; if (kind === 'own-key') f.props.properties = { first: -0, different: false }; if (kind === 'missing-target') f.targets.get('  spaced  ')!.isConnected = false; if (kind === 'disabled-target') f.targets.get('  spaced  ')!.disabled = true; if (kind === 'disconnected-list') f.list.isConnected = false;
    f.completion(); f.render(); expect(f.focused()).toEqual([]); f.props.properties = f.after; f.targets.get('  spaced  ')!.isConnected = true; f.targets.get('  spaced  ')!.disabled = false; f.list.isConnected = true; f.render(); expect(f.focused()).toEqual([]); f.clean();
  });
  it('distinguishes negative zero from zero rather than equating their JSON', () => { const f = fixture(); f.adopt(); f.props.properties = { ...f.props.properties, first: 0 }; f.completion(); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
});
