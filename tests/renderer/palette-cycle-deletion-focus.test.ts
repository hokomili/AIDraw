import { createPixelDocument, type PaletteCycle } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePaletteCycleDeletionFocus } from '../../src/renderer/use-palette-cycle-deletion-focus';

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
function fixture(position: 'first' | 'middle' | 'last' | 'single' = 'middle', rawIndex = 2) {
  const document = createPixelDocument('sprite'); const ids = position === 'single' ? ['middle'] : ['first', 'middle', 'last']; const index = position === 'first' ? 0 : position === 'last' ? 2 : position === 'single' ? 0 : 1; const deleted = ids[index];
  document.paletteCycles = ids.map(id => ({ id, name: id, fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 180 }));
  const view = eventHub(), dom = { ...eventHub(), body: {}, activeElement: undefined as unknown, defaultView: view, hasFocus: vi.fn(() => true) };
  const node = () => ({ isConnected: true, disabled: false, ownerDocument: dom, focus: vi.fn(function (this: unknown) { dom.activeElement = this; dom.emit('focusin', { target: this }); }), scrollIntoView: vi.fn() });
  const targets = new Map([...ids, 'add'].map(id => [id, node()])); const props = { document }; let truncateRows = false;
  const list = { isConnected: true, querySelectorAll: () => props.document.paletteCycles.map(cycle => targets.get(cycle.id)).slice(0, truncateRows ? 0 : undefined) };
  const button = { ...node(), ...eventHub(), closest: () => list, contains: (target: unknown) => target === button }; dom.activeElement = button;
  const addButton = { current: targets.get('add')! as unknown as HTMLButtonElement }, scope = { current: new AbortController() };
  editor.state = { snapshot: { activeDocument: document }, pixelIndex: rawIndex, primaryColor: '#123456', selectedTool: 'pencil', canvasAnimation: undefined };
  const emitStore = () => { for (const listen of [...editor.listeners]) listen(); };
  function Harness() { return usePaletteCycleDeletionFocus(props.document, addButton, scope); }
  const render = () => { hooks.cursor = 0; const prepare = Harness(); for (const effect of hooks.effects.splice(0)) effect(); return prepare; };
  const prepare = render(), completion = prepare(deleted, button as unknown as HTMLButtonElement)!;
  const publishLiveOnly = () => { const next = structuredClone(props.document); next.revision++; next.paletteCycles = next.paletteCycles.filter(cycle => cycle.id !== deleted); editor.state.snapshot.activeDocument = next; emitStore(); return next; };
  const adopt = (blurWhileConnected = false, next = publishLiveOnly()) => { props.document = next; if (blurWhileConnected) button.emit('blur', { relatedTarget: null }); button.isConnected = false; dom.activeElement = dom.body; };
  const focused = () => [...targets].filter(([, target]) => target.focus.mock.calls.length).map(([id]) => id);
  const clean = () => { expect(button.count()).toBe(0); expect(dom.count()).toBe(0); expect(view.count()).toBe(0); expect(editor.listeners.size).toBe(0); };
  return { props, button, list, targets, dom, view, scope, prepare, completion, render, adopt, publishLiveOnly, focused, emitStore, clean, truncate: () => { truncateRows = true; }, restoreRows: () => { truncateRows = false; } };
}

