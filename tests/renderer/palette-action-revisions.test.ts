import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction as reduceTransaction, HUMAN_ACTOR, createPixelDocument, nowIso, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';
import { useEditorStore } from '../../src/renderer/store';
import { applyPaletteSelectionEdit } from '../../src/renderer/palette-selection-action';
import { paletteColorWithRgb } from '../../src/common/palette-color';
import { afterEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function callback(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture(committed = true) {
  const document = createPixelDocument('sprite', 'Palette source'); document.revision = 4;
  let published = document;
  const applyTransaction = vi.fn(async () => { if (committed) { published = structuredClone(document); published.revision += 1; } return committed; }); const setColor = vi.fn();
  const context: Record<string, unknown> = { document, applyTransaction, index: 2, storedIndex: 2, structuredClone, paletteColorWithRgb, setColor, useEditorStore: (selector: (state: unknown) => unknown) => selector({ apply: applyTransaction }) };
  Object.assign(context.useEditorStore as object, { getState: () => ({ snapshot: snapshot(published), pixelIndex: context.index, primaryColor: '#654321', selectedTool: 'pencil', apply: context.applyTransaction, notify: vi.fn() }), subscribe: () => () => undefined });
  context.paletteMountedRef = { current: true }; context.paletteSelectionScopeRef = { current: new AbortController() }; context.applyPaletteSelectionEdit = applyPaletteSelectionEdit;
  context.applyPaletteSelection = callback('applyPaletteSelection', context);
  context.apply = callback('apply', context);
  return { context, document, applyTransaction, setColor, update: callback('updateSelectedColor', context) };
}
afterEach(() => { Reflect.deleteProperty(globalThis, 'window'); });
function snapshot(document: PixelDocument): WorkspaceSnapshot {
  return { workspaceRevision: 1, activeDocument: document, activeDocumentId: document.id, documents: [], jobs: [], mcp: { running: true, sessions: [] }, canUndo: false, canRedo: false, agentHistories: [], checkpoints: [] };
}
describe('palette action source revisions', () => {
  it('does not create history for an unchanged RGB value with differently cased alpha', async () => {
    const f = fixture(); f.document.palette[2].color = '#ABCDFF8F'; await f.update('#abcdff'); expect(f.applyTransaction).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('retains alpha in palette RGB edits and the confirmed foreground color', async () => {
    const f = fixture(); f.document.palette[2].color = '#11223380'; await f.update('#abcdef');
    expect(f.applyTransaction.mock.calls[0]).toEqual(['Update palette color', [{ kind: 'pixel.palette.replace', palette: f.document.palette.map((entry, index) => index === 2 ? { ...entry, color: '#abcdef80' } : entry) }], f.document.id, 4]);
    expect(f.setColor).toHaveBeenCalledWith('#abcdef80');
  });

  it.each([300, Number.NaN])('edits the resolved paint color without replacing a retained atlas choice (%s)', async (storedIndex) => {
    const f = fixture(); f.context.index = 1; f.context.storedIndex = storedIndex;
    const host = f.context.useEditorStore as { getState(): Record<string, unknown> }; const getState = host.getState; host.getState = () => ({ ...getState(), pixelIndex: storedIndex });
    await f.update('#abcdef'); expect(f.applyTransaction).toHaveBeenCalledOnce(); expect(f.setColor).toHaveBeenCalledWith('#abcdef'); expect(f.context.storedIndex).toBe(storedIndex);
    expect(f.applyTransaction.mock.calls[0]).toEqual(['Update palette color', [{ kind: 'pixel.palette.replace', palette: f.document.palette.map((entry, index) => index === 1 ? { ...entry, color: '#abcdef' } : entry) }], f.document.id, 4]);
  });
  it('does not replace a newer palette choice with a delayed color reply', async () => {
    const f = fixture(); let resolve!: (value: boolean) => void; f.applyTransaction.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; }));
    const pending = f.update('#abcdef'); f.context.index = 3; resolve(true); await pending; expect(f.setColor).not.toHaveBeenCalled();
  });
  it('does not replace a newer selected index with a delayed reorder reply', async () => {
    const f = fixture(); let resolve!: (value: boolean) => void; f.applyTransaction.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; })); f.context.setIndex = vi.fn();
    const pending = callback('movePaletteEntry', f.context)(1); f.context.index = 5; resolve(true); await pending; expect(f.context.setIndex).not.toHaveBeenCalled();
  });
  it('binds the planned palette replacement to its source document and revision', async () => {
    const f = fixture(); await f.update('#abcdef'); expect(f.applyTransaction).toHaveBeenCalledWith('Update palette color', expect.arrayContaining([expect.objectContaining({ kind: 'pixel.palette.replace' })]), f.document.id, 4);
  });
  it('keeps the brush color after a refused palette edit', async () => {
    const f = fixture(false); await f.update('#abcdef'); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('preserves a newer canonical palette instead of overwriting its other color', async () => {
    const f = fixture(); const palette = structuredClone(f.document.palette); palette[3].color = '#112233';
    const transaction: CanvasTransaction = { id: 'newer', clientOperationId: 'newer', actor: HUMAN_ACTOR, documentId: f.document.id, expectedDocumentRevision: 4, label: 'Newer palette', createdAt: nowIso(), operations: [{ kind: 'pixel.palette.replace', palette }] };
    let live = reduceTransaction(f.document, transaction).document as PixelDocument; const before = structuredClone(live);
    const applyTransaction = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (request) => { try { live = reduceTransaction(live, request).document as PixelDocument; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Document changed' }; } });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } }); useEditorStore.setState({ snapshot: snapshot(live), primaryColor: '#654321', pixelIndex: 2 });
    f.context.useEditorStore = useEditorStore; f.context.applyTransaction = useEditorStore.getState().apply; f.context.setColor = useEditorStore.getState().setColor; await f.update('#abcdef');
    expect(applyTransaction).toHaveBeenCalledOnce(); expect(live).toEqual(before); expect(useEditorStore.getState().primaryColor).toBe('#654321');
  });
  it('does not dispatch an old palette callback into another active document', async () => {
    const f = fixture(); const other = createPixelDocument('sprite', 'Other'); const applyTransaction = vi.fn();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } }); useEditorStore.setState({ snapshot: snapshot(other) });
    f.context.useEditorStore = useEditorStore; f.context.applyTransaction = useEditorStore.getState().apply; await f.update('#abcdef'); expect(applyTransaction).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('retains ordinary confirmed color behavior and transparent index zero', async () => {
    const f = fixture(); await f.update('#abcdef'); expect(f.setColor).toHaveBeenCalledWith('#abcdef');
    f.context.index = 0; f.context.storedIndex = 0; await f.update('#123456'); expect(f.applyTransaction.mock.calls[1]).toEqual(['Update palette color', [expect.objectContaining({ palette: expect.arrayContaining([expect.objectContaining({ id: 'transparent', color: '#12345600' })]) })], f.document.id, 4]);
  });
  it('uses the same source guard for reorder actions', async () => {
    const f = fixture(); f.context.setIndex = vi.fn(); await callback('movePaletteEntry', f.context)(1);
    expect(f.applyTransaction).toHaveBeenCalledWith('Reorder palette color', expect.arrayContaining([expect.objectContaining({ kind: 'pixel.palette.reorder' })]), f.document.id, 4);
  });
});
