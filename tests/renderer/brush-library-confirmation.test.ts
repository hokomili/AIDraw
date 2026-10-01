import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILT_IN_RASTER_BRUSH_PRESETS, createIllustrationDocument } from '@aidraw/core';
import { BrushLibraryDialog } from '../../src/renderer/components/BrushLibraryDialog';
import { serializeBrushLibrary } from '../../src/common/brush-library-interchange';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture() {
  let document = createIllustrationDocument(); const source = createIllustrationDocument(); source.brushPresets = [{ ...structuredClone(BUILT_IN_RASTER_BRUSH_PRESETS.watercolor), id: 'wash', name: 'Wash' }]; const json = serializeBrushLibrary(source);
  let resolve!: (value: boolean) => void; const onApply = vi.fn<Parameters<typeof BrushLibraryDialog>[0]['onApply']>(() => new Promise((done) => { resolve = done; })); const onClose = vi.fn();
  const render = () => { hooks.cursor = 0; const tree = BrushLibraryDialog({ document, onApply, onClose }); const elements = descendants(tree); return { close: tree.props.onClose, text: elements.find((element) => element.type === 'textarea')!.props, file: elements.find((element) => element.type === 'input' && element.props.type === 'file')!.props, preview: elements.find((element) => element.type === 'button' && element.props.children === 'Preview import')!.props, apply: elements.find((element) => element.type === 'button' && element.props.className === 'primary-modal-button')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children }; };
  const prepare = () => { render().text.onChange({ target: { value: json } }); render().preview.onClick(); };
  return { render, prepare, json, onApply, onClose, resolve: (value: boolean) => resolve(value), switchDocument: () => { document = { ...document, id: 'other' }; }, revise: () => { document = { ...document, revision: document.revision + 1 }; } };
}
describe('brush library dialog operation ownership', () => {
  it('submits the reviewed import once and retains refusal without closing', async () => {
    const f = fixture(); f.prepare(); const button = f.render().apply; button.onClick(); button.onClick(); expect(f.onApply).toHaveBeenCalledOnce(); expect(f.render().text.readOnly).toBe(true);
    f.resolve(false); await flush(); expect(f.onClose).not.toHaveBeenCalled(); expect(f.render().text.value).toBe(f.json); expect(f.render().error).toMatch(/not applied/);
    f.render().apply.onClick(); expect(f.onApply.mock.calls[1][0]).toBe(f.onApply.mock.calls[0][0]); f.resolve(true); await flush(); expect(f.onClose).toHaveBeenCalledOnce();
  });

  it('reads the latest draft before repaint and invalidates an old preview immediately', () => {
    const f = fixture(); const preview = f.render().preview; f.render().text.onChange({ target: { value: f.json } }); preview.onClick(); expect(f.render().apply['aria-disabled']).toBe(false);
    const apply = f.render().apply; f.render().text.onChange({ target: { value: '' } }); apply.onClick(); expect(f.onApply).not.toHaveBeenCalled();
  });

  it('retires a waiting file read on close and excludes competing edits while loading', async () => {
    const f = fixture(); let done!: (value: string) => void; const file = { name: 'brushes.json', size: 50, text: () => new Promise<string>((resolve) => { done = resolve; }) };
    const text = f.render().text; f.render().file.onChange({ target: { files: [file] }, currentTarget: { value: 'file' } }); expect(f.render().text.readOnly).toBe(true);
    text.onChange({ target: { value: 'newer' } }); expect(f.render().text.value).toBe(''); f.render().close(); const writes = hooks.writes; done(f.json); await flush(); expect(hooks.writes).toBe(writes); expect(f.onClose).toHaveBeenCalledOnce();
  });

  it('does not close or update after an applied request outlives the dialog', async () => {
    const f = fixture(); f.prepare(); const apply = f.render().apply; apply.onClick(); f.render().close(); const writes = hooks.writes; f.resolve(true); await flush(); apply.onClick();
    expect(f.onClose).toHaveBeenCalledOnce(); expect(f.onApply).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes);
  });

  it('requires a fresh preview after uncertain completion without replaying the import', async () => {
    const f = fixture(); f.onApply.mockRejectedValueOnce(new Error('Confirmation unavailable')); f.prepare(); const apply = f.render().apply; apply.onClick(); await flush();
    expect(f.render().error).toBe('Confirmation unavailable'); expect(f.render().text.value).toBe(f.json); expect(f.render().apply['aria-disabled']).toBe(true); expect(f.onClose).not.toHaveBeenCalled();
    apply.onClick(); expect(f.onApply).toHaveBeenCalledOnce(); f.render().preview.onClick(); expect(f.render().apply['aria-disabled']).toBe(false);
  });

  it('loads a file without applying and clears the earlier preview only on successful read', async () => {
    const f = fixture(); f.prepare(); const file = (text: () => Promise<string>) => ({ target: { files: [{ name: 'brushes.json', size: 50, text }] }, currentTarget: { value: 'file' } });
    f.render().file.onChange(file(() => Promise.reject(new Error('Read failed')))); await flush(); expect(f.render().error).toBe('Read failed'); expect(f.render().apply['aria-disabled']).toBe(false);
    f.render().file.onChange(file(() => Promise.resolve(f.json))); await flush(); expect(f.render().text.value).toBe(f.json); expect(f.render().apply['aria-disabled']).toBe(true); expect(f.render().error).toBeUndefined(); expect(f.onApply).not.toHaveBeenCalled(); expect(f.render().file.disabled).toBe(false);
  });

  it('expires previews across equal-revision document changes and isolates parent dialog identity', () => {
    const f = fixture(); f.prepare(); f.switchDocument(); expect(f.render().apply['aria-disabled']).toBe(true); f.render().apply.onClick(); expect(f.onApply).not.toHaveBeenCalled();
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression = '';
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'BrushLibraryDialog') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const key = (id: string) => (runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, BrushLibraryDialog, document: { id }, brushLibraryOpen: { openingId: 'visit' } }) as ReactElement).key;
    expect(key('first')).not.toBe(key('second'));
  });
});


