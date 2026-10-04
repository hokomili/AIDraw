import { createElement, useState, useRef, useEffect, useLayoutEffect, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => {
  const effect = (setup: () => (() => void) | undefined, deps?: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (previous && deps && previous.deps?.length === deps.length && deps.every((value, position) => Object.is(value, previous.deps[position]))) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps, cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  };
  return { ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback, useEffect: effect, useLayoutEffect: effect,
    useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  };
});
const nativeCleanups: (() => void)[] = [];
afterEach(() => { nativeCleanups.splice(0).forEach((cleanup) => cleanup()); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'BatchExportDialog')!;
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const change = (value: string) => ({ target: { value } });
function fixture() {
  let resolve!: (value: { cancelled?: boolean; items: [] }) => void; const batchExportDocuments = vi.fn(() => new Promise<{ cancelled?: boolean; items: [] }>((done) => { resolve = done; })); const onClose = vi.fn();
  const props = { documentCount: 2, onClose };
  class FixtureElement {}
  const opener = new FixtureElement(); const document = { activeElement: opener };
  const panel = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useEffect, useLayoutEffect, usePointerState, document, HTMLElement: FixtureElement, EditorDialog: 'dialog', BatchResultDialog: 'result', Download: 'icon', window: { aidraw: { batchExportDocuments } } });
  const surface = () => { hooks.cursor = 0; return panel(props); };
  const physical = new Map<string, { isConnected: boolean; value: string }>(), disposers: ((source: { isConnected: boolean; value: string } | null) => void)[] = [];
  nativeCleanups.push(() => { disposers.splice(0).forEach(dispose => dispose(null)); });
  const render = () => { disposers.splice(0).forEach(dispose => dispose(null)); const elements = descendants(surface());
    const inputs = new Map<string, any>();
    for (const label of elements.filter(element => element.type === 'label')) {
      const name = descendants(label).find(element => element.type === 'span')?.props.children, element = descendants(label).find(element => element.type === 'input' || element.type === 'select'); if (typeof name !== 'string' || !element) continue;
      const captured = physical.get(name) ?? { isConnected: true, value: '' }; physical.set(name, captured); if (typeof element.props.ref === 'function') { disposers.push(element.props.ref); element.props.ref(captured); }
      inputs.set(name, { ...element.props, onChange: (event: any) => { captured.value = event.target.value; element.props.onChange({ ...event, target: captured, currentTarget: captured }); } });
    }
    const input = (label: string) => inputs.get(label);
    return { input, submit: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary-modal-button')!.props, close: elements.find((entry) => entry.type === 'button' && entry.props.className === 'secondary-modal-button')!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  return { props, render, surface, opener, document, batchExportDocuments, onClose, resolve: (value: { cancelled?: boolean; items: [] }) => resolve(value) };
}

describe('batch export current settings', () => {
  it('keeps every warning visible beside the successful export path and preserves failure details', () => {
    const resultComponent = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'BatchResultDialog')!;
    const panel = runInNewContext(ts.transpileModule(`(${resultComponent.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, EditorDialog: 'dialog' });
    const close = vi.fn(); const elements = descendants(panel({ title: 'Batch export complete', onClose: close, result: { items: [
      { documentId: 'one', name: 'Walk', status: 'exported', filePath: '/exports/walk.gif', warnings: ['Timing was rounded.', 'Partial alpha was flattened.'] },
      { documentId: 'two', name: 'Run', status: 'failed', error: 'The target could not be written.', warnings: [] },
      { documentId: 'three', name: 'Map', status: 'skipped', warnings: ['This format requires a sprite.'] },
    ] } }));
    const text = (node: any): string => Array.isArray(node) ? node.map(text).join(' ') : node?.props ? text(node.props.children) : typeof node === 'string' ? node : '';
    const rows = elements.filter((entry) => String(entry.props.className).startsWith('batch-result-row '));
    expect(text(rows[0])).toContain('/exports/walk.gif'); expect(text(rows[0])).toContain('Timing was rounded.'); expect(text(rows[0])).toContain('Partial alpha was flattened.');
    expect(text(rows[1])).toContain('The target could not be written.'); expect(text(rows[2])).toContain('This format requires a sprite.');
    elements.find((entry) => entry.type === 'button')!.props.onClick(); expect(close).toHaveBeenCalledOnce();
  });

  it('uses the latest tag and scale with a changed animation format before repaint', () => {
    const f = fixture(); f.render().input('Format').onChange(change('gif')); const view = f.render(); view.input('Shared pixel-animation tag (optional)').onChange(change('  Walk  ')); view.input('Pixel presentation scale').onChange(change('4')); view.input('Format').onChange(change('apng')); view.submit.onClick(); expect(f.batchExportDocuments).toHaveBeenCalledExactlyOnceWith('apng', { scale: 4, animationTagName: 'Walk' });
  });
  it('holds old input callbacks while exporting and preserves settings after cancellation', async () => {
    const f = fixture(); const view = f.render(); view.submit.onClick(); view.input('Format').onChange(change('gif')); view.input('Pixel presentation scale').onChange(change('16')); f.resolve({ cancelled: true, items: [] }); await flush(); expect(f.render().input('Format').value).toBe('png'); expect(f.render().input('Pixel presentation scale').value).toBe(1);
  });
  it('retires old setting callbacks on Close', () => {
    const f = fixture(); const view = f.render(); view.close.onClick(); const writes = hooks.writes; view.input('Format').onChange(change('gif')); view.input('Pixel presentation scale').onChange(change('16')); view.submit.onClick(); expect(hooks.writes).toBe(writes); expect(f.batchExportDocuments).not.toHaveBeenCalled();
  });
  it('retires fields and late replies on cleanup', async () => {
    const f = fixture(); const view = f.render(); view.submit.onClick(); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); const writes = hooks.writes; view.input('Format').onChange(change('gif')); f.resolve({ items: [] }); await flush(); expect(hooks.writes).toBe(writes); expect(f.onClose).not.toHaveBeenCalled();
  });
});

describe('batch export guarded keyboard availability and current view', () => {
  it('keeps ready export as a guarded keyboard stop', () => {
    const f = fixture(), view = f.render(); expect(view.submit.disabled).not.toBe(true); expect(view.submit['aria-disabled']).toBe(false);
  });
  it('keeps pending export reachable while refusing repetition', () => {
    const f = fixture(), view = f.render(); view.submit.onClick(); const pending = f.render();
    expect(pending.submit.disabled).not.toBe(true); expect(pending.submit['aria-disabled']).toBe(true);
    pending.submit.onClick(); expect(f.batchExportDocuments).toHaveBeenCalledOnce();
  });
  it('keeps empty-workspace export reachable without dispatching', () => {
    const f = fixture(); f.props.documentCount = 0; const view = f.render(); expect(view.submit.disabled).not.toBe(true); expect(view.submit['aria-disabled']).toBe(true);
    view.submit.onClick(); expect(f.batchExportDocuments).not.toHaveBeenCalled();
  });
  it('refuses a retained export after the committed document count becomes zero', () => {
    const f = fixture(), old = f.render(); f.props.documentCount = 0; f.render(); old.submit.onClick(); expect(f.batchExportDocuments).not.toHaveBeenCalled();
  });
  it('admits a retained export after the committed document count becomes available', () => {
    const f = fixture(); f.props.documentCount = 0; const old = f.render(); f.props.documentCount = 2; f.render(); old.submit.onClick();
    expect(f.batchExportDocuments).toHaveBeenCalledExactlyOnceWith('png', { scale: 1, animationTagName: undefined });
  });
  it('retires form submission and settings after results arrive', async () => {
    const f = fixture(), old = f.render(); old.submit.onClick(); f.resolve({ items: [] }); await flush(); const writes = hooks.writes;
    old.submit.onClick(); old.input('Format').onChange(change('gif')); expect(f.batchExportDocuments).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes);
  });
});

describe('batch export result focus ownership', () => {
  it('preserves the original opening fallback through form updates and result replacement', async () => {
    const f = fixture(); const opening = f.surface().props.returnFocusRef;
    expect(opening?.current).toBe(f.opener); f.document.activeElement = {}; f.render();
    expect(f.surface().props.returnFocusRef).toBe(opening); f.render().submit.onClick(); f.resolve({ items: [] }); await flush();
    const result = f.surface(); expect(result.type).toBe('result'); expect(result.props.returnFocusRef).toBe(opening); expect(opening.current).toBe(f.opener);
    result.props.onClose(); result.props.onClose(); expect(f.onClose).toHaveBeenCalledOnce();
  });
  it('passes the original opening fallback to the existing result dialog focus owner', () => {
    const resultComponent = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'BatchResultDialog')!;
    const panel = runInNewContext(ts.transpileModule(`(${resultComponent.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, EditorDialog: 'dialog' });
    const fallback = { current: {} }; const result = panel({ title: 'Batch export complete', result: { items: [] }, onClose: vi.fn(), returnFocusRef: fallback });
    expect(result.props.returnFocusRef).toBe(fallback);
  });
});
