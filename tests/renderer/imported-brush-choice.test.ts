import { BUILT_IN_RASTER_BRUSH_PRESETS, createIllustrationDocument, type AIDrawDocument, type IllustrationDocument } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useImportedBrushChoice } from '../../src/renderer/use-imported-brush-choice';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, layouts: [] as (() => void)[], writes: 0 }));
const store = vi.hoisted(() => ({ state: {} as any, listeners: new Set<() => void>() }));
const same = (a: unknown[] | undefined, b: unknown[]) => a?.length === b.length && a.every((value, i) => Object.is(value, b[i]));
vi.mock('react', async original => {
  const memo = (calculate: () => unknown, deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (!same(previous?.deps, deps)) hooks.values[index] = { value: calculate(), deps: [...deps] }; return hooks.values[index].value; };
  return { ...await original<typeof import('react')>(),
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
    useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
    useMemo: memo, useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
    useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (!same(previous?.deps, deps)) hooks.layouts.push(() => { previous?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() }; }); },
  };
});
vi.mock('../../src/renderer/store', () => ({ useEditorStore: { getState: () => store.state, subscribe: (listener: () => void) => { store.listeners.add(listener); return () => { store.listeners.delete(listener); }; } } }));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.layouts = []; hooks.writes = 0; store.listeners.clear(); });
function fixture() {
  const initial = createIllustrationDocument('Imported choice'); let props: AIDrawDocument = initial;
  const imported = { ...structuredClone(BUILT_IN_RASTER_BRUSH_PRESETS.marker), id: 'imported', name: 'Imported', size: 71, opacity: .61 };
  const after: IllustrationDocument = { ...structuredClone(initial), revision: 1, brushPresets: [structuredClone(imported)] };
  const emit = () => { for (const listener of store.listeners) listener(); };
  const change = (patch: Record<string, unknown>) => { store.state = { ...store.state, ...patch }; emit(); };
  const setBrushPreset = vi.fn((value: string) => change({ brushPreset: value })), setBrushSize = vi.fn((value: number) => change({ brushSize: value })), setOpacity = vi.fn((value: number) => change({ opacity: value }));
  store.state = { snapshot: { activeDocument: initial }, selectedTool: 'brush', brushPreset: 'hard-round', brushSize: 12, opacity: 1, setBrushPreset, setBrushSize, setOpacity };
  const flush = () => { for (const layout of hooks.layouts.splice(0)) layout(); };
  function Harness() { return useImportedBrushChoice(props); }
  const render = (commit = true) => { hooks.cursor = 0; const result = Harness(); if (commit) flush(); return result; };
  const controls = render(), queue = () => controls.queueImportedBrushChoice(initial.id, 0, imported);
  const publish = (adopt = true) => { change({ snapshot: { activeDocument: after } }); if (adopt) props = after; };
  const unmount = () => { for (const value of hooks.values) value?.cleanup?.(); };
  return { initial, imported, after, controls, queue, publish, render, flush, change, setProps: (next: AIDrawDocument) => { props = next; }, unmount, setBrushPreset, setBrushSize, setOpacity };
}
function unchanged(f: ReturnType<typeof fixture>) { expect(f.setBrushPreset).not.toHaveBeenCalled(); expect(f.setBrushSize).not.toHaveBeenCalled(); expect(f.setOpacity).not.toHaveBeenCalled(); }
function selected(f: ReturnType<typeof fixture>) { expect(f.setBrushPreset).toHaveBeenCalledExactlyOnceWith('imported'); expect(f.setBrushSize).toHaveBeenCalledExactlyOnceWith(71); expect(f.setOpacity).toHaveBeenCalledExactlyOnceWith(.61); expect(store.listeners.size).toBe(0); }

