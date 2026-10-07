import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(action: 'save' | 'close', context: Record<string, unknown>) {
  let expression = ''; let named = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'runBatchFileAction') named = node.initializer!.getText(parsed);
    if (ts.isJsxAttribute(node) && node.name.getText(parsed) === 'onClick' && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression?.getText(parsed).includes(`await window.aidraw.${action}AllDocuments()`)) expression = node.initializer.expression.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(parsed);
  const run = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${named || expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
  return () => run(action);
}
function fixture(action: 'save' | 'close') {
  let resolve!: (value: { items: unknown[]; cancelled?: boolean }) => void; let reject!: (error: Error) => void;
  const pending = new Promise<{ items: unknown[]; cancelled?: boolean }>((done, fail) => { resolve = done; reject = fail; }); const request = vi.fn(() => pending);
  const context = { window: { aidraw: { saveAllDocuments: request, closeAllDocuments: request } }, closeAllTabs: vi.fn(), setBatchReport: vi.fn(), notify: vi.fn(), fileActionPendingRef: { current: false }, fileActionsMountedRef: { current: true }, setFileActionPending: vi.fn() };
  return { context, resolve, reject, request, run: callback(action, context), other: callback(action === 'save' ? 'close' : 'save', context) };
}
describe('batch file command ownership', () => {
  it.each(['save', 'close'] as const)('contains uncertain %s completion and permits explicit retry', async (action) => {
    const f = fixture(action); const pending = f.run(); f.reject(new Error('Lost reply')); await expect(pending).resolves.toBeUndefined(); expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning'); expect(f.context.setBatchReport).not.toHaveBeenCalled();
    f.request.mockResolvedValueOnce({ items: [] }); await f.run(); expect(f.request).toHaveBeenCalledTimes(2);
  });
  it.each(['save', 'close'] as const)('excludes another file action while %s is pending', async (action) => {
    const f = fixture(action); const pending = f.run(); await f.run(); await f.other(); expect(f.request).toHaveBeenCalledOnce();
    f.resolve({ items: [] }); await pending; expect(f.context.fileActionPendingRef.current).toBe(false); expect(f.context.setBatchReport).toHaveBeenCalledWith({ title: action === 'save' ? 'Save All complete' : 'Close All complete', result: { items: [] } });
  });
  it('retains quiet cancellation and does not invent a result report', async () => {
    const f = fixture('close'); const pending = f.run(); f.resolve({ cancelled: true, items: [] }); await pending; expect(f.context.setBatchReport).not.toHaveBeenCalled(); expect(f.context.notify).not.toHaveBeenCalled();
  });
  it.each([true, false])('retires success/failure replies after unmount (%s)', async (success) => {
    const f = fixture('save'); const pending = f.run(); f.context.fileActionsMountedRef.current = false; if (success) f.resolve({ items: [] }); else f.reject(new Error('Lost')); await pending;
    expect(f.context.setBatchReport).not.toHaveBeenCalled(); expect(f.context.notify).not.toHaveBeenCalled(); expect(f.context.setFileActionPending).not.toHaveBeenCalledWith(false);
  });
  it('queues a batch report while a creation or export dialog is open', () => {
    expect(source).toContain('{batchReport && !creating && !batchExporting && <BatchResultDialog'); expect(source).toContain('onClick={(event) => { if (event?.defaultPrevented) return; void runBatchFileAction("save"); }}'); expect(source).toContain('onClick={(event) => { if (event?.defaultPrevented) return; void runBatchFileAction("close"); }}');
  });
});
