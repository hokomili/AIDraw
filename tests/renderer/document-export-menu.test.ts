import { createElement, useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createIllustrationDocument, createPixelDocument, pixelAnimationTagSpans, type AIDrawDocument, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import type { SpriteSheetSelection } from '../../src/common/contracts';
import { resolveScopedAnimationTagId } from '../../src/renderer/animation-tag-timeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], writes: 0, listeners: new Map<string, (event: any) => void>() }));
vi.mock('react', async (original) => {
  const same = (a: unknown[] | undefined, b: unknown[] | undefined) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const memo = (factory: () => any, deps?: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && same(previous.deps, deps)) return previous.value; const value = factory(); hooks.values[index] = { value, deps }; return value; };
  const effect = (setup: () => (() => void) | undefined, deps?: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && same(previous.deps, deps)) return; hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { deps, cleanup: setup() }; }); };
  return { ...await original<typeof import('react')>(), useId: () => 'export-menu', useCallback: (callback: unknown, deps?: unknown[]) => memo(() => callback, deps), useMemo: memo, useEffect: effect, useLayoutEffect: effect,
    useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  };
});
const nativeCleanups: (() => void)[] = [];
afterEach(() => { nativeCleanups.splice(0).forEach(cleanup => cleanup()); hooks.values.forEach((value) => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; hooks.listeners.clear(); });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TopBar')!;
const tags: Record<string, string> = {}; const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) { const tag = node.tagName.getText(parsed); if (/^[A-Z]\w*$/.test(tag)) tags[tag] = tag; } ts.forEachChild(node, visit); }; visit(component);
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const change = (value: string) => ({ target: { value } });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
type ExportResult = { exported: boolean; filePath?: string; warnings: string[]; cancelled?: boolean };
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite; sprite.tags = [{ id: 'walk', name: 'Walk', fromFrameId: sprite.frameIds[0], toFrameId: sprite.frameIds[0], direction: 'forward', color: '#ff0000' }]; document.paletteCycles = [{ id: 'cycle', name: 'Water', fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 }];
  const notify = vi.fn(); const state = { snapshot: { activeDocument: document as AIDrawDocument, mcp: { sessions: [] } }, canvasAnimation: { activeAssetId: sprite.id, activeFrameId: sprite.frameIds[0] }, notify };
  const store = Object.assign((select: (state: any) => any) => select(state), { getState: () => state }); let resolve!: (value: ExportResult) => void;
  const exportActiveDocument = vi.fn(() => new Promise<ExportResult>((done) => { resolve = done; }));
  let resolveImport!: (value: { imported: number; warnings: string[] }) => void;
  let resolveSelection!: (value: { selection?: SpriteSheetSelection; cancelled?: boolean }) => void;
  const importFiles = vi.fn(() => new Promise<{ imported: number; warnings: string[] }>((done) => { resolveImport = done; }));
  const selectSpriteSheet = vi.fn(() => new Promise<{ selection?: SpriteSheetSelection; cancelled?: boolean }>((done) => { resolveSelection = done; }));
  const inside = {}; const firstControl = { focus: vi.fn() }; const trigger = { focus: vi.fn() }; const menuNode = { contains: (target: unknown) => target === inside, querySelector: () => firstControl };
  const wrapNode = { contains: (target: unknown) => target === inside || target === trigger };
  const frames = new Map<number, () => void>(); let frameId = 0; let menuRef: { current: unknown } | undefined;
  const panel = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { ...tags, React: { createElement }, useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, useId: () => 'export-menu', usePointerState, useEditorStore: store, pixelAnimationTagSpans, resolveScopedAnimationTagId, shortcutChordForAction: () => 'i', shortcutChordLabel: () => 'I', shortcutAriaKeyShortcuts: () => 'I', window: { aidraw: { exportActiveDocument, importFiles, selectSpriteSheet }, requestAnimationFrame: (callback: () => void) => { frames.set(++frameId, callback); return frameId; }, cancelAnimationFrame: (id: number) => frames.delete(id), addEventListener: (key: string, listener: (event: any) => void) => hooks.listeners.set(key, listener), removeEventListener: (key: string) => hooks.listeners.delete(key) } });
  const physical = new Map<string, { isConnected: boolean; value: string }>(), disposers: ((source: { isConnected: boolean; value: string } | null) => void)[] = [];
  nativeCleanups.push(() => { disposers.splice(0).forEach(dispose => dispose(null)); });
  const render = () => { disposers.splice(0).forEach(dispose => dispose(null)); hooks.cursor = 0; const elements = descendants(panel({ inspectorCollapsed: false, onOpenShortcuts: vi.fn(), onOpenAgentActivity: vi.fn(), onToggleInspector: vi.fn() })); const wrap = elements.find((entry) => entry.props.className === 'export-menu-wrap')!; wrap.props.ref.current = wrapNode; const popup = elements.find((entry) => entry.props['aria-label'] === 'Export active document'); if (popup) { menuRef = popup.props.ref; menuRef!.current = menuNode; } else if (menuRef) menuRef.current = null; elements.find((entry) => entry.props['aria-label'] === 'Export document')!.props.ref.current = trigger; const inputs = new Map<string, any>(); for (const element of elements.filter(entry => entry.type === 'select' && typeof entry.props['aria-label'] === 'string')) { const name = element.props['aria-label'], captured = physical.get(name) ?? { isConnected: true, value: '' }; physical.set(name, captured); if (typeof element.props.ref === 'function') { disposers.push(element.props.ref); element.props.ref(captured); } inputs.set(name, { ...element.props, onChange: (event: any) => { captured.value = event.target.value; element.props.onChange({ ...event, target: captured, currentTarget: captured }); } }); } hooks.effects.splice(0).forEach((effect) => effect()); return {
    menu: popup?.props, wrap: wrap.props,
    artwork: elements.find((entry) => entry.props['aria-label'] === 'Import artwork')!.props,
    sheet: elements.find((entry) => entry.props['aria-label'] === 'Slice a sprite-sheet image')!.props,
    selection: elements.find((entry) => entry.type === 'SpriteSheetImportDialog')?.props,
    toggle: elements.find((entry) => entry.props['aria-label'] === 'Export document')!.props,
    input: (label: string) => inputs.get(label),
    format: (label: string) => elements.find((entry) => entry.type === 'button' && descendants(entry).some((child) => child.type === 'span' && child.props.children === label))!.props,
  }; };
  const open = () => { const view = render(); if (!view.toggle['aria-expanded']) view.toggle.onClick(); return render(); };
  return { document, sprite, state, render, open, inside, firstControl, trigger, menuNode, wrapNode, runFrames: () => { for (const [id, callback] of frames) { frames.delete(id); callback(); } }, exportActiveDocument, importFiles, selectSpriteSheet, resolveImport: (value: { imported: number; warnings: string[] }) => resolveImport(value), resolveSelection: (value: { selection?: SpriteSheetSelection; cancelled?: boolean }) => resolveSelection(value), notify, resolve: (value: ExportResult = { exported: false, warnings: [] }) => resolve(value) };
}