describe('confirmed palette cycle deletion focus', () => {
  for (const position of ['first', 'middle', 'last', 'single'] as const) it.each(['publish-first', 'reply-first'])(`${position} %s recovers the surviving position or Add Cycle once`, order => {
    const f = fixture(position), expected = position === 'first' ? 'middle' : position === 'middle' ? 'last' : position === 'last' ? 'middle' : 'add';
    if (order === 'publish-first') { f.adopt(); f.render(); expect(f.focused()).toEqual([]); f.completion(); } else { f.completion(); f.completion.dispose(); f.render(); expect(f.focused()).toEqual([]); f.adopt(); }
    const before = structuredClone(f.props.document); f.render(); expect(f.focused()).toEqual([expected]); expect(f.targets.get(expected)!.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.targets.get(expected)!.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); f.render(); expect(f.targets.get(expected)!.focus).toHaveBeenCalledOnce(); expect(f.props.document).toEqual(before); f.clean();
  });
  it('allows destination-less removal blur while Chromium still reports the old button connected', () => { const f = fixture(); f.adopt(true); f.completion(); f.render(); expect(f.focused()).toEqual(['last']); f.clean(); });
  it('waits for React rows when canonical store publication precedes adoption', () => { const f = fixture(); const next = f.publishLiveOnly(); f.completion(); f.completion.dispose(); f.render(); expect(f.focused()).toEqual([]); expect(f.dom.activeElement).toBe(f.button); f.adopt(false, next); f.render(); expect(f.focused()).toEqual(['last']); f.clean(); });
  it('does not arm an unfocused control or absent cycle', () => { const f = fixture(); f.completion.dispose(); f.dom.activeElement = f.dom.body; expect(f.prepare('middle', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.dom.activeElement = f.button; expect(f.prepare('absent', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.clean(); });
  it('disposes refusal without changing focus or accepting a late completion', () => { const f = fixture(); f.completion.dispose(); const writes = hooks.writes; f.adopt(); f.completion(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['before', 'publish-first-gap', 'reply-first-gap'])('durably preserves a later focus choice during %s', interval => { const f = fixture(); if (interval === 'publish-first-gap') { f.adopt(); f.render(); } if (interval === 'reply-first-gap') { f.completion(); f.completion.dispose(); f.render(); } f.button.emit('blur', { relatedTarget: f.targets.get('add') }); f.dom.emit('focusin', { target: f.targets.get('add') }); f.dom.activeElement = f.button.isConnected ? f.button : f.dom.body; if (interval !== 'publish-first-gap') f.adopt(); f.completion(); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['publish-first-gap', 'reply-first-gap'])('retires window blur and return during %s', interval => { const f = fixture(); if (interval === 'publish-first-gap') f.adopt(); else { f.completion(); f.completion.dispose(); } f.render(); f.view.emit('blur'); if (interval === 'reply-first-gap') f.adopt(); f.completion(); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
  it('consumes background-document recovery rather than claiming it on a later refresh', () => { const f = fixture(); f.adopt(); f.completion(); f.dom.hasFocus.mockReturnValue(false); f.render(); f.dom.hasFocus.mockReturnValue(true); f.props.document = structuredClone(f.props.document); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
  it('retires a body pointer choice during the publication gap', () => { const f = fixture(); f.adopt(); f.render(); f.dom.emit('pointerdown', { target: f.dom.body }); f.completion(); f.render(); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['index', 'color', 'tool', 'frame', 'document', 'asset'])('retires a later %s visit even if it returns before render', kind => {
    const f = fixture(); f.completion(); f.completion.dispose(); f.render(); const old = { ...editor.state }, previous = editor.state.snapshot.activeDocument;
    if (kind === 'index') editor.state.pixelIndex = 1; if (kind === 'color') editor.state.primaryColor = '#abcdef'; if (kind === 'tool') editor.state.selectedTool = 'brush'; if (kind === 'frame') editor.state.canvasAnimation = { activeFrameId: 'other' }; if (kind === 'document') editor.state.snapshot.activeDocument = { ...previous, id: 'other' }; if (kind === 'asset') editor.state.snapshot.activeDocument = { ...previous, activeAssetId: 'other' };
    f.emitStore(); editor.state = old; editor.state.snapshot.activeDocument = previous; f.emitStore(); f.adopt(); f.render(); expect(f.focused()).toEqual([]); f.clean();
  });
  it('retires unmount before a late reply without writing hook state', () => { const f = fixture(); for (const value of hooks.values) value?.cleanup?.(); const writes = hooks.writes; f.completion(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it('retires the panel abort scope before a late completion', () => { const f = fixture(); f.scope.current.abort(); const writes = hooks.writes; f.adopt(); f.completion(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it.each(['revision', 'order', 'values', 'missing-target', 'disconnected-list', 'disabled-target', 'missing-button-count'])('consumes mismatching %s without reviving recovery', kind => {
    const f = fixture(); f.adopt(); if (kind === 'revision') f.props.document.revision++; if (kind === 'order') f.props.document.paletteCycles.reverse(); if (kind === 'values') f.props.document.paletteCycles[0].name = 'Changed'; if (kind === 'missing-target') f.targets.get('last')!.isConnected = false; if (kind === 'disconnected-list') f.list.isConnected = false; if (kind === 'disabled-target') f.targets.get('last')!.disabled = true; if (kind === 'missing-button-count') f.truncate();
    f.completion(); f.render(); expect(f.focused()).toEqual([]); f.props.document.revision = 1; f.props.document.paletteCycles = ['first', 'last'].map(id => ({ id, name: id, fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 180 } as PaletteCycle)); f.targets.get('last')!.isConnected = true; f.targets.get('last')!.disabled = false; f.list.isConnected = true; f.restoreRows(); f.props.document = structuredClone(f.props.document); f.render(); expect(f.focused()).toEqual([]); f.clean();
  });
  it('retires a document scope visit and return before confirmation', () => { const f = fixture(); const previous = f.props.document; f.props.document = { ...previous, id: 'other' }; f.render(); f.props.document = previous; f.render(); const writes = hooks.writes; f.adopt(); f.completion(); f.render(); expect(hooks.writes).toBe(writes); expect(f.focused()).toEqual([]); f.clean(); });
  it('uses Object.is for an unchanged retained NaN atlas choice', () => { const f = fixture('middle', Number.NaN); f.adopt(); f.completion(); f.render(); expect(f.focused()).toEqual(['last']); expect(Number.isNaN(editor.state.pixelIndex)).toBe(true); f.clean(); });
});