describe('brush library parent opening identity', () => {
  it('gives repeated openings of the same document distinct native keys', () => {
    const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression = '';
    const visit = (node: ts.Node) => { if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'BrushLibraryDialog') expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
    const key = (openingId: string) => (runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, BrushLibraryDialog, document: { id: 'same' }, brushLibraryOpen: { openingId } }) as ReactElement).key;
    expect(key('first')).not.toBe(key('second'));
  });
});

describe('brush library keyboard action availability', () => {
  const reachable = (button: any, unavailable: boolean) => {
    expect(button.disabled).toBeUndefined();
    expect(button['aria-disabled']).toBe(unavailable);
  };
  it.each(['', ' \n\t '])('keeps blank Preview and Apply reachable and silent for %j', (value) => {
    const f = fixture(); f.render().text.onChange({ target: { value } });
    const view = f.render(); reachable(view.preview, true); reachable(view.apply, true);
    view.preview.onClick(); view.apply.onClick(); expect(f.onApply).not.toHaveBeenCalled(); expect(f.render().error).toBeUndefined();
  });
  it('silently guards a retained Preview after the latest draft becomes blank before repaint', () => {
    const f = fixture(); f.prepare(); const preview = f.render().preview;
    f.render().text.onChange({ target: { value: ' \n ' } }); preview.onClick();
    expect(f.render().error).toBeUndefined(); expect(f.onApply).not.toHaveBeenCalled();
  });
  it('keeps ready Preview and Apply reachable without changing the reviewed plan', () => {
    const f = fixture(); f.prepare(); reachable(f.render().preview, false); reachable(f.render().apply, false);
    f.render().apply.onClick(); expect(f.onApply).toHaveBeenCalledOnce(); expect(f.onApply.mock.calls[0][0].operations).toHaveLength(1);
  });
  it('keeps both actions reachable during a file read while excluding competing review and application', async () => {
    const f = fixture(); f.prepare(); const old = f.render(); let done!: (value: string) => void;
    old.file.onChange({ target: { files: [{ name: 'brushes.json', size: 20, text: () => new Promise<string>(resolve => { done = resolve; }) }] }, currentTarget: { value: 'file' } });
    reachable(f.render().preview, true); reachable(f.render().apply, true); expect(f.render().text.readOnly).toBe(true);
    old.preview.onClick(); old.apply.onClick(); old.text.onChange({ target: { value: 'competing' } });
    expect(f.onApply).not.toHaveBeenCalled(); expect(f.render().text.value).toBe(f.json);
    done(f.json); await flush(); reachable(f.render().preview, false); reachable(f.render().apply, true); expect(f.render().error).toBeUndefined();
  });
  it('keeps both pending actions reachable and serializes a retained apply callback', async () => {
    const f = fixture(); f.prepare(); const old = f.render(); old.apply.onClick();
    reachable(f.render().preview, true); reachable(f.render().apply, true); old.preview.onClick(); old.apply.onClick();
    expect(f.onApply).toHaveBeenCalledOnce(); f.resolve(false); await flush(); reachable(f.render().apply, false);
    f.render().apply.onClick(); expect(f.onApply.mock.calls[1][0]).toBe(f.onApply.mock.calls[0][0]);
  });
  it('keeps Preview reachable and Apply guarded after uncertain completion', async () => {
    const f = fixture(); f.onApply.mockRejectedValueOnce(new Error('Uncertain import')); f.prepare(); const apply = f.render().apply;
    apply.onClick(); await flush(); reachable(f.render().preview, false); reachable(f.render().apply, true);
    apply.onClick(); expect(f.onApply).toHaveBeenCalledOnce(); expect(f.render().error).toBe('Uncertain import');
  });
  it('keeps the previously reviewed import available after a failed file read', async () => {
    const f = fixture(); f.prepare(); f.render().file.onChange({ target: { files: [{ name: 'brushes.json', size: 20, text: () => Promise.reject(new Error('Read failed')) }] }, currentTarget: { value: 'file' } });
    await flush(); reachable(f.render().preview, false); reachable(f.render().apply, false); expect(f.render().error).toBe('Read failed');
    f.render().apply.onClick(); expect(f.onApply).toHaveBeenCalledOnce();
  });
  it('keeps the expired Apply reachable without dispatching after a document revision changes', () => {
    const f = fixture(); f.prepare(); f.revise(); reachable(f.render().preview, false); reachable(f.render().apply, true);
    f.render().apply.onClick(); expect(f.onApply).not.toHaveBeenCalled();
  });
});
