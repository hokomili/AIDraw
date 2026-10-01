import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { BUILT_IN_RASTER_BRUSH_PRESETS, createIllustrationDocument, resolveRasterBrushPreset } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let element = ''; let open = '';
const collect = (node: ts.Node) => {
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'BrushPresetDialog') element = node.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'openBrushEditor') open = node.initializer!.getText(parsed);
  ts.forEachChild(node, collect);
}; collect(parsed);
const compile = (value: string) => ts.transpileModule(`(${value})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
function fixture() {
  const document = createIllustrationDocument(); const preset = { ...structuredClone(BUILT_IN_RASTER_BRUSH_PRESETS.watercolor), id: 'wash', name: 'Wash' }; document.brushPresets = [preset];
  const original = { preset, existing: true, openingId: 'first', sourceDocumentId: document.id, sourceRevision: document.revision, sourcePresets: structuredClone(document.brushPresets) };
  const brushEditorRef = { current: original as typeof original | undefined }; let active = document;
  const state = { selectedTool: 'brush', brushPreset: preset.id, brushSize: 48, opacity: .55 };
  const listeners = new Set<() => void>(), emit = () => { for (const listener of listeners) listener(); };
  const apply = vi.fn<(...args: any[]) => Promise<boolean>>(async () => false); const setBrushPreset = vi.fn(); const setSize = vi.fn(); const setOpacity = vi.fn(); const chooseBrush = vi.fn();
  const queueImportedBrushChoice = vi.fn(), cancelImportedBrushChoice = vi.fn();
  const context = { React: { createElement }, BrushPresetDialog: 'brush-dialog', document, customBrushes: document.brushPresets, brushEditor: original, brushEditorRef, apply, setBrushPreset, setSize, setOpacity, chooseBrush, queueImportedBrushChoice, cancelImportedBrushChoice,
    setBrushEditor: (update: any) => { brushEditorRef.current = typeof update === 'function' ? update(brushEditorRef.current) : update; },
    useEditorStore: { getState: () => ({ ...state, snapshot: { activeDocument: active } }), subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); } }, createId: () => 'new-opening', resolveRasterBrushPreset, brushPreset: preset.id, activeCustomBrush: preset, structuredClone,
  };
  const render = () => (runInNewContext(compile(element), context) as ReactElement<any>).props;
  return { document, preset, original, context, brushEditorRef, apply, setBrushPreset, setSize, setOpacity, chooseBrush, queueImportedBrushChoice, state, listeners, render, change: (patch: Partial<typeof state>) => { Object.assign(state, patch); emit(); }, setActive: (value: typeof document) => { active = value; emit(); }, open: () => runInNewContext(compile(open), context)() };
}

describe('brush preset source admission', () => {
  it('refuses a changed source before dispatch while retaining the opening draft', async () => {
    const f = fixture(); const newer = { ...f.document, revision: f.document.revision + 1, brushPresets: [...f.document.brushPresets, { ...f.preset, id: 'other', name: 'Other' }] }; f.context.document = newer; f.context.customBrushes = newer.brushPresets; f.setActive(newer); const edited = { ...f.preset, name: 'Edited' };
    expect(await f.render().onSave(edited)).toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.brushEditorRef.current).toBe(f.original);
  });
  it('deletes against the opening library and revision', async () => {
    const f = fixture(); await f.render().onDelete(); expect(f.apply).toHaveBeenCalledExactlyOnceWith('Delete custom brush', [{ kind: 'illustration.brush-presets.replace', presets: [] }], f.document.id, f.document.revision);
  });
  it('refuses old Save/Delete callbacks after switching documents', async () => {
    const f = fixture(); const old = f.render(); f.setActive({ ...f.document, id: 'other-document' }); await old.onSave(f.preset); await old.onDelete(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('does not close or retarget a later opening when a saved request finishes', async () => {
    const f = fixture(); let done!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise((resolve) => { done = resolve; })); const old = f.render(); const waiting = old.onSave(f.preset); const next = { ...f.original, openingId: 'second' }; f.brushEditorRef.current = next; done(true); await waiting; expect(f.brushEditorRef.current).toBe(next); expect(f.setBrushPreset).not.toHaveBeenCalled(); expect(f.setSize).not.toHaveBeenCalled(); old.onClose(); expect(f.brushEditorRef.current).toBe(next);
  });
  it('captures source identity and library content when opening', () => {
    const f = fixture(); f.open(); expect(f.brushEditorRef.current).toMatchObject({ sourceDocumentId: f.document.id, sourceRevision: f.document.revision, sourcePresets: f.document.brushPresets, openingId: 'new-opening' });
    const retained = structuredClone(f.brushEditorRef.current!.sourcePresets); f.document.brushPresets[0].name = 'Later mutation'; expect(f.brushEditorRef.current!.sourcePresets).toEqual(retained);
  });
  it('queues an owned confirmed recipe for canonical table adoption', async () => {
    const f = fixture(); const edited = { ...f.preset, name: '  Edited  ', size: 43, opacity: 0.75 };
    expect(await f.render().onSave(edited)).toBe(false); expect(f.brushEditorRef.current).toBe(f.original); expect(f.setBrushPreset).not.toHaveBeenCalled();
    f.apply.mockResolvedValue(true); expect(await f.render().onSave(edited)).toBe(true); expect(f.brushEditorRef.current).toBeUndefined(); expect(f.queueImportedBrushChoice).toHaveBeenCalledExactlyOnceWith(f.document.id, f.document.revision, { ...edited, name: 'Edited' }); expect(f.setBrushPreset).not.toHaveBeenCalled(); expect(f.setSize).not.toHaveBeenCalled(); expect(f.setOpacity).not.toHaveBeenCalled();
    expect(f.apply.mock.calls[1][1][0].presets[0].name).toBe('Edited');
  });
  it('does not select a fallback when deletion finishes in another document', async () => {
    const f = fixture(); let done!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise((resolve) => { done = resolve; })); const waiting = f.render().onDelete(); f.setActive({ ...f.document, id: 'other-document' }); done(true); expect(await waiting).toBe(true); expect(f.chooseBrush).not.toHaveBeenCalled();
  });
});

describe('brush preset deletion completion ownership', () => {
  const begin = (f: ReturnType<typeof fixture>) => { let finish!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise(resolve => { finish = resolve; })); const waiting = f.render().onDelete(); return { waiting, finish: (value = true) => finish(value) }; };
  const unchanged = (f: ReturnType<typeof fixture>) => { expect(f.chooseBrush).not.toHaveBeenCalled(); expect(f.setBrushPreset).not.toHaveBeenCalled(); expect(f.setSize).not.toHaveBeenCalled(); expect(f.setOpacity).not.toHaveBeenCalled(); };
  it.each([{ selectedTool: 'eraser' }, { brushPreset: 'pencil' }, { brushSize: 19 }, { opacity: .3 }])('preserves newer settings %j after confirmed deletion', async patch => {
    const f = fixture(), request = begin(f); f.change(patch); request.finish(); expect(await request.waiting).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['document', 'tool', 'preset'])('remembers departure and return of %s before deletion settles', async reason => {
    const f = fixture(), request = begin(f);
    if (reason === 'document') { f.setActive({ ...f.document, id: 'other' }); f.setActive(f.document); }
    else if (reason === 'tool') { f.change({ selectedTool: 'eraser' }); f.change({ selectedTool: 'brush' }); }
    else { f.change({ brushPreset: 'pencil' }); f.change({ brushPreset: f.preset.id }); }
    request.finish(); expect(await request.waiting).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['kind', 'revision'])('refuses live deletion source %s drift before dispatch', async reason => {
    const f = fixture(); f.setActive({ ...f.document, ...(reason === 'kind' ? { kind: 'pixel' as never } : { revision: 1 }) });
    expect(await f.render().onDelete()).toBe(false); expect(f.apply).not.toHaveBeenCalled(); unchanged(f);
  });
  it('preserves selection when the deleted ID is later canonically restored', async () => {
    const f = fixture(), request = begin(f); f.setActive({ ...f.document, revision: 2, brushPresets: structuredClone(f.document.brushPresets) }); request.finish(); expect(await request.waiting).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it('disposes deletion observation on uncertainty and propagates the reply failure', async () => {
    const f = fixture(); f.apply.mockRejectedValueOnce(new Error('Reply lost')); await expect(f.render().onDelete()).rejects.toThrow('Reply lost'); expect(f.listeners.size).toBe(0); unchanged(f); expect(f.brushEditorRef.current).toBe(f.original);
  });
});

describe('brush preset saved-choice completion ownership', () => {
  const unchanged = (f: ReturnType<typeof fixture>) => { expect(f.setBrushPreset).not.toHaveBeenCalled(); expect(f.setSize).not.toHaveBeenCalled(); expect(f.setOpacity).not.toHaveBeenCalled(); expect(f.queueImportedBrushChoice).not.toHaveBeenCalled(); };
  const begin = (f: ReturnType<typeof fixture>, draft = { ...f.preset, size: 73, opacity: .67 }) => { let finish!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise(resolve => { finish = resolve; })); const waiting = f.render().onSave(draft); return { waiting, finish: (value = true) => finish(value) }; };
  it.each([{ selectedTool: 'eraser' }, { brushPreset: 'pencil' }, { brushSize: 19 }, { opacity: .3 }])('preserves a newer brush choice %j after confirmation', async patch => {
    const f = fixture(), request = begin(f); f.change(patch); request.finish(); expect(await request.waiting).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['document', 'tool', 'preset'])('remembers departure and return of %s before confirmation', async reason => {
    const f = fixture(), request = begin(f);
    if (reason === 'document') { f.setActive({ ...f.document, id: 'other' }); f.setActive(f.document); }
    else if (reason === 'tool') { f.change({ selectedTool: 'eraser' }); f.change({ selectedTool: 'brush' }); }
    else { f.change({ brushPreset: 'pencil' }); f.change({ brushPreset: f.preset.id }); }
    request.finish(); expect(await request.waiting).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['kind', 'revision'])('refuses live source %s drift before dispatch', async reason => {
    const f = fixture(); f.setActive({ ...f.document, ...(reason === 'kind' ? { kind: 'pixel' as never } : { revision: 1 }) });
    expect(await f.render().onSave(f.preset)).toBe(false); expect(f.apply).not.toHaveBeenCalled(); unchanged(f);
  });
  it.each(['closed', 'unmounted'])('contains an owned save after its editor is %s', async reason => {
    const f = fixture(), request = begin(f); f.brushEditorRef.current = reason === 'closed' ? { ...f.original, openingId: 'later' } : undefined;
    request.finish(); expect(await request.waiting).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['removed', 'edited'])('does not select a saved recipe %s by a later canonical edit', async reason => {
    const f = fixture(), request = begin(f); f.setActive({ ...f.document, revision: 2, brushPresets: reason === 'removed' ? [] : [{ ...f.preset, size: 99 }] });
    request.finish(); expect(await request.waiting).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it('captures an immutable complete submitted recipe', async () => {
    const f = fixture(), draft = structuredClone(f.preset), expected = structuredClone(draft), request = begin(f, draft); draft.dynamics.scatter = 1.5;
    expect(f.apply.mock.calls[0][1][0].presets).toEqual([expected]); request.finish(false); expect(await request.waiting).toBe(false); expect(f.listeners.size).toBe(0);
  });
  it('disposes completion observation on uncertainty and propagates the reply failure', async () => {
    const f = fixture(); f.apply.mockRejectedValueOnce(new Error('Reply lost')); await expect(f.render().onSave(f.preset)).rejects.toThrow('Reply lost');
    expect(f.listeners.size).toBe(0); unchanged(f); expect(f.brushEditorRef.current).toBe(f.original);
  });
});
