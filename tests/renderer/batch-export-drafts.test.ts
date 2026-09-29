import { createElement, useState, useRef, useEffect, useLayoutEffect, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => {
  const effect = (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); };
  return { ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback, useEffect: effect, useLayoutEffect: effect,
    useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  };
});
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'BatchExportDialog')!;
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const change = (value: string) => ({ target: { value } });
function fixture() {
  let resolve!: (value: { cancelled?: boolean; items: [] }) => void; const batchExportDocuments = vi.fn(() => new Promise<{ cancelled?: boolean; items: [] }>((done) => { resolve = done; })); const onClose = vi.fn();
  const panel = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useEffect, useLayoutEffect, usePointerState, EditorDialog: 'dialog', BatchResultDialog: 'result', Download: 'icon', window: { aidraw: { batchExportDocuments } } });
  const render = () => { hooks.cursor = 0; const elements = descendants(panel({ documentCount: 2, onClose }));
    const input = (label: string) => descendants(elements.find((element) => element.type === 'label' && descendants(element).some((child) => child.type === 'span' && child.props.children === label))).find((element) => element.type === 'input' || element.type === 'select')!.props;
    return { input, submit: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary-modal-button')!.props, close: elements.find((entry) => entry.type === 'button' && entry.props.className === 'secondary-modal-button')!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  return { render, batchExportDocuments, onClose, resolve: (value: { cancelled?: boolean; items: [] }) => resolve(value) };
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
