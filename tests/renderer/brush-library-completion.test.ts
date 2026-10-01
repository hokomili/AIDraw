import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { BUILT_IN_RASTER_BRUSH_PRESETS, applyTransaction, createIllustrationDocument, createId, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type IllustrationDocument } from '@aidraw/core';
import { prepareBrushLibraryImport, serializeBrushLibrary, parseBrushLibraryJson } from '../../src/common/brush-library-interchange';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: 'onApply' | 'onClose', context: Record<string, any>) {
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'BrushLibraryDialog') {
      const attribute = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === name) as ts.JsxAttribute | undefined;
      if (attribute?.initializer && ts.isJsxExpression(attribute.initializer)) expression = attribute.initializer.expression!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(parsed); expect(expression).not.toBe('');
  return runInNewContext(`(${ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.replace(/;\s*$/, '')})`, context);
}
function fixture() {
  const document = createIllustrationDocument('Brush completion'); document.brushPresets = [{ ...structuredClone(BUILT_IN_RASTER_BRUSH_PRESETS.watercolor), id: 'old', name: 'Old' }];
  const source = createIllustrationDocument('Incoming'); source.brushPresets = [{ ...structuredClone(BUILT_IN_RASTER_BRUSH_PRESETS.marker), id: 'new', name: 'New', size: 71, opacity: .61 }];
  const plan = prepareBrushLibraryImport(document, parseBrushLibraryJson(serializeBrushLibrary(source)), 'append', { makeId: () => 'imported' });
  const state: Record<string, any> = { snapshot: { activeDocument: document }, selectedTool: 'brush', brushPreset: 'old', brushSize: 48, opacity: .55 };
  const opening = { openingId: 'visit', documentId: document.id, pending: false }, openingRef = { current: opening as typeof opening | undefined };
  const listeners = new Set<() => void>(), emit = () => { for (const listener of listeners) listener(); };
  const replies: { resolve(value: boolean): void; reject(error: Error): void }[] = [];
  const apply = vi.fn<(label: string, operations: CanvasOperation[], id?: string, revision?: number) => Promise<boolean>>(() => new Promise<boolean>((resolve, reject) => { replies.push({ resolve, reject }); }));
  const setBrushPreset = vi.fn((value: string) => { state.brushPreset = value; emit(); }), setSize = vi.fn((value: number) => { state.brushSize = value; emit(); }), setOpacity = vi.fn((value: number) => { state.opacity = value; emit(); });
  const queueImportedBrushChoice = vi.fn((id: string, revision: number, imported: typeof source.brushPresets[number]) => {
    expect(id).toBe(document.id); expect(revision).toBe(0);
    if (!state.snapshot.activeDocument.brushPresets.some((preset: typeof imported) => JSON.stringify(preset) === JSON.stringify(imported))) throw new Error('Parent source fixture must publish before simulating adopted choice');
    setBrushPreset(imported.id); setSize(imported.size); setOpacity(imported.opacity);
  });
  const setBrushLibraryOpen = vi.fn((value: any) => { openingRef.current = typeof value === 'function' ? value(openingRef.current) : value; });
  const context = { document, brushLibraryOpen: opening, brushLibraryOpenRef: openingRef, useEditorStore: { getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } }, apply, setBrushPreset, setSize, setOpacity, queueImportedBrushChoice, setBrushLibraryOpen, JSON, Error };
  const run = () => callback('onApply', context)(plan) as Promise<boolean>;
  const change = (patch: Record<string, unknown>) => { Object.assign(state, patch); emit(); };
  const setActive = (active: IllustrationDocument) => { state.snapshot = { activeDocument: active }; emit(); };
  let inverse: CanvasTransaction | undefined;
  const commit = () => {
    const [label, operations, id, revision] = apply.mock.calls.at(-1)!;
    const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: id ?? document.id, expectedDocumentRevision: revision, label, actor: HUMAN_ACTOR, createdAt: nowIso(), operations });
    inverse = result.inverse; const next = result.document as IllustrationDocument; setActive(next); return next;
  };
  return { document, plan, state, opening, openingRef, listeners, apply, run, change, setActive, commit, undo: () => applyTransaction(state.snapshot.activeDocument, inverse!).document as IllustrationDocument, close: () => callback('onClose', context)(), replies, setBrushPreset, setSize, setOpacity, setBrushLibraryOpen };
}
function unchanged(f: ReturnType<typeof fixture>) { expect(f.setBrushPreset).not.toHaveBeenCalled(); expect(f.setSize).not.toHaveBeenCalled(); expect(f.setOpacity).not.toHaveBeenCalled(); }

