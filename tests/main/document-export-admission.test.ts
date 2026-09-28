import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

function expression(path: string, match: (node: ts.Node, parsed: ts.SourceFile) => ts.Node | undefined) {
  const parsed = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true); let value = '';
  const visit = (node: ts.Node) => { const selected = match(node, parsed); if (selected) value = selected.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  return ts.transpileModule(`(${value})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
}
const handler = expression('../../src/main/main.ts', (node, parsed) => ts.isCallExpression(node) && node.expression.getText(parsed) === 'handle' && node.arguments[0]?.getText(parsed) === 'IPC.exportActiveDocument' ? node.arguments[1] : undefined);
function fixture() {
  let document = { id: 'drawing', revision: 4, name: 'Drawing' };
  const artifact = { extension: 'png', report: { warnings: [] } }; const exportDocument = vi.fn(async () => artifact); const showSaveDialog = vi.fn(async () => ({ canceled: true }));
  const run = runInNewContext(handler, { service: { getActiveDocumentId: () => document.id, getDocument: () => structuredClone(document) }, engineRuntime: { rasterUtilities: { exportDocument } }, dialog: { showSaveDialog }, mainWindow: {} });
  return { run: (source?: unknown) => run(undefined, 'png', { scale: 4 }, source), exportDocument, showSaveDialog, artifact, update: (next: typeof document) => { document = next; } };
}
describe('native document export source admission', () => {
  it.each([{ documentId: 'other', revision: 4 }, { documentId: 'drawing', revision: 3 }, { documentId: 'drawing', revision: '4' }, null])('refuses a mismatched or malformed source before rendering: %j', async (source) => {
    const f = fixture(); const result = await f.run(source); expect(f.exportDocument).not.toHaveBeenCalled(); expect(f.showSaveDialog).not.toHaveBeenCalled(); expect(result).toMatchObject({ exported: false, warnings: [expect.stringMatching(/changed/)] });
  });
  it('retains the admitted snapshot while the active document changes during rendering', async () => {
    const f = fixture(); let resolve!: (value: typeof f.artifact) => void; f.exportDocument.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); const pending = f.run({ documentId: 'drawing', revision: 4 }); f.update({ id: 'other', revision: 9, name: 'Other' }); resolve(f.artifact); await expect(pending).resolves.toMatchObject({ exported: false, cancelled: true });
    expect(f.exportDocument).toHaveBeenCalledExactlyOnceWith({ id: 'drawing', revision: 4, name: 'Drawing' }, 'png', { scale: 4 }); expect(f.showSaveDialog.mock.calls[0]).toEqual([{}, expect.objectContaining({ defaultPath: 'Drawing @4x.png' })]);
  });
  it('preserves existing callers that do not supply a reviewed source', async () => {
    const f = fixture(); await expect(f.run()).resolves.toMatchObject({ cancelled: true }); expect(f.exportDocument).toHaveBeenCalledOnce();
  });
  it('forwards the reviewed source unchanged through preload', async () => {
    const bridge = expression('../../src/preload/preload.ts', (node, parsed) => ts.isPropertyAssignment(node) && node.name.getText(parsed) === 'exportActiveDocument' ? node.initializer : undefined);
    const invoke = vi.fn(async () => ({ exported: false })); const exportActiveDocument = runInNewContext(bridge, { ipcRenderer: { invoke }, IPC: { exportActiveDocument: 'export' } }); const source = { documentId: 'drawing', revision: 4 }; await exportActiveDocument('png', { scale: 4 }, source); expect(invoke).toHaveBeenCalledExactlyOnceWith('export', 'png', { scale: 4 }, source);
  });
});
