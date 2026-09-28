import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function callback(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  if (!expression) return undefined;
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture() {
  let resolve!: (value: any) => void; let reject!: (error: Error) => void; const pending = new Promise((done, fail) => { resolve = done; reject = fail; }); const request = vi.fn(() => pending);
  const context: Record<string, any> = { document: { id: 'doc' }, paletteImportMode: 'append-unique', window: { aidraw: { importPalette: request, exportPalette: request } }, notify: vi.fn(), paletteFilePendingRef: { current: false }, paletteMountedRef: { current: true }, setPaletteFilePending: vi.fn(), setPaletteImportMode: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: { id: 'doc' } } }) } };
  context.paletteFileIsCurrent = callback('paletteFileIsCurrent', context); context.runPaletteFileAction = callback('runPaletteFileAction', context);
  return { context, request, resolve, reject, import: callback('importPalette', context)!, export: callback('exportPalette', context)! };
}
const imported = { imported: true, exported: true, added: 1, skipped: 0, updated: 0, filePath: 'palette.json', warnings: [] };
describe('palette file-action ownership', () => {
  it('admits one import or export before pending controls render', async () => {
    const f = fixture(); const first = f.import(); const second = f.export('json'); f.resolve(imported); await Promise.all([first, second]); expect(f.request).toHaveBeenCalledOnce();
  });
  it('ignores a late success notice after leaving its panel', async () => {
    const f = fixture(); const pending = f.import(); f.context.paletteMountedRef.current = false; f.resolve(imported); await pending; expect(f.context.notify).not.toHaveBeenCalled();
  });
  it('contains uncertain import failure without automatic replay', async () => {
    const f = fixture(); const pending = f.import(); f.reject(new Error('Reply lost')); await expect(pending).resolves.toBeUndefined(); expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning'); expect(f.request).toHaveBeenCalledOnce();
  });
  it('holds the submitted import mode and permits an explicit retry after failure', async () => {
    const f = fixture(); const pending = f.import(); callback('choosePaletteImportMode', f.context)!('replace-slots'); expect(f.context.setPaletteImportMode).not.toHaveBeenCalled();
    expect(f.request).toHaveBeenCalledWith('doc', 'append-unique'); f.reject(new Error('Lost')); await pending; f.request.mockResolvedValueOnce(imported); await f.import(); expect(f.request).toHaveBeenCalledTimes(2); expect(f.context.paletteFilePendingRef.current).toBe(false);
  });
  it('contains export failure and does not notify after changing documents', async () => {
    const f = fixture(); const pending = f.export('gpl'); expect(f.request).toHaveBeenCalledWith('doc', 'gpl'); f.reject(new Error('Lost')); await pending; expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('destination file'), 'warning');
    const other = fixture(); const late = other.export('json'); other.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: { id: 'other' } } }); other.resolve(imported); await late; expect(other.context.notify).not.toHaveBeenCalled();
  });
  it('keeps cancellation quiet and known warnings intact', async () => {
    const f = fixture(); const pending = f.import(); f.resolve({ imported: false, cancelled: true }); await pending; expect(f.context.notify).not.toHaveBeenCalled();
    f.request.mockResolvedValueOnce({ ...imported, warnings: ['GPL omits transparency'] }); await f.export('gpl'); expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('GPL omits transparency'), 'warning');
  });
});
