import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument } from '@aidraw/core';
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
  const document = createPixelDocument('sprite'); document.id = 'doc';
  const context: Record<string, any> = { document, paletteDocumentRef: { current: document }, paletteActionPendingRef: { current: false }, paletteImportModeRef: { current: 'append-unique' }, paletteImportMode: 'append-unique', window: { aidraw: { importPalette: request, exportPalette: request } }, notify: vi.fn(), paletteFilePendingRef: { current: false }, paletteMountedRef: { current: true }, setPaletteFilePending: vi.fn(), setPaletteImportMode: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) } };
  context.setPaletteImportMode.mockImplementation((mode: string) => { context.paletteImportModeRef.current = mode; });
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


describe('palette import incoming admission', () => {
  it('does not invoke native import while a palette action owns admission', async () => { const f = fixture(); f.context.paletteActionPendingRef.current = true; const pending = f.import(); f.resolve({ imported: false }); await pending; expect(f.request).not.toHaveBeenCalled(); expect(f.context.setPaletteFilePending).not.toHaveBeenCalled(); });
  it.each(['different props', 'newer live revision', 'inactive document', 'unmount'])('does not invoke native import with %s source', async condition => { const f = fixture(); if (condition === 'different props') f.context.paletteDocumentRef.current = structuredClone(f.context.document); if (condition === 'newer live revision') f.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: { ...f.context.document, revision: 1 } } }); if (condition === 'inactive document') f.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: createPixelDocument('sprite') } }); if (condition === 'unmount') f.context.paletteMountedRef.current = false; const pending = f.import(); f.resolve({ imported: false }); await pending; expect(f.request).not.toHaveBeenCalled(); });
  it('uses the mode chosen before the next renderer paint', async () => { const f = fixture(); callback('choosePaletteImportMode', f.context)!('replace-slots'); const pending = f.import(); expect(f.request).toHaveBeenCalledWith('doc', 'replace-slots'); f.resolve({ imported: false }); await pending; });
  it('permits local mode choice while incoming admission is held and submits it after release', async () => { const f = fixture(); f.context.paletteActionPendingRef.current = true; callback('choosePaletteImportMode', f.context)!('replace-slots'); const blocked = f.import(); f.resolve({ imported: false }); await blocked; expect(f.request).not.toHaveBeenCalled(); f.context.paletteActionPendingRef.current = false; f.request.mockResolvedValueOnce({ imported: false }); await f.import(); expect(f.request).toHaveBeenCalledExactlyOnceWith('doc', 'replace-slots'); });
  it('keeps read-only export available during a palette action', async () => { const f = fixture(); f.context.paletteActionPendingRef.current = true; const pending = f.export('json'); expect(f.request).toHaveBeenCalledWith('doc', 'json'); f.resolve({ exported: false }); await pending; expect(f.context.notify).not.toHaveBeenCalled(); });
});
