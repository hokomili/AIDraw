import { createElement, useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, pixelAnimationTagSpans, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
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
afterEach(() => { hooks.values.forEach((value) => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.writes = 0; hooks.listeners.clear(); });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TopBar')!;
const tags: Record<string, string> = {}; const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) { const tag = node.tagName.getText(parsed); if (/^[A-Z]\w*$/.test(tag)) tags[tag] = tag; } ts.forEachChild(node, visit); }; visit(component);
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const change = (value: string) => ({ target: { value } });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite; sprite.tags = [{ id: 'walk', name: 'Walk', fromFrameId: sprite.frameIds[0], toFrameId: sprite.frameIds[0], direction: 'forward', color: '#ff0000' }]; document.paletteCycles = [{ id: 'cycle', name: 'Water', fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 }];
  const notify = vi.fn(); const state = { snapshot: { activeDocument: document, mcp: { sessions: [] } }, canvasAnimation: { activeAssetId: sprite.id, activeFrameId: sprite.frameIds[0] }, notify };
  const store = Object.assign((select: (state: any) => any) => select(state), { getState: () => state }); let resolve!: (value: { exported: boolean; warnings: string[]; filePath?: string }) => void;
  const exportActiveDocument = vi.fn(() => new Promise<{ exported: boolean; warnings: string[]; filePath?: string }>((done) => { resolve = done; }));
  const panel = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { ...tags, React: { createElement }, useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, useId: () => 'export-menu', usePointerState, useEditorStore: store, pixelAnimationTagSpans, resolveScopedAnimationTagId, shortcutChordForAction: () => 'i', shortcutChordLabel: () => 'I', shortcutAriaKeyShortcuts: () => 'I', window: { aidraw: { exportActiveDocument }, requestAnimationFrame: () => 1, cancelAnimationFrame: vi.fn(), addEventListener: (key: string, listener: (event: any) => void) => hooks.listeners.set(key, listener), removeEventListener: (key: string) => hooks.listeners.delete(key) } });
  const render = () => { hooks.cursor = 0; const elements = descendants(panel({ inspectorCollapsed: false, onOpenShortcuts: vi.fn(), onOpenAgentActivity: vi.fn(), onToggleInspector: vi.fn() })); hooks.effects.splice(0).forEach((effect) => effect()); return {
    toggle: elements.find((entry) => entry.props['aria-label'] === 'Export document')!.props,
    input: (label: string) => elements.find((entry) => entry.props['aria-label'] === label)!.props,
    format: (label: string) => elements.find((entry) => entry.type === 'button' && descendants(entry).some((child) => child.type === 'span' && child.props.children === label))!.props,
  }; };
  const open = () => { const view = render(); if (!view.toggle['aria-expanded']) view.toggle.onClick(); return render(); };
  return { document, sprite, state, render, open, exportActiveDocument, notify, resolve: (value = { exported: false, warnings: [] as string[] }) => resolve(value) };
}

describe('reviewed single-document export', () => {
  it('sends current scale and tag with the reviewed document revision', () => {
    const f = fixture(); const menu = f.open(); menu.input('Pixel export scale').onChange(change('4')); menu.input('Animation export range').onChange(change('walk')); menu.format('APNG').onClick(); expect(f.exportActiveDocument).toHaveBeenCalledExactlyOnceWith('apng', { scale: 4, animationTagId: 'walk', paletteCycleId: undefined, paletteCycleFrameId: undefined }, { documentId: f.document.id, revision: f.document.revision });
  });
  it('admits one request and holds reopening until it finishes', async () => {
    const f = fixture(); const menu = f.open(); menu.format('PNG').onClick(); menu.format('PNG').onClick(); expect(f.exportActiveDocument).toHaveBeenCalledOnce(); expect(f.render().toggle.disabled).toBe(true); menu.toggle.onClick(); expect(f.render().toggle['aria-expanded']).toBe(false); f.resolve(); await flush(); expect(f.render().toggle.disabled).toBe(false);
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
    const plain = { key: 'Escape', preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() }; key(plain); expect(plain.preventDefault).toHaveBeenCalledOnce(); expect(plain.stopImmediatePropagation).toHaveBeenCalledOnce(); expect(f.render().toggle['aria-expanded']).toBe(false);
  });

});
