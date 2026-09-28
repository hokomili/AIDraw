import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createIllustrationDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/main/main.ts', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true);
let expression = '';
const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'handle' && node.arguments[0]?.getText(parsed) === 'IPC.closeDocument') expression = node.arguments[1].getText(parsed); ts.forEachChild(node, visit); };
visit(parsed);
function fixture() {
  const document = createIllustrationDocument('Unsaved'); document.dirty = true;
  const close = vi.fn(async () => ({ closed: true })); const showMessageBox = vi.fn(async () => ({ response: 2 }));
  const saveDocument = vi.fn(async () => ({ saved: true }));
  const service = { getDocument: vi.fn(() => structuredClone(document)), getDocumentCloseVersion: vi.fn(() => `original:${document.revision}`), close };
  const handler = runInNewContext(`(() => { ${ts.transpileModule(`const handler = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return handler; })()`, { service, dialog: { showMessageBox }, mainWindow: {}, saveDocument });
  return { document, close, showMessageBox, saveDocument, service, run: (force = false) => handler({}, document.id, force) };
}
describe('native document-close prompt ownership (production handler)', () => {
  it('does not save a same-ID replacement after choosing a filename', async () => {
    const declaration = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'saveDocument')!.getText(parsed);
    let incarnation = 'original'; const document = createIllustrationDocument('Original'); const save = vi.fn();
    const service = { getActiveDocumentId: () => document.id, getDocument: () => document, getDocumentIncarnation: () => incarnation, save };
    const dialog = { showSaveDialog: async () => { incarnation = 'replacement'; return { canceled: false, filePath: 'approved.aidraw' }; } };
    const action = runInNewContext(`(() => { ${ts.transpileModule(declaration, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return saveDocument; })()`, { service, dialog, mainWindow: {} });
    await expect(action(document.id)).rejects.toThrow('closed or reopened'); expect(save).not.toHaveBeenCalled();
  });
  it('does not discard edits made while the confirmation is open', async () => {
    const f = fixture(); f.showMessageBox.mockImplementation(async () => { f.document.revision += 1; return { response: 2 }; });
    expect(await f.run()).toMatchObject({ closed: false }); expect(f.close).not.toHaveBeenCalled();
  });
  it('does not close with unsaved edits left after Save', async () => {
    const f = fixture(); f.showMessageBox.mockResolvedValue({ response: 0 }); f.saveDocument.mockImplementation(async () => { f.document.revision += 1; return { saved: true }; });
    expect(await f.run()).toMatchObject({ closed: false }); expect(f.close).not.toHaveBeenCalled();
  });
  it.each(['incarnation', 'checkpoints'])('refuses changed %s despite an unchanged document revision', async () => {
    const f = fixture(); f.showMessageBox.mockImplementation(async () => { f.service.getDocumentCloseVersion.mockReturnValue('changed'); return { response: 2 }; });
    expect(await f.run()).toMatchObject({ closed: false, reason: expect.stringContaining('changed') }); expect(f.close).not.toHaveBeenCalled();
  });
  it('retains an unchanged document that remains dirty after a reported save', async () => {
    const f = fixture(); f.showMessageBox.mockResolvedValue({ response: 0 }); expect(await f.run()).toMatchObject({ closed: false }); expect(f.close).not.toHaveBeenCalled();
  });
  it.each([0, 2])('closes an unchanged confirmed document (choice %s)', async (choice) => {
    const f = fixture(); f.showMessageBox.mockResolvedValue({ response: choice }); f.saveDocument.mockImplementation(async () => { f.document.dirty = false; return { saved: true }; });
    expect(await f.run()).toEqual({ closed: true }); expect(f.close).toHaveBeenCalledExactlyOnceWith(f.document.id, true); expect(f.saveDocument).toHaveBeenCalledTimes(choice === 0 ? 1 : 0);
  });
  it.each([1, 7])('keeps cancellation and unknown choices safe (%s)', async (choice) => {
    const f = fixture(); f.showMessageBox.mockResolvedValue({ response: choice }); expect(await f.run()).toMatchObject({ closed: false, reason: 'cancelled' }); expect(f.close).not.toHaveBeenCalled();
  });
  it('keeps a cancelled Save open', async () => {
    const f = fixture(); f.showMessageBox.mockResolvedValue({ response: 0 }); f.saveDocument.mockResolvedValue({ saved: false }); expect(await f.run()).toMatchObject({ closed: false }); expect(f.close).not.toHaveBeenCalled();
  });
  it('preserves explicit forced closure and immediate clean closure', async () => {
    const f = fixture(); await f.run(true); expect(f.showMessageBox).not.toHaveBeenCalled(); expect(f.close).toHaveBeenLastCalledWith(f.document.id, true);
    f.document.dirty = false; await f.run(); expect(f.showMessageBox).not.toHaveBeenCalled(); expect(f.close).toHaveBeenLastCalledWith(f.document.id, false);
  });
});