describe('reviewed single-document export', () => {
  it('keeps explicit cancellation quiet even when the prepared artifact has warnings', async () => {
    const f = fixture(); const view = f.open(); view.input('Pixel export scale').onChange(change('4')); view.format('GIF').onClick();
    f.resolve({ exported: false, cancelled: true, warnings: ['Partial alpha was flattened.'] }); await flush();
    expect(f.notify).not.toHaveBeenCalled(); expect(f.exportActiveDocument).toHaveBeenCalledOnce();
    const next = f.open(); expect(next.input('Pixel export scale').value).toBe(4);
    next.format('APNG').onClick(); expect(f.exportActiveDocument).toHaveBeenCalledTimes(2);
  });

  it('still reports a refused export when it was not cancelled', async () => {
    const f = fixture(); f.open().format('PNG').onClick();
    f.resolve({ exported: false, warnings: ['The document changed before export.'] }); await flush();
    expect(f.notify).toHaveBeenCalledExactlyOnceWith('The document changed before export.', 'warning');
  });

  it('shows successful export warnings alongside the destination', async () => {
    const f = fixture(); f.open().format('GIF').onClick();
    f.resolve({ exported: true, filePath: '/exports/walk.gif', warnings: ['Timing was rounded to GIF ticks.', 'Partial alpha was flattened.'] }); await flush();
    expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('/exports/walk.gif'), 'warning');
    expect(f.notify.mock.calls[0][0]).toContain('Timing was rounded to GIF ticks.'); expect(f.notify.mock.calls[0][0]).toContain('Partial alpha was flattened.');
    expect(f.exportActiveDocument).toHaveBeenCalledOnce();
  });

  it('focuses on opening without leaving deferred focus that can override navigation', () => {
    const f = fixture(); f.open(); expect(f.firstControl.focus).toHaveBeenCalledOnce(); f.firstControl.focus.mockClear(); f.runFrames(); f.render(); expect(f.firstControl.focus).not.toHaveBeenCalled();
  });
  it('dismisses when focus leaves without restoring the trigger or allowing stale export', () => {
    const f = fixture(); const old = f.open(); old.wrap.onBlur?.({ currentTarget: f.wrapNode, relatedTarget: {} });
    expect(f.render().toggle['aria-expanded']).toBe(false); expect(f.trigger.focus).not.toHaveBeenCalled(); old.format('PNG').onClick(); expect(f.exportActiveDocument).not.toHaveBeenCalled();
  });
  it('preserves internal focus movement and ignores a replaced opening blur callback', () => {
    const f = fixture(); const old = f.open(); old.wrap.onBlur?.({ currentTarget: f.wrapNode, relatedTarget: f.inside }); expect(f.render().toggle['aria-expanded']).toBe(true);
    old.toggle.onClick(); f.open(); old.wrap.onBlur?.({ currentTarget: f.wrapNode, relatedTarget: {} }); expect(f.render().toggle['aria-expanded']).toBe(true);
  });
  it('keeps the trigger in the export focus region so clicking it closes the popup once', () => {
    const f = fixture(); const menu = f.open(); menu.wrap.onBlur({ currentTarget: f.wrapNode, relatedTarget: f.trigger });
    expect(f.render().toggle['aria-expanded']).toBe(true); f.render().toggle.onClick(); expect(f.render().toggle['aria-expanded']).toBe(false); f.runFrames(); expect(f.firstControl.focus).toHaveBeenCalledOnce();
  });
  it('leaves Escape from outside Export with the focused control', () => {
    const f = fixture(); f.open(); const event = { key: 'Escape', target: {}, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }; hooks.listeners.get('keydown')!(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.render().toggle['aria-expanded']).toBe(true); expect(f.trigger.focus).not.toHaveBeenCalled();
  });
  it('sends current scale and tag with the reviewed document revision', () => {
    const f = fixture(); const menu = f.open(); menu.input('Pixel export scale').onChange(change('4')); menu.input('Animation export range').onChange(change('walk')); menu.format('APNG').onClick(); expect(f.exportActiveDocument).toHaveBeenCalledExactlyOnceWith('apng', { scale: 4, animationTagId: 'walk', paletteCycleId: undefined, paletteCycleFrameId: undefined }, { documentId: f.document.id, revision: f.document.revision });
  });
  it('admits one request and holds reopening until it finishes', async () => {
    const f = fixture(); const menu = f.open(); menu.format('PNG').onClick(); menu.format('PNG').onClick(); expect(f.exportActiveDocument).toHaveBeenCalledOnce(); expect(f.render().toggle.disabled).toBe(false); expect(f.render().toggle['aria-disabled']).toBe(true); menu.toggle.onClick(); expect(f.render().toggle['aria-expanded']).toBe(false); f.resolve(); await flush(); expect(f.render().toggle['aria-disabled']).toBe(false);
  });
  it.each(['document', 'revision'])('refuses an old menu after the %s changes before repaint', (kind) => {
    const f = fixture(); const menu = f.open(); f.state.snapshot.activeDocument = { ...f.document, ...(kind === 'document' ? { id: 'other' } : { revision: f.document.revision + 1 }) }; menu.format('PNG').onClick(); expect(f.exportActiveDocument).not.toHaveBeenCalled();
  });
  it('does not carry a palette cycle into another document that reuses its IDs', () => {
    const f = fixture(); f.open().input('Palette-cycle export').onChange(change('cycle')); f.render(); f.state.snapshot.activeDocument = { ...f.document, id: 'other' }; f.render(); f.render(); expect(f.open().input('Palette-cycle export').value).toBe('');
  });
  it('retires format callbacks when an export menu is closed and reopened', () => {
    const f = fixture(); const old = f.open(); old.toggle.onClick(); f.open(); old.format('PNG').onClick(); expect(f.exportActiveDocument).not.toHaveBeenCalled();
  });
  it('rechecks current palette-cycle eligibility and source frame before export', () => {
    const f = fixture(); f.document.paletteCycles[0].stepMs = 105; const menu = f.open(); menu.input('Palette-cycle export').onChange(change('cycle')); menu.format('PNG').onClick(); menu.format('GIF').onClick(); expect(f.exportActiveDocument).not.toHaveBeenCalled(); menu.format('APNG').onClick(); expect(f.exportActiveDocument).toHaveBeenCalledExactlyOnceWith('apng', { scale: 1, animationTagId: undefined, paletteCycleId: 'cycle', paletteCycleFrameId: f.sprite.frameIds[0] }, { documentId: f.document.id, revision: f.document.revision });
  });
  it('reports uncertainty without replay and retires late feedback on unmount', async () => {
    const f = fixture(); f.exportActiveDocument.mockRejectedValueOnce(new Error('Reply lost')); const menu = f.open(); menu.input('Pixel export scale').onChange(change('4')); menu.format('PNG').onClick(); await flush(); expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/could not be confirmed/), 'error'); expect(f.exportActiveDocument).toHaveBeenCalledOnce();
    const next = f.open(); expect(next.input('Pixel export scale').value).toBe(4); next.format('PNG').onClick(); hooks.values.forEach((value) => value?.cleanup?.()); const writes = hooks.writes; f.resolve({ exported: true, warnings: [] }); await flush(); expect(hooks.writes).toBe(writes); expect(f.notify).toHaveBeenCalledOnce();
  });
  it('leaves handled, composing and modified Escape with its owner', () => {
    const f = fixture(); f.open(); const key = hooks.listeners.get('keydown')!;
    for (const property of ['defaultPrevented', 'isComposing', 'ctrlKey', 'metaKey', 'altKey', 'shiftKey']) { const event = { key: 'Escape', [property]: true, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }; key(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.render().toggle['aria-expanded']).toBe(true); }
    const plain = { key: 'Escape', target: f.inside, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }; key(plain); expect(plain.preventDefault).toHaveBeenCalledOnce(); expect(plain.stopImmediatePropagation).toHaveBeenCalledOnce(); expect(f.render().toggle['aria-expanded']).toBe(false);
  });

});


