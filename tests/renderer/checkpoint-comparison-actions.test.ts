import { createElement, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'CheckpointComparisonDialog')!;
const panel = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, usePointerState, ModalShell: 'dialog' });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function text(value: any): string { return Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : typeof value === 'string' || typeof value === 'number' ? String(value) : ''; }
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture() {
  const comparison = { checkpoint: { id: 'checkpoint', documentId: 'document', name: 'Before' }, current: { revision: 8, width: 16, height: 16, dataUrl: '' }, saved: { revision: 3, width: 16, height: 16, dataUrl: '' }, candidates: [{ id: 'one', name: 'One', detail: 'Layer' }, { id: 'two', name: 'Two', detail: 'Layer' }] };
  let resolve!: () => void;
  const onRestore = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
  const onMerge = vi.fn<(ids: string[]) => Promise<void>>(() => new Promise<void>((done) => { resolve = done; })); const onClose = vi.fn();
  const render = () => {
    hooks.cursor = 0; const elements = descendants(panel({ comparison, pixelArt: true, onRestore, onMerge, onClose }));
    return { checks: elements.filter((entry) => entry.type === 'input' && entry.props.type === 'checkbox').map((entry) => entry.props),
      restore: elements.find((entry) => entry.type === 'button' && entry.props.className === 'primary')!.props,
      merge: elements.find((entry) => entry.type === 'button' && /^Merg/.test(text(entry)))!.props,
      close: elements.find((entry) => entry.type === 'button' && text(entry) === 'Reject')!.props,
      shell: elements.find((entry) => entry.type === 'dialog')!.props,
      error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  return { render, onRestore, onMerge, onClose, resolve: () => resolve() };
}
describe('checkpoint comparison action ownership', () => {
  it('merges current unique choices before repaint', async () => {
    const f = fixture(); const view = f.render(); view.checks[1].onChange({ target: { checked: true } }); view.checks[1].onChange({ target: { checked: true } }); view.checks[0].onChange({ target: { checked: true } }); view.merge.onClick();
    expect(f.onMerge).toHaveBeenCalledExactlyOnceWith(['two', 'one']); f.resolve(); await flush();
  });
  it.each(['merge', 'restore'] as const)('serializes %s against both actions, Reject and candidate edits', async (action) => {
    const f = fixture(); f.render().checks[0].onChange({ target: { checked: true } }); const view = f.render(); view[action].onClick();
    view.merge.onClick(); view.restore.onClick(); view.close.onClick(); view.shell.onClose(); view.checks[1].onChange({ target: { checked: true } });
    expect(f.onMerge.mock.calls.length + f.onRestore.mock.calls.length).toBe(1); expect(f.onClose).not.toHaveBeenCalled();
    const busy = f.render(); expect(busy.merge.disabled).toBe(true); expect(busy.restore.disabled).toBe(true); expect(busy.close.disabled).toBe(true); expect(busy.checks.every((entry) => entry.disabled)).toBe(true); expect(busy.checks[1].checked).toBe(false);
    f.resolve(); await flush(); expect(f.render().restore.disabled).toBe(false);
  });
  it('closes once and retires its old action/choice callbacks', () => {
    const f = fixture(); const view = f.render(); view.close.onClick(); view.shell.onClose(); const writes = hooks.writes;
    view.restore.onClick(); view.merge.onClick(); view.checks[0].onChange({ target: { checked: true } });
    expect(f.onClose).toHaveBeenCalledOnce(); expect(f.onRestore).not.toHaveBeenCalled(); expect(f.onMerge).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it.each(['merge', 'restore'] as const)('contains an uncertain %s reply and retains choices without replay', async (action) => {
    const f = fixture(); f.render().checks[0].onChange({ target: { checked: true } }); f[action === 'merge' ? 'onMerge' : 'onRestore'].mockRejectedValueOnce(new Error('reply lost'));
    const result = await Promise.allSettled([f.render()[action].onClick()]); await flush(); expect(result[0].status).toBe('fulfilled');
    expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().checks[0].checked).toBe(true); expect(f.onClose).not.toHaveBeenCalled();
    expect(f.onMerge.mock.calls.length + f.onRestore.mock.calls.length).toBe(1);
  });
  it('retires pending completion after layout cleanup', async () => {
    const f = fixture(); const view = f.render(); view.restore.onClick(); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); const writes = hooks.writes;
    view.restore.onClick(); f.resolve(); await flush(); expect(f.onRestore).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes); expect(f.onClose).not.toHaveBeenCalled();
  });
});
