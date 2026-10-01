import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const dialog = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'BatchExportDialog')!;
function callback(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(dialog);
  if (!expression) throw new Error('Missing callback ' + name);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture() {
  let resolve!: (value: { cancelled?: boolean; items: unknown[] }) => void; let reject!: (error: Error) => void;
  const pending = new Promise<{ cancelled?: boolean; items: unknown[] }>((done, fail) => { resolve = done; reject = fail; }); const batchExportDocuments = vi.fn(() => pending);
  const context = { format: 'gif', scale: 4, animationTagName: ' Walk ', documentCount: 2, resultRef: { current: undefined }, window: { aidraw: { batchExportDocuments } }, setRunning: vi.fn(), setResult: vi.fn(), setError: vi.fn(), onClose: vi.fn(), exportSession: { current: { open: true, pending: false } } };
  return { context, batchExportDocuments, resolve, reject, run: callback('run', { ...context, formatRef: { get current() { return context.format; } }, scaleRef: { get current() { return context.scale; } }, animationTagNameRef: { get current() { return context.animationTagName; } }, documentCountRef: { get current() { return context.documentCount; } } }) };
}
describe('batch export submission ownership', () => {
  it('admits one export before the disabled button renders', async () => {
    const f = fixture(); const first = f.run(); const second = f.run(); f.resolve({ items: [] }); await Promise.all([first, second]); expect(f.batchExportDocuments).toHaveBeenCalledOnce();
  });
  it('does not replace a closed opening with a late export result', async () => {
    const f = fixture(); const pending = f.run(); f.context.exportSession.current.open = false; f.resolve({ items: [] }); await pending; expect(f.context.setResult).not.toHaveBeenCalled();
  });
  it('contains uncertain export failure while keeping settings', async () => {
    const f = fixture(); const pending = f.run(); f.reject(new Error('Reply lost')); await expect(pending).resolves.toBeUndefined(); expect(f.context.setError).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed')); expect(f.context.format).toBe('gif'); expect(f.context.exportSession.current.pending).toBe(false);
  });
  it('captures exactly one format/scale/tag request and only retries explicitly', async () => {
    const f = fixture(); const pending = f.run(); f.reject(new Error('Reply lost')); await pending;
    expect(f.batchExportDocuments).toHaveBeenCalledExactlyOnceWith('gif', { scale: 4, animationTagName: 'Walk' }); expect(f.context.setResult).not.toHaveBeenCalled();
    f.batchExportDocuments.mockResolvedValueOnce({ items: [] }); await f.run(); expect(f.batchExportDocuments).toHaveBeenCalledTimes(2); expect(f.context.setResult).toHaveBeenCalledOnce();
  });
  it('keeps folder cancellation quiet and permits another attempt', async () => {
    const f = fixture(); const pending = f.run(); f.resolve({ cancelled: true, items: [] }); await pending;
    expect(f.context.setResult).not.toHaveBeenCalled(); expect(f.context.setError).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.context.setRunning).toHaveBeenLastCalledWith(false);
  });
  it('retires close immediately and ignores a later failure', async () => {
    const f = fixture(); const pending = f.run(); const close = callback('close', f.context); close(); close(); f.reject(new Error('Lost after close')); await pending;
    expect(f.context.onClose).toHaveBeenCalledOnce(); expect(f.context.setRunning).not.toHaveBeenCalledWith(false); expect(f.context.setError).toHaveBeenCalledExactlyOnceWith(undefined);
  });
  it('preserves ordinary and held field events appropriately', () => {
    const f = fixture(); const hold = callback('holdPendingFields', f.context); const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    hold(event); expect(event.preventDefault).not.toHaveBeenCalled(); f.context.exportSession.current.pending = true; hold(event); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });
  it('refuses an empty workspace and omits animation tags from static exports', async () => {
    const f = fixture(); f.context.documentCount = 0; await f.run(); expect(f.batchExportDocuments).not.toHaveBeenCalled(); f.context.documentCount = 1; f.context.format = 'png'; const pending = f.run(); f.resolve({ items: [] }); await pending;
    expect(f.batchExportDocuments).toHaveBeenCalledWith('png', { scale: 4, animationTagName: undefined });
  });
  it('holds settings while leaving Close available and describing continued export', () => {
    const markup = dialog.getText(parsed); expect(markup).toContain('disabled={running} aria-busy={running}'); expect(markup).toContain('onChangeCapture={holdPendingFields}'); expect(markup).toContain('onClickCapture={holdPendingFields}');
    expect(markup).toMatch(/<\/fieldset>[\s\S]*<footer[\s\S]*onClick=\{close\}/); expect(markup).toContain('Closing this dialog does not stop the export.');
  });
});
