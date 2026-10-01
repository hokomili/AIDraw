import { createPixelDocument, type BitmapFont } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBitmapGlyphDeletionFocus } from '../../src/renderer/use-bitmap-glyph-deletion-focus';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0 }));
const editor = vi.hoisted(() => ({ state: undefined as any, listeners: new Set<() => void>() }));
vi.mock('../../src/renderer/store', () => ({ useEditorStore: { getState: () => editor.state, subscribe: (callback: () => void) => { editor.listeners.add(callback); return () => editor.listeners.delete(callback); } } }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useMemo: (calculate: () => unknown, deps: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (!old || old.deps.length !== deps.length || !old.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) hooks.values[index] = { value: calculate(), deps: [...deps] }; return hooks.values[index].value; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (old?.deps.length === deps.length && old.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; hooks.effects.push(() => { old?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() }; }); },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); expect(editor.listeners.size).toBe(0); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; editor.state = undefined; });

function hub() {
  const listeners = new Map<string, Set<(event: any) => void>>();
  return { addEventListener: (name: string, listener: (event: any) => void) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(listener); }, removeEventListener: (name: string, listener: (event: any) => void) => listeners.get(name)?.delete(listener), emit: (name: string, event: any = {}) => { for (const listener of [...listeners.get(name) ?? []]) listener(event); }, count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0) };
}
function fixture() {
  const document = createPixelDocument('project'), before: BitmapFont = { id: 'single', name: 'Single A', lineHeight: 8, glyphs: { A: { width: 2, advance: 3, rows: ['#.', '.#'] } } }, after = { ...before, glyphs: {} };
  document.bitmapFonts = [before]; editor.state = { snapshot: { activeDocument: document }, selectedTool: 'select' };
  const view = hub(), dom = { ...hub(), body: {}, activeElement: undefined as unknown, defaultView: view };
  const node = () => ({ ...hub(), isConnected: true, disabled: false, ownerDocument: dom, contains(this: unknown, value: unknown) { return value === this; }, focus: vi.fn(function(this: unknown) { dom.activeElement = this; dom.emit('focusin', { target: this }); }), scrollIntoView: vi.fn() });
  const button = node(), target = { ...node(), closest: () => ({ contains: (value: unknown) => value === button }) }, other = node(); dom.activeElement = button;
  const select = { current: target as unknown as HTMLSelectElement }, active = { current: true }, draft = { current: { version: 0 } }, props = { font: before as BitmapFont | undefined, fonts: document.bitmapFonts, busy: false };
  const emitStore = () => { for (const callback of [...editor.listeners]) callback(); };
  function Harness() { return useBitmapGlyphDeletionFocus(props.font, props.fonts, select, props.busy, active, draft); }
  const render = () => { hooks.cursor = 0; const prepare = Harness(); for (const effect of hooks.effects.splice(0)) effect(); return prepare; };
  const prepare = render(), complete = prepare('A', button as unknown as HTMLButtonElement)!;
  const publishLive = () => { const next = structuredClone(document); next.revision++; next.bitmapFonts = [after]; editor.state.snapshot.activeDocument = next; emitStore(); return next; };
  const adoptTable = (next = publishLive()) => { props.fonts = next.bitmapFonts; };
  const removeUI = (connectedBlur = false) => { props.font = after; if (connectedBlur) button.emit('blur', { relatedTarget: null }); button.isConnected = false; dom.activeElement = dom.body; };
  const clean = () => { expect(editor.listeners.size).toBe(0); expect(button.count()).toBe(0); expect(dom.count()).toBe(0); expect(view.count()).toBe(0); };
  const unmount = () => { for (const value of hooks.values) value?.cleanup?.(); };
  return { document, before, after, view, dom, button, target, other, select, active, draft, props, render, prepare, complete, publishLive, adoptTable, removeUI, emitStore, clean, unmount };
}