describe('toolbar artwork and sprite-sheet picker ownership', () => {
  it.each(['artwork', 'sheet'] as const)('admits one %s request and holds both pickers', async (kind) => {
    const f = fixture(); const view = f.render(); view[kind].onClick(); view.artwork.onClick(); view.sheet.onClick(); expect(f.importFiles.mock.calls.length + f.selectSpriteSheet.mock.calls.length).toBe(1); expect(f.render().artwork['aria-disabled']).toBe(true); expect(f.render().sheet['aria-disabled']).toBe(true);
    if (kind === 'artwork') f.resolveImport({ imported: 0, warnings: [] }); else f.resolveSelection({ cancelled: true }); await flush(); expect(f.render().artwork['aria-disabled']).toBe(false); expect(f.render().sheet['aria-disabled']).toBe(false); expect(f.notify).not.toHaveBeenCalled();
  });
  it('retires old picker callbacks on toolbar cleanup', () => {
    const f = fixture(); const view = f.render(); hooks.values.forEach((value) => value?.cleanup?.()); view.artwork.onClick(); view.sheet.onClick(); expect(f.importFiles).not.toHaveBeenCalled(); expect(f.selectSpriteSheet).not.toHaveBeenCalled();
  });
  it.each(['artwork', 'sheet'] as const)('ignores a late %s result after cleanup', async (kind) => {
    const f = fixture(); f.render()[kind].onClick(); hooks.values.forEach((value) => value?.cleanup?.()); const writes = hooks.writes;
    if (kind === 'artwork') f.resolveImport({ imported: 1, warnings: [] }); else f.resolveSelection({ selection: { id: 'sheet', name: 'Sheet', width: 32, height: 32, previewDataUrl: 'data:image/png;base64,fixture', suggestedFrameWidth: 16, suggestedFrameHeight: 16, expiresAt: new Date().toISOString() } }); await flush(); expect(f.notify).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it('holds new pickers until the current slicing dialog closes', async () => {
    const f = fixture(); const view = f.render(); view.sheet.onClick(); const selection = { id: 'sheet', name: 'Sheet', width: 32, height: 32, previewDataUrl: 'data:image/png;base64,fixture', suggestedFrameWidth: 16, suggestedFrameHeight: 16, expiresAt: new Date().toISOString() }; f.resolveSelection({ selection }); await flush(); view.sheet.onClick(); view.artwork.onClick(); expect(f.selectSpriteSheet).toHaveBeenCalledOnce(); expect(f.importFiles).not.toHaveBeenCalled(); expect(f.render().selection.selection).toBe(selection); f.render().selection.onClose(); f.render().artwork.onClick(); expect(f.importFiles).toHaveBeenCalledOnce();
  });
  it.each(['artwork', 'sheet'] as const)('contains %s picker failure and permits an explicit retry', async (kind) => {
    const f = fixture(); if (kind === 'artwork') f.importFiles.mockRejectedValueOnce(new Error('Reply lost')); else f.selectSpriteSheet.mockRejectedValueOnce(new Error('Invalid image')); f.render()[kind].onClick(); await flush(); expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/could not be/), 'error'); expect(f.render()[kind]['aria-disabled']).toBe(false); f.render()[kind].onClick(); expect(f.importFiles.mock.calls.length + f.selectSpriteSheet.mock.calls.length).toBe(2);
  });
  it('captures the current import mode and reports a confirmed import', async () => {
    const f = fixture(); const view = f.render(); f.state.snapshot.activeDocument = createIllustrationDocument(); view.artwork.onClick(); expect(f.importFiles).toHaveBeenCalledExactlyOnceWith(false); f.resolveImport({ imported: 2, warnings: [] }); await flush(); expect(f.notify).toHaveBeenCalledExactlyOnceWith('Imported 2 documents.', 'success');
  });

});

