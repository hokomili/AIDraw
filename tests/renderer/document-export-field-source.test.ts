import { createElement, useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, pixelAnimationTagSpans, type AIDrawDocument, type PixelSprite } from '@aidraw/core';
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
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
type Field = 'scale' | 'tag' | 'cycle';
const labels: Record<Field, string> = { scale: 'Pixel export scale', tag: 'Animation export range', cycle: 'Palette-cycle export' };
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
  const props = { inspectorCollapsed: false, onOpenShortcuts: vi.fn(), onOpenAgentActivity: vi.fn(), onToggleInspector: vi.fn() };
  const physical = new Map<string, { isConnected: boolean; value: string }>(), disposers: ((source: { isConnected: boolean; value: string } | null) => void)[] = [];
  nativeCleanups.push(() => { disposers.splice(0).forEach(dispose => dispose(null)); });
  const render = () => { disposers.splice(0).forEach(dispose => dispose(null)); hooks.cursor = 0; const elements = descendants(panel(props)); const wrap = elements.find((entry) => entry.props.className === 'export-menu-wrap')!; wrap.props.ref.current = wrapNode; const popup = elements.find((entry) => entry.props['aria-label'] === 'Export active document'); if (popup) { menuRef = popup.props.ref; menuRef!.current = menuNode; } else if (menuRef) menuRef.current = null; elements.find((entry) => entry.props['aria-label'] === 'Export document')!.props.ref.current = trigger; const inputs = new Map<string, any>(); for (const element of elements.filter(entry => entry.type === 'select' && typeof entry.props['aria-label'] === 'string')) { const name = element.props['aria-label'], captured = physical.get(name) ?? { isConnected: true, value: '' }; physical.set(name, captured); if (typeof element.props.ref === 'function') { disposers.push(element.props.ref); element.props.ref(captured); } inputs.set(name, { ...element.props, source: captured, change: (value: string, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); }, release: () => { if (typeof element.props.ref === 'function') element.props.ref(null); } }); } hooks.effects.splice(0).forEach((effect) => effect()); return {
    menu: popup?.props, wrap: wrap.props,
    artwork: elements.find((entry) => entry.props['aria-label'] === 'Import artwork')!.props,
    sheet: elements.find((entry) => entry.props['aria-label'] === 'Slice a sprite-sheet image')!.props,
    selection: elements.find((entry) => entry.type === 'SpriteSheetImportDialog')?.props,
    toggle: elements.find((entry) => entry.props['aria-label'] === 'Export document')!.props,
    input: (label: string) => inputs.get(label),
    format: (label: string) => elements.find((entry) => entry.type === 'button' && descendants(entry).some((child) => child.type === 'span' && child.props.children === label))!.props,
  }; };
  const open = () => { const view = render(); if (!view.toggle['aria-expanded']) view.toggle.onClick(); return render(); };
  return { props, replace: (field: Field) => { physical.get(labels[field])!.isConnected = false; physical.set(labels[field], { isConnected: true, value: '' }); }, document, sprite, state, render, open, inside, firstControl, trigger, menuNode, wrapNode, runFrames: () => { for (const [id, callback] of frames) { frames.delete(id); callback(); } }, exportActiveDocument, importFiles, selectSpriteSheet, resolveImport: (value: { imported: number; warnings: string[] }) => resolveImport(value), resolveSelection: (value: { selection?: SpriteSheetSelection; cancelled?: boolean }) => resolveSelection(value), notify, resolve: (value: ExportResult = { exported: false, warnings: [] }) => resolve(value) };
}


describe('document export native settings field source ownership', () => {
  for (const field of ['scale', 'tag', 'cycle'] as const) {
    const value = field === 'scale' ? '4' : field === 'tag' ? 'walk' : 'cycle';
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal'] as const)(`refuses retired ${field} %s before reviewed settings or export changes`, retirement => {
      const f = fixture(), old = f.open(), control = old.input(labels[field]);
      if (retirement === 'detached') control.source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(field); f.render(); }
      else if (retirement === 'props refresh') { f.props.inspectorCollapsed = true; f.render(); }
      else if (retirement === 'connected ref disposal') control.release();
      const writes = hooks.writes; control.change(value, retirement === 'unregistered' ? { isConnected: true, value: '' } : undefined); expect(hooks.writes).toBe(writes); expect(f.exportActiveDocument).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled();
      const current = f.render(); expect([current.input(labels.scale).value, current.input(labels.tag).value, current.input(labels.cycle).value]).toEqual([1, '', '']);
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${field} %s exact through reviewed cancelled export`, async refresh => {
      const f = fixture(), first = f.open(); if (refresh === 'props refresh') f.props.inspectorCollapsed = true; const current = f.render(); first.input(labels[field]).release();
      current.input(labels[field]).change(value, undefined, { isConnected: true, value: field === 'scale' ? '16' : '' }); current.format('APNG').onClick();
      expect(f.exportActiveDocument).toHaveBeenCalledExactlyOnceWith('apng', { scale: field === 'scale' ? 4 : 1, animationTagId: field === 'tag' ? 'walk' : undefined, paletteCycleId: field === 'cycle' ? 'cycle' : undefined, paletteCycleFrameId: field === 'cycle' ? f.sprite.frameIds[0] : undefined }, { documentId: f.document.id, revision: f.document.revision });
      f.resolve({ exported: false, cancelled: true, warnings: ['Prepared warning'] }); await flush(); expect(f.notify).not.toHaveBeenCalled();
      const restored = f.open(); expect([restored.input(labels.scale).value, restored.input(labels.tag).value, restored.input(labels.cycle).value]).toEqual([field === 'scale' ? 4 : 1, field === 'tag' ? 'walk' : '', field === 'cycle' ? 'cycle' : '']);
    });
  }
});