describe('confirmed final bitmap glyph deletion focus', () => {
  it.each(['publication-first', 'reply-first'])('recovers the font selector once after %s', order => {
    const f = fixture();
    if (order === 'publication-first') { f.adoptTable(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.complete(); }
    else { f.complete(); f.removeUI(true); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.adoptTable(); }
    f.complete.dispose(); if (order === 'publication-first') f.removeUI(true); f.render();
    expect(f.target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); f.complete(); f.props.fonts = structuredClone(f.props.fonts); f.render(); expect(f.target.focus).toHaveBeenCalledOnce(); f.clean();
  });
  it('waits for React table adoption after the live store publishes', () => {
    const f = fixture(); f.complete(); f.removeUI(true); const next = f.publishLive(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.adoptTable(next); f.render(); expect(f.target.focus).toHaveBeenCalledOnce(); f.clean();
  });
  it('waits until its native font selector is enabled', () => {
    const f = fixture(); f.complete(); f.removeUI(); f.adoptTable(); f.props.busy = true; f.target.disabled = true; f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.props.busy = false; f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.target.disabled = false; f.props.fonts = structuredClone(f.props.fonts); f.render(); expect(f.target.focus).toHaveBeenCalledOnce(); f.clean();
  });
  it('does not restore an unconfirmed removal or revive a disposed completion', () => {
    const f = fixture(); f.complete.dispose(); f.adoptTable(); f.removeUI(); f.complete(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.clean();
  });
  it.each(['before-confirmation', 'reply-first-gap', 'store-before-React'])('durably retires a later focus visit during %s', interval => {
    const f = fixture(); if (interval !== 'before-confirmation') { f.complete(); f.removeUI(); } if (interval === 'store-before-React') f.publishLive();
    f.button.emit('blur', { relatedTarget: f.other }); f.dom.emit('focusin', { target: f.other }); f.dom.activeElement = f.button.isConnected ? f.button : f.dom.body;
    f.complete(); f.removeUI(); f.adoptTable(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.clean();
  });
  it.each(['window', 'pointer'])('retires a %s visit and body return while waiting for publication', kind => {
    const f = fixture(); f.complete(); f.removeUI(true); f.render(); if (kind === 'window') f.view.emit('blur'); else f.dom.emit('pointerdown', { target: f.dom.body }); f.adoptTable(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.clean();
  });
  it.each(['tool', 'selection', 'frame', 'document', 'asset'])('retires a %s store visit even after its original value returns', kind => {
    const f = fixture(); f.complete(); f.removeUI(); f.render(); const originalId = f.document.id, originalAsset = f.document.activeAssetId;
    if (kind === 'tool') editor.state.selectedTool = 'brush'; else if (kind === 'selection') editor.state.selectedEntityId = 'other'; else if (kind === 'frame') editor.state.canvasAnimation = { activeFrameId: 'other' }; else if (kind === 'document') f.document.id = 'other'; else f.document.activeAssetId = 'other'; f.emitStore();
    editor.state.selectedTool = 'select'; editor.state.selectedEntityId = undefined; editor.state.canvasAnimation = undefined; f.document.id = originalId; f.document.activeAssetId = originalAsset; f.emitStore(); f.adoptTable(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.clean();
  });
  it('retires a draft visit and return before React runs another effect', () => {
    const f = fixture(); f.complete(); f.removeUI(); f.draft.current.version += 2; f.adoptTable(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.clean();
  });
  it('retires a font scope visit and makes the old preparer inert after returning', () => {
    const f = fixture(); f.props.font = { ...f.before, id: 'other' }; f.render(); f.props.font = f.before; f.render(); expect(f.prepare('A', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.complete(); f.adoptTable(); f.removeUI(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.clean();
  });
  it('retires close immediately and unmount makes late confirmation inert', () => {
    const f = fixture(); f.active.current = false; f.complete(); f.unmount(); const writes = hooks.writes; f.complete(); expect(hooks.writes).toBe(writes); expect(f.target.focus).not.toHaveBeenCalled(); f.clean();
  });
  it.each(['revision', 'font-content', 'React-font', 'missing-target'])('retires mismatching %s without revival', kind => {
    const f = fixture(); f.complete(); f.removeUI(); f.adoptTable(); if (kind === 'revision') editor.state.snapshot.activeDocument.revision++; else if (kind === 'font-content') editor.state.snapshot.activeDocument.bitmapFonts = [{ ...f.after, name: 'Foreign font' }]; else if (kind === 'React-font') f.props.font = { ...f.after, lineHeight: 9 }; else f.target.isConnected = false;
    f.emitStore(); f.render(); f.target.isConnected = true; f.props.font = f.after; f.adoptTable(); f.render(); expect(f.target.focus).not.toHaveBeenCalled(); f.clean();
  });
  it('declines unfocused, multiple-glyph, wrong-character, disconnected and foreign-surface sources', () => {
    const f = fixture(); f.complete.dispose(); f.dom.activeElement = f.dom.body; expect(f.prepare('A', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.dom.activeElement = f.button; expect(f.prepare('B', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.button.isConnected = false; expect(f.prepare('A', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.button.isConnected = true; f.target.closest = () => ({ contains: () => false }); expect(f.prepare('A', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.target.closest = () => ({ contains: value => value === f.button }); f.props.font = { ...f.before, glyphs: { ...f.before.glyphs, B: f.before.glyphs.A } }; const next = f.render(); expect(next('A', f.button as unknown as HTMLButtonElement)).toBeUndefined(); f.clean();
  });
});