describe('toolbar import guarded keyboard availability', () => {
  it('keeps both ready import buttons as guarded keyboard stops', () => {
    const f = fixture(), view = f.render();
    expect(view.artwork.disabled).not.toBe(true); expect(view.sheet.disabled).not.toBe(true);
    expect(view.artwork['aria-disabled']).toBe(false); expect(view.sheet['aria-disabled']).toBe(false);
  });
  it.each(['artwork', 'sheet'] as const)('keeps both keyboard stops while %s is pending', kind => {
    const f = fixture(), view = f.render(); view[kind].onClick(); const pending = f.render();
    expect(pending.artwork.disabled).not.toBe(true); expect(pending.sheet.disabled).not.toBe(true);
    expect(pending.artwork['aria-disabled']).toBe(true); expect(pending.sheet['aria-disabled']).toBe(true);
    pending.artwork.onClick(); pending.sheet.onClick(); expect(f.importFiles.mock.calls.length + f.selectSpriteSheet.mock.calls.length).toBe(1);
  });
  it('keeps background import availability guarded while a sheet owns its dialog', async () => {
    const f = fixture(); f.render().sheet.onClick(); const selection: SpriteSheetSelection = { id: 'sheet', name: 'Sheet', width: 32, height: 32, previewDataUrl: 'data:image/png;base64,fixture', suggestedFrameWidth: 16, suggestedFrameHeight: 16, expiresAt: new Date().toISOString() }; f.resolveSelection({ selection }); await flush();
    const selected = f.render(); expect(selected.artwork.disabled).not.toBe(true); expect(selected.sheet.disabled).not.toBe(true);
    expect(selected.artwork['aria-disabled']).toBe(true); expect(selected.sheet['aria-disabled']).toBe(true);
    selected.artwork.onClick(); selected.sheet.onClick(); expect(f.selectSpriteSheet).toHaveBeenCalledOnce(); expect(f.importFiles).not.toHaveBeenCalled(); expect(selected.selection.selection).toBe(selection);
  });
});
