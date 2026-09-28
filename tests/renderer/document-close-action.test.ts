import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let expression = '';
const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'closeDocumentTab') expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
function fixture() {
  let resolve!: (result: { closed: boolean; reason?: string }) => void; let reject!: (error: Error) => void;
  const pending = new Promise<{ closed: boolean; reason?: string }>((done, fail) => { resolve = done; reject = fail; }); const closeDocument = vi.fn(() => pending); const notify = vi.fn();
  const context = { window: { aidraw: { closeDocument } }, fileActionPendingRef: { current: false }, focusAfterCloseRef: { current: undefined as string | undefined }, fileActionsMountedRef: { current: true }, setFileActionPending: vi.fn(), notify };
  const action = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
  return { context, closeDocument, notify, resolve, reject, action };
}
describe('document-tab close admission and feedback', () => {
  it('admits one pending close before repaint', async () => {
    const f = fixture(); const first = f.action('one', true); await f.action('two', false); expect(f.closeDocument).toHaveBeenCalledExactlyOnceWith('one'); f.resolve({ closed: true }); await first; expect(f.context.fileActionPendingRef.current).toBe(false);
  });
  it('does not start single-tab Close while a batch file command owns the guard', async () => {
    const f = fixture(); f.context.fileActionPendingRef.current = true; await f.action('one', true); expect(f.closeDocument).not.toHaveBeenCalled(); expect(f.context.focusAfterCloseRef.current).toBeUndefined();
  });
  it('does not report a reply after the tab controller unmounts', async () => {
    const f = fixture(); const pending = f.action('one', true); f.context.fileActionsMountedRef.current = false; f.reject(new Error('Reply lost')); await pending; expect(f.notify).not.toHaveBeenCalled(); expect(f.context.setFileActionPending).not.toHaveBeenCalledWith(false);
  });
  it('contains reply failure, retires focus recovery and allows explicit retry', async () => {
    const f = fixture(); const pending = f.action('one', true); f.reject(new Error('Reply lost')); await pending;
    expect(f.context.focusAfterCloseRef.current).toBeUndefined(); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning');
    f.closeDocument.mockResolvedValueOnce({ closed: true }); await f.action('one', true); expect(f.closeDocument).toHaveBeenCalledTimes(2);
  });
  it('explains changed-document refusal', async () => {
    const f = fixture(); const pending = f.action('one', true); f.resolve({ closed: false, reason: 'Drawing changed' }); await pending; expect(f.notify).toHaveBeenCalledWith('Drawing changed', 'warning'); expect(f.context.focusAfterCloseRef.current).toBeUndefined();
  });
  it.each([true, false])('preserves quiet confirmed success/cancellation (%s)', async (closed) => {
    const f = fixture(); const pending = f.action('one', true); f.resolve({ closed, reason: closed ? undefined : 'cancelled' }); await pending; expect(f.notify).not.toHaveBeenCalled();
  });
});