describe('brush library parent dispatch and completion ownership', () => {
  it('dispatches the reviewed source document and revision explicitly', async () => {
    const f = fixture(), attempt = f.run(); const [label, operations, id, revision] = f.apply.mock.calls[0];
    expect(label).toBe('Add custom brush copies'); expect(operations).toBe(f.plan.operations); expect(id).toBe(f.document.id); expect(revision).toBe(0);
    f.replies[0].resolve(false); expect(await attempt).toBe(false);
  });
  it.each(['document', 'kind', 'revision'])('refuses a retained submission after live %s drift before repaint', async reason => {
    const f = fixture();
    if (reason === 'document') f.setActive({ ...f.document, id: 'other' });
    else if (reason === 'kind') f.state.snapshot.activeDocument = { ...f.document, kind: 'pixel' };
    else f.setActive({ ...f.document, revision: 1 });
    const attempt = f.run(); if (f.replies.length) f.replies[0].resolve(false);
    expect(await attempt).toBe(false); expect(f.apply).not.toHaveBeenCalled(); unchanged(f);
  });
  it('refuses a retired opening before dispatch', async () => {
    const f = fixture(); f.openingRef.current = { ...f.opening, openingId: 'successor' };
    const attempt = f.run(); if (f.replies.length) f.replies[0].resolve(false);
    expect(await attempt).toBe(false); expect(f.apply).not.toHaveBeenCalled();
  });
  it('serializes retained parent callbacks before the dialog repaints', async () => {
    const f = fixture(), first = f.run(), second = f.run(); expect(f.apply).toHaveBeenCalledOnce();
    f.replies.forEach(reply => reply.resolve(false)); expect(await first).toBe(false); expect(await second).toBe(false); expect(f.listeners.size).toBe(0);
  });
  it.each([{ brushPreset: 'pencil' }, { brushSize: 19 }, { opacity: .3 }, { selectedTool: 'eraser' }])('preserves a newer brush choice %j after a canonical import', async patch => {
    const f = fixture(), attempt = f.run(); f.change(patch); f.commit(); f.replies[0].resolve(true);
    expect(await attempt).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['document', 'tool', 'preset'])('remembers departure and return of %s before completion', async reason => {
    const f = fixture(), attempt = f.run();
    if (reason === 'document') { f.setActive({ ...f.document, id: 'other' }); f.setActive(f.document); }
    else if (reason === 'tool') { f.change({ selectedTool: 'eraser' }); f.change({ selectedTool: 'brush' }); }
    else { f.change({ brushPreset: 'pencil' }); f.change({ brushPreset: 'old' }); }
    f.commit(); f.replies[0].resolve(true); expect(await attempt).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it.each(['closed', 'unmounted'])('contains confirmed completion after the opening is %s', async reason => {
    const f = fixture(), attempt = f.run(); f.openingRef.current = reason === 'closed' ? { ...f.opening, openingId: 'successor' } : undefined;
    f.commit(); f.replies[0].resolve(true); expect(await attempt).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it('does not select a recipe removed by a later canonical edit', async () => {
    const f = fixture(), attempt = f.run(), imported = f.commit(); f.setActive({ ...imported, revision: imported.revision + 1, brushPresets: [] });
    f.replies[0].resolve(true); expect(await attempt).toBe(true); unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it('selects an owned confirmed import and retains exact library Undo', async () => {
    const f = fixture(), attempt = f.run(), imported = f.commit(); f.replies[0].resolve(true); expect(await attempt).toBe(true);
    expect(f.setBrushPreset).toHaveBeenCalledExactlyOnceWith('imported'); expect(f.setSize).toHaveBeenCalledExactlyOnceWith(71); expect(f.setOpacity).toHaveBeenCalledExactlyOnceWith(.61); expect(f.listeners.size).toBe(0);
    expect(imported.brushPresets).toEqual([...f.document.brushPresets, { ...BUILT_IN_RASTER_BRUSH_PRESETS.marker, id: 'imported', name: 'New', size: 71, opacity: .61 }]);
    const restored = f.undo(); expect(restored.brushPresets).toEqual(f.document.brushPresets); expect(restored.layers).toEqual(f.document.layers); expect(restored.revision).toBe(2);
  });
  it('retains choice after refusal and admits one deliberate retry', async () => {
    const f = fixture(), attempt = f.run(); f.replies[0].resolve(false); expect(await attempt).toBe(false); unchanged(f); expect(f.listeners.size).toBe(0);
    const retry = f.run(); expect(f.apply).toHaveBeenCalledTimes(2); f.replies[1].resolve(false); expect(await retry).toBe(false);
  });
  it('disposes observation after uncertainty and propagates it to the owned dialog', async () => {
    const f = fixture(), attempt = f.run(); const asserted = expect(attempt).rejects.toThrow('Reply lost'); f.replies[0].reject(new Error('Reply lost')); await asserted;
    unchanged(f); expect(f.listeners.size).toBe(0);
  });
  it('does not let a retired close callback clear its successor opening', () => {
    const f = fixture(), next = { ...f.opening, openingId: 'successor' }; f.openingRef.current = next; f.close(); expect(f.openingRef.current).toBe(next);
  });
});
