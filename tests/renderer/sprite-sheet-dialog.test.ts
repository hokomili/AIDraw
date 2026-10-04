import { createElement, useState, useRef, useLayoutEffect, useMemo, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';
import { prepareSpriteSheetDraft } from '../../src/renderer/sprite-sheet-draft';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback, useMemo: (factory: () => unknown) => factory(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
const nativeCleanups: (() => void)[] = [];
afterEach(() => { nativeCleanups.splice(0).forEach((cleanup) => cleanup()); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'SpriteSheetImportDialog')!;
function evaluate(code: string, context: object) { return runInNewContext(ts.transpileModule(`(${code})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, useMemo, usePointerState, prepareSpriteSheetDraft, ModalShell: 'dialog', ...context }); }
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const submitEvent = () => ({ preventDefault: vi.fn() });
const inputEvent = (value: string) => ({ target: { value }, currentTarget: { value } });
function fixture() {
  const selection = { id: 'sheet-one', name: 'Sheet', width: 64, height: 32, previewDataUrl: 'data:image/png;base64,fixture', suggestedFrameWidth: 16, suggestedFrameHeight: 16, expiresAt: new Date(Date.now() + 120_000).toISOString() };
  let resolve!: (value: { imported: boolean; warnings: string[]; cancelled?: boolean }) => void;
  const importSpriteSheet = vi.fn(() => new Promise<{ imported: boolean; warnings: string[]; cancelled?: boolean }>((done) => { resolve = done; })); const onClose = vi.fn(); const notify = vi.fn();
  const panel = evaluate(component.getText(parsed), { useEditorStore: (select: (state: any) => any) => select({ notify }), window: { aidraw: { importSpriteSheet } } });
  const physical = new Map<string, { isConnected: boolean; value: string; checked: boolean }>(), disposers: ((source: { isConnected: boolean; value: string; checked: boolean } | null) => void)[] = [];
  nativeCleanups.push(() => { disposers.splice(0).forEach(dispose => dispose(null)); });
  const render = () => { disposers.splice(0).forEach(dispose => dispose(null)); hooks.cursor = 0; const elements = descendants(panel({ selection, onClose }));
    const inputs = new Map<string, any>();
    for (const label of elements.filter(element => element.type === 'label')) {
      const name = descendants(label).find(element => element.type === 'strong' || (element.type === 'span' && typeof element.props.children === 'string'))?.props.children, element = descendants(label).find(element => element.type === 'input' || element.type === 'select'); if (typeof name !== 'string' || !element) continue;
      const captured = physical.get(name) ?? { isConnected: true, value: '', checked: false }; physical.set(name, captured); if (typeof element.props.ref === 'function') { disposers.push(element.props.ref); element.props.ref(captured); }
      inputs.set(name, { ...element.props, onChange: (event: any) => { if (typeof event.target.checked === 'boolean') captured.checked = event.target.checked; else captured.value = event.target.value; element.props.onChange({ ...event, target: captured, currentTarget: captured }); } });
    }
    const input = (label: string) => inputs.get(label);
    return { input, form: elements.find((entry) => entry.type === 'form')!.props, close: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Cancel')!.props, submit: elements.find((entry) => entry.type === 'button' && entry.props.type === 'submit')!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children, rectangles: elements.filter((entry) => entry.type === 'rect').map((entry) => entry.props) };
  };
  return { selection, render, importSpriteSheet, onClose, notify, resolve: (value: { imported: boolean; warnings: string[]; cancelled?: boolean }) => resolve(value) };
}

describe('sprite-sheet slicing draft and submission ownership', () => {
  it('imports current dimensions, timing, order and flags before repaint', () => {
    const f = fixture(); const view = f.render(); view.input('Frame width').onChange(inputEvent('8')); view.input('Frame duration').onChange(inputEvent('125')); view.input('Read order').onChange(inputEvent('columns')); view.input('Trim shared transparent border').onChange({ target: { checked: true } }); view.input('Skip empty cells').onChange({ target: { checked: true } }); view.form.onSubmit(submitEvent());
    expect(f.importSpriteSheet).toHaveBeenCalledExactlyOnceWith('sheet-one', { frameWidth: 8, frameHeight: 16, durationMs: 125, marginX: 0, marginY: 0, spacingX: 0, spacingY: 0, order: 'columns', trimTransparent: true, skipEmpty: true, frameCount: undefined });
  });
  it('retains empty required input and refuses invalid current settings', () => {
    const f = fixture(); const view = f.render(); view.input('Margin X').onChange(inputEvent('')); view.form.onSubmit(submitEvent()); expect(f.importSpriteSheet).not.toHaveBeenCalled(); expect(f.render().input('Margin X').value).toBe(''); expect(f.render().submit['aria-disabled']).toBe(true); expect(f.render().error).toMatch(/margin/i);
  });
  it('serializes submissions and holds every setting until confirmation', async () => {
    const f = fixture(); const view = f.render(); view.form.onSubmit(submitEvent()); view.form.onSubmit(submitEvent()); view.input('Frame width').onChange(inputEvent('8')); view.input('Read order').onChange(inputEvent('columns')); view.input('Skip empty cells').onChange({ target: { checked: true } }); expect(f.importSpriteSheet).toHaveBeenCalledOnce(); expect(f.render().input('Frame width').readOnly).toBe(true); expect(f.render().input('Read order').disabled).toBe(true); expect(f.render().input('Skip empty cells').disabled).toBe(true);
    f.resolve({ imported: false, warnings: ['Refused import'] }); await flush(); expect(f.render().error).toMatch(/Refused import/); expect(Number(f.render().input('Frame width').value)).toBe(16); expect(f.render().input('Read order').value).toBe('rows'); expect(f.render().input('Skip empty cells').checked).toBe(false);
  });
  it('closes once and retires old submission and input callbacks', () => {
    const f = fixture(); const view = f.render(); view.close.onClick(); view.close.onClick(); const writes = hooks.writes; view.form.onSubmit(submitEvent()); view.input('Frame width').onChange(inputEvent('8')); expect(f.onClose).toHaveBeenCalledOnce(); expect(f.importSpriteSheet).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it('retires late import replies and controls on layout cleanup', async () => {
    const f = fixture(); const view = f.render(); view.form.onSubmit(submitEvent()); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); const writes = hooks.writes; view.form.onSubmit(submitEvent()); f.resolve({ imported: true, warnings: [] }); await flush(); expect(f.importSpriteSheet).toHaveBeenCalledOnce(); expect(f.notify).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it('keys each selected image separately and does not let an old close clear a new selection', () => {
    let expression = ''; const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'SpriteSheetImportDialog') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const first = { id: 'first' }; const second = { id: 'second' }; let current = first; const context = { SpriteSheetImportDialog: 'dialog', spriteSheetSelection: first, setSpriteSheetSelection: (value: any) => { current = typeof value === 'function' ? value(current) : value; } };
    const old = evaluate(expression, context) as ReactElement<any>; current = second; old.props.onClose(); expect(current).toBe(second); expect(old.key).toBe('first');
  });
  it('clears the optional frame count back to the complete preview and rejects fractional dimensions', () => {
    const f = fixture(); const view = f.render(); view.input('Frame count').onChange(inputEvent('2')); expect(f.render().rectangles).toHaveLength(2); f.render().input('Frame count').onChange(inputEvent('')); expect(f.render().rectangles).toHaveLength(8);
    f.render().input('Frame width').onChange(inputEvent('8.5')); view.form.onSubmit(submitEvent()); expect(f.importSpriteSheet).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/integer/); f.render().input('Frame width').onChange(inputEvent('8')); view.form.onSubmit(submitEvent()); expect(f.importSpriteSheet).toHaveBeenCalledExactlyOnceWith('sheet-one', expect.objectContaining({ frameWidth: 8, frameCount: undefined }));
  });
  it('contains uncertain confirmation, preserves settings and ignores completion after Cancel', async () => {
    const f = fixture(); f.importSpriteSheet.mockRejectedValueOnce(new Error('Reply lost')); const view = f.render(); view.input('Frame duration').onChange(inputEvent('125')); view.form.onSubmit(submitEvent()); await flush(); expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().input('Frame duration').value).toBe('125');
    const next = f.render(); next.form.onSubmit(submitEvent()); next.close.onClick(); const writes = hooks.writes; f.resolve({ imported: true, warnings: [] }); await flush(); expect(f.onClose).toHaveBeenCalledOnce(); expect(f.notify).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it('keeps a cancelled import quiet and allows an explicit new submission', async () => {
    const f = fixture(); f.render().form.onSubmit(submitEvent()); f.resolve({ imported: false, cancelled: true, warnings: [] }); await flush(); expect(f.render().error).toBeUndefined(); expect(f.onClose).not.toHaveBeenCalled(); f.render().form.onSubmit(submitEvent()); expect(f.importSpriteSheet).toHaveBeenCalledTimes(2);
  });
  it('notifies and closes once using the submitted layout after confirmed import', async () => {
    const f = fixture(); const view = f.render(); view.input('Frame count').onChange(inputEvent('3')); view.form.onSubmit(submitEvent()); f.resolve({ imported: true, warnings: ['Quantized source'] }); await flush(); expect(f.notify).toHaveBeenCalledExactlyOnceWith('Imported 3 sprite-sheet cells. Quantized source', 'warning'); expect(f.onClose).toHaveBeenCalledOnce(); view.form.onSubmit(submitEvent()); view.close.onClick(); expect(f.importSpriteSheet).toHaveBeenCalledOnce(); expect(f.onClose).toHaveBeenCalledOnce();
  });

});

describe('sprite-sheet guarded import keyboard availability', () => {
  it('keeps a valid import as a guarded keyboard stop', () => {
    const f = fixture(), view = f.render(); expect(view.submit.disabled).not.toBe(true); expect(view.submit['aria-disabled']).toBe(false);
  });
  it('keeps pending import reachable while refusing repeat submission', () => {
    const f = fixture(), view = f.render(); view.form.onSubmit(submitEvent()); const pending = f.render();
    expect(pending.submit.disabled).not.toBe(true); expect(pending.submit['aria-disabled']).toBe(true);
    pending.form.onSubmit(submitEvent()); expect(f.importSpriteSheet).toHaveBeenCalledOnce();
  });
  it.each([['Frame width', ''], ['Frame duration', '2.5']])('keeps invalid %s reachable without importing', (field, value) => {
    const f = fixture(), view = f.render(); view.input(field).onChange(inputEvent(value)); const invalid = f.render();
    expect(invalid.submit.disabled).not.toBe(true); expect(invalid.submit['aria-disabled']).toBe(true);
    invalid.form.onSubmit(submitEvent()); expect(f.importSpriteSheet).not.toHaveBeenCalled();
  });
});
