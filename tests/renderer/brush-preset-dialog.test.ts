import { createElement, useState, useRef, useLayoutEffect, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_RASTER_BRUSH_PRESETS, CanvasOperationSchema } from '@aidraw/core';
import { usePointerState } from '../../src/renderer/canvas/use-pointer-state';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'BrushPresetDialog')!;
const panel = runInNewContext(ts.transpileModule(`(${component.getText(parsed)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, useState, useRef, useLayoutEffect, usePointerState, CanvasOperationSchema, EditorDialog: 'dialog', structuredClone });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const submitEvent = () => ({ preventDefault: vi.fn() });
const inputEvent = (value: string) => ({ target: { value }, currentTarget: { value } });
function fixture() {
  const initial = { ...structuredClone(BUILT_IN_RASTER_BRUSH_PRESETS.watercolor), id: 'wash', name: 'Wash' };
  let resolve!: (value: boolean) => void;
  const onSave = vi.fn<(preset: typeof initial) => Promise<boolean>>(() => new Promise<boolean>((done) => { resolve = done; }));
  const onDelete = vi.fn(() => new Promise<boolean>((done) => { resolve = done; })); const onClose = vi.fn();
  const props = { initial, canDelete: true, onSave, onDelete, onClose };
  const render = () => {
    hooks.cursor = 0; const elements = descendants(panel(props));
    const input = (label: string) => descendants(elements.find((element) => element.type === 'label' && descendants(element).some((child) => child.type === 'span' && child.props.children === label))).find((element) => element.type === 'input' || element.type === 'select')!.props;
    return { input, form: elements.find((entry) => entry.type === 'form')!.props, remove: elements.find((entry) => entry.type === 'button' && entry.props.className === 'danger-button')?.props, close: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Cancel')!.props, save: elements.find((entry) => entry.type === 'button' && entry.props.type === 'submit')!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  return { props, render, onSave, onDelete, onClose, resolve: (value: boolean) => resolve(value) };
}

describe('brush preset current drafts and confirmation ownership', () => {
  it('saves the current complete recipe before repaint', () => {
    const f = fixture(); const view = f.render(); view.input('Name').onChange(inputEvent('  New wash  ')); view.input('Default size').onChange(inputEvent('31.5')); view.input('Tip').onChange(inputEvent('flat')); view.input('Scatter').onChange(inputEvent('0.75')); view.form.onSubmit(submitEvent());
    expect(f.onSave).toHaveBeenCalledExactlyOnceWith({ ...f.props.initial, name: 'New wash', size: 31.5, dynamics: { ...f.props.initial.dynamics, tip: 'flat', scatter: 0.75 } });
  });
  it.each(['Save', 'Delete'])('serializes %s against both actions and input edits', async (action) => {
    const f = fixture(); const view = f.render(); if (action === 'Save') view.form.onSubmit(submitEvent()); else view.remove.onClick();
    view.form.onSubmit(submitEvent()); view.remove.onClick(); view.input('Name').onChange(inputEvent('Changed while pending')); view.input('Scatter').onChange(inputEvent('1.5'));
    expect(f.onSave.mock.calls.length + f.onDelete.mock.calls.length).toBe(1); const busy = f.render(); expect(busy.input('Name').readOnly).toBe(true); expect(busy.input('Tip').disabled).toBe(true); expect(busy.save['aria-disabled']).toBe(true); expect(busy.remove['aria-disabled']).toBe(true);
    f.resolve(false); await flush(); const refused = f.render(); expect(refused.error).toMatch(/not applied/); expect(refused.input('Name').value).toBe('Wash'); expect(Number(refused.input('Scatter').value)).toBe(f.props.initial.dynamics.scatter); refused.form.onSubmit(submitEvent()); expect(f.onSave.mock.calls.length + f.onDelete.mock.calls.length).toBe(2);
  });
  it('keeps incomplete numeric drafts and refuses invalid submission', () => {
    const f = fixture(); const view = f.render(); view.input('Opacity').onChange(inputEvent('')); view.form.onSubmit(submitEvent()); expect(f.onSave).not.toHaveBeenCalled(); const invalid = f.render(); expect(invalid.input('Opacity').value).toBe(''); expect(invalid.save['aria-disabled']).toBe(true); expect(invalid.error).toMatch(/Opacity/);
    invalid.input('Opacity').onChange(inputEvent('1.5')); invalid.form.onSubmit(submitEvent()); expect(f.onSave).not.toHaveBeenCalled();
  });
  it('rejects newly empty names instead of saving the old valid name', () => {
    const f = fixture(); const view = f.render(); view.input('Name').onChange(inputEvent('   ')); view.form.onSubmit(submitEvent()); expect(f.onSave).not.toHaveBeenCalled();
  });
  it('closes once and retires old actions and input callbacks', () => {
    const f = fixture(); const view = f.render(); view.close.onClick(); view.close.onClick(); const writes = hooks.writes; view.form.onSubmit(submitEvent()); view.remove.onClick(); view.input('Name').onChange(inputEvent('Late')); expect(f.onClose).toHaveBeenCalledOnce(); expect(f.onSave).not.toHaveBeenCalled(); expect(f.onDelete).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes);
  });
  it('retires pending results and callbacks on layout cleanup', async () => {
    const f = fixture(); const view = f.render(); view.form.onSubmit(submitEvent()); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); const writes = hooks.writes; view.form.onSubmit(submitEvent()); view.remove.onClick(); f.resolve(false); await flush(); expect(f.onSave).toHaveBeenCalledOnce(); expect(f.onDelete).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); expect(f.onClose).not.toHaveBeenCalled();
  });
  it.each(['Save', 'Delete'])('contains uncertain %s confirmation and retains the draft', async (action) => {
    const f = fixture(); f.render().input('Name').onChange(inputEvent('My wash')); const view = f.render();
    if (action === 'Save') { f.onSave.mockRejectedValueOnce(new Error('Reply lost')); view.form.onSubmit(submitEvent()); }
    else { f.onDelete.mockRejectedValueOnce(new Error('Reply lost')); view.remove.onClick(); }
    await flush(); expect(f.render().error).toMatch(/could not be confirmed/); expect(f.render().input('Name').value).toBe('My wash'); expect(f.onClose).not.toHaveBeenCalled();
    const next = f.render(); next.form.onSubmit(submitEvent()); next.close.onClick(); const writes = hooks.writes; f.resolve(false); await flush(); expect(hooks.writes).toBe(writes); expect(f.onClose).toHaveBeenCalledOnce();
  });
  it('permits deletion with an invalid local draft and closes after confirmation', async () => {
    const f = fixture(); const view = f.render(); view.input('Opacity').onChange(inputEvent('')); view.remove.onClick(); expect(f.onDelete).toHaveBeenCalledOnce(); f.resolve(true); await flush(); expect(f.onClose).toHaveBeenCalledOnce(); view.remove.onClick(); view.form.onSubmit(submitEvent()); expect(f.onDelete).toHaveBeenCalledOnce(); expect(f.onSave).not.toHaveBeenCalled();
  });
  it('accepts exact fractional and signed bounds and refuses nonfinite input', () => {
    const f = fixture(); const view = f.render(); view.input('Angle').onChange(inputEvent('-180')); view.input('Roundness').onChange(inputEvent('0.055')); view.input('Flow').onChange(inputEvent('1e999')); view.form.onSubmit(submitEvent()); expect(f.onSave).not.toHaveBeenCalled();
    view.input('Flow').onChange(inputEvent('0.013')); view.form.onSubmit(submitEvent()); expect(f.onSave.mock.calls[0][0]).toMatchObject({ flow: 0.013, dynamics: { angle: -180, roundness: 0.055 } });
  });

});

describe('brush preset guarded keyboard availability', () => {
  it('keeps both ready actions as guarded keyboard stops', () => {
    const f = fixture(), view = f.render();
    expect(view.save.disabled).not.toBe(true); expect(view.remove.disabled).not.toBe(true);
    expect(view.save['aria-disabled']).toBe(false); expect(view.remove['aria-disabled']).toBe(false);
  });
  it.each(['Save', 'Delete'])('keeps both actions keyboard reachable while %s is pending', action => {
    const f = fixture(), view = f.render(); if (action === 'Save') view.form.onSubmit(submitEvent()); else view.remove.onClick();
    const pending = f.render(); expect(pending.save.disabled).not.toBe(true); expect(pending.remove.disabled).not.toBe(true);
    expect(pending.save['aria-disabled']).toBe(true); expect(pending.remove['aria-disabled']).toBe(true);
    pending.form.onSubmit(submitEvent()); pending.remove.onClick(); expect(f.onSave.mock.calls.length + f.onDelete.mock.calls.length).toBe(1);
  });
  it.each(['Name', 'Opacity'])('keeps invalid %s Save reachable while preserving independent Delete admission', field => {
    const f = fixture(), view = f.render(); view.input(field).onChange(inputEvent(''));
    const invalid = f.render(); expect(invalid.save.disabled).not.toBe(true); expect(invalid.save['aria-disabled']).toBe(true);
    expect(invalid.remove.disabled).not.toBe(true); expect(invalid.remove['aria-disabled']).toBe(false);
    invalid.form.onSubmit(submitEvent()); expect(f.onSave).not.toHaveBeenCalled(); invalid.remove.onClick(); expect(f.onDelete).toHaveBeenCalledOnce();
  });
  it('omits Delete for a newly authored preset', () => {
    const f = fixture(); f.props.canDelete = false; expect(f.render().remove).toBeUndefined();
  });
});