describe('confirmed imported brush canonical choice', () => {
  it.each(['publication-first', 'reply-first'])('selects once after table adoption for %s', order => {
    const f = fixture(); if (order === 'publication-first') { f.publish(); f.render(); } f.queue(); f.render();
    if (order === 'reply-first') { unchanged(f); f.publish(); f.render(); } selected(f); f.render(); selected(f);
  });
  it('waits for React props after live store publication', () => {
    const f = fixture(); f.queue(); f.publish(false); f.render(); unchanged(f); expect(store.listeners.size).toBe(1);
    f.setProps(f.after); f.render(); selected(f);
  });
  it('requires a newer canonical revision even when a recipe already matches', () => {
    const f = fixture(); f.initial.brushPresets = [structuredClone(f.imported)]; f.queue(); f.render(); unchanged(f); f.publish(); f.render(); selected(f);
  });
  it.each([{ brushPreset: 'pencil' }, { brushSize: 19 }, { opacity: .3 }, { selectedTool: 'eraser' }])('preserves a newer local setting %j while waiting', patch => {
    const f = fixture(); f.queue(); f.render(); f.change(patch); f.publish(); f.render(); unchanged(f); expect(store.listeners.size).toBe(0);
  });
  it.each(['document', 'tool', 'preset'])('remembers %s departure and return before props adopt', reason => {
    const f = fixture(); f.queue(); f.publish(false);
    if (reason === 'document') { f.change({ snapshot: { activeDocument: { ...f.after, id: 'other' } } }); f.change({ snapshot: { activeDocument: f.after } }); }
    else if (reason === 'tool') { f.change({ selectedTool: 'eraser' }); f.change({ selectedTool: 'brush' }); }
    else { f.change({ brushPreset: 'pencil' }); f.change({ brushPreset: 'hard-round' }); }
    f.setProps(f.after); f.render(); unchanged(f); expect(store.listeners.size).toBe(0);
  });
  it('guards a change after render but before the layout callback', () => {
    const f = fixture(); f.queue(); f.publish(); f.render(false); f.change({ brushPreset: 'pencil' }); f.flush(); unchanged(f); expect(store.listeners.size).toBe(0);
  });
  it('retires a pending choice when a new opening or manual same-preset choice cancels it', () => {
    const f = fixture(); f.queue(); f.controls.cancelImportedBrushChoice(); f.publish(); f.render(); unchanged(f); expect(store.listeners.size).toBe(0);
  });
  it.each(['removed', 'edited'])('does not select a later %s canonical recipe', reason => {
    const f = fixture(); f.queue(); f.publish(false); const next = { ...f.after, revision: 2, brushPresets: reason === 'removed' ? [] : [{ ...f.imported, size: 99 }] };
    f.change({ snapshot: { activeDocument: next } }); f.setProps(next); f.render(); unchanged(f); expect(store.listeners.size).toBe(0);
  });
  it('permits unrelated newer document metadata while the exact recipe remains', () => {
    const f = fixture(); f.queue(); const next = { ...f.after, revision: 2, name: 'Newer title' }; f.change({ snapshot: { activeDocument: next } }); f.setProps(next); f.render(); selected(f);
  });
  it('captures an immutable recipe before its caller changes it', () => {
    const f = fixture(); f.queue(); f.imported.size = 99; f.publish(); f.render(); selected(f);
  });
  it('disposes on unmount and excludes retained queue callbacks without state writes', () => {
    const f = fixture(); f.queue(); f.unmount(); const writes = hooks.writes; f.controls.queueImportedBrushChoice(f.initial.id, 0, f.imported); f.publish(); unchanged(f); expect(store.listeners.size).toBe(0); expect(hooks.writes).toBe(writes);
  });
  it('retires a document scope and excludes retained cancel callbacks from its successor', () => {
    const f = fixture(); f.queue(); const next = { ...f.initial, id: 'next' }; f.change({ snapshot: { activeDocument: next } }); f.setProps(next); const controls = f.render();
    f.controls.queueImportedBrushChoice(f.initial.id, 0, f.imported); expect(store.listeners.size).toBe(0); controls.queueImportedBrushChoice(next.id, 0, f.imported); expect(store.listeners.size).toBe(1);
    f.controls.cancelImportedBrushChoice(); expect(store.listeners.size).toBe(1); controls.cancelImportedBrushChoice(); expect(store.listeners.size).toBe(0); unchanged(f);
  });
  it.each(['document', 'kind', 'revision'])('refuses a stale %s observation before creating a waiter', reason => {
    const f = fixture(); if (reason === 'document') f.change({ snapshot: { activeDocument: { ...f.initial, id: 'other' } } });
    else if (reason === 'kind') f.change({ snapshot: { activeDocument: { ...f.initial, kind: 'pixel' } } });
    else f.change({ snapshot: { activeDocument: { ...f.initial, revision: 1 } } });
    const writes = hooks.writes; f.queue(); f.render(); unchanged(f); expect(store.listeners.size).toBe(0); expect(hooks.writes).toBe(writes);
  });
});
