import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction as reduceTransaction, HUMAN_ACTOR, createPixelDocument, nowIso, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';
import { useEditorStore } from '../../src/renderer/store';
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
  const applyTransaction = vi.fn(async () => committed); const setColor = vi.fn();
  const context: Record<string, unknown> = { document, applyTransaction, index: 2, structuredClone, setColor, useEditorStore: (selector: (state: unknown) => unknown) => selector({ apply: applyTransaction }) };
  context.apply = callback('apply', context);
  return { context, document, applyTransaction, setColor, update: callback('updateSelectedColor', context) };
}
afterEach(() => { Reflect.deleteProperty(globalThis, 'window'); });
function snapshot(document: PixelDocument): WorkspaceSnapshot {
  return { workspaceRevision: 1, activeDocument: document, activeDocumentId: document.id, documents: [], jobs: [], mcp: { running: true, sessions: [] }, canUndo: false, canRedo: false, agentHistories: [], checkpoints: [] };
}
describe('palette action source revisions', () => {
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
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } }); useEditorStore.setState({ snapshot: snapshot(live), primaryColor: '#654321' });
    f.context.applyTransaction = useEditorStore.getState().apply; f.context.setColor = useEditorStore.getState().setColor; await f.update('#abcdef');
    expect(applyTransaction).toHaveBeenCalledOnce(); expect(live).toEqual(before); expect(useEditorStore.getState().primaryColor).toBe('#654321');
  });
  it('does not dispatch an old palette callback into another active document', async () => {
    const f = fixture(); const other = createPixelDocument('sprite', 'Other'); const applyTransaction = vi.fn();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } }); useEditorStore.setState({ snapshot: snapshot(other) });
    f.context.applyTransaction = useEditorStore.getState().apply; await f.update('#abcdef'); expect(applyTransaction).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('retains ordinary confirmed color behavior and transparent index zero', async () => {
    const f = fixture(); await f.update('#abcdef'); expect(f.setColor).toHaveBeenCalledWith('#abcdef');
    f.context.index = 0; await f.update('#123456'); expect(f.applyTransaction.mock.calls[1]).toEqual(['Update palette color', [expect.objectContaining({ palette: expect.arrayContaining([expect.objectContaining({ id: 'transparent', color: '#12345600' })]) })], f.document.id, 4]);
  });
  it('uses the same source guard for cycle and reorder actions', async () => {
    const f = fixture(); f.context.cycleDraft = { id: 'cycle', name: ' Loop ', fromIndex: 1, toIndex: 2, direction: 'forward', stepMs: 100 }; f.context.setCycleDraft = vi.fn(); f.context.setIndex = vi.fn();
    await callback('saveCycle', f.context)(); await callback('movePaletteEntry', f.context)(1);
    expect(f.applyTransaction).toHaveBeenNthCalledWith(1, 'Add palette cycle', expect.arrayContaining([expect.objectContaining({ kind: 'pixel.palette-cycles.replace' })]), f.document.id, 4); expect(f.applyTransaction).toHaveBeenNthCalledWith(2, 'Reorder palette color', expect.arrayContaining([expect.objectContaining({ kind: 'pixel.palette.reorder' })]), f.document.id, 4);
  });
});
