import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, extname, join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas } from '@napi-rs/canvas';
import { applyTransaction, CanvasTransactionSchema, createId, createPixelDocument, generatedTransactionLabel, HUMAN_ACTOR, nowIso, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { embedPixelLink, externalizePixelLink } from '../../src/common/pixel-links';
import { portableProjectAssetPath, preparePixelLinkRelink, projectLinkFileExtension, verifiedPixelLinkCache } from '../../src/main/pixel-link-files';
import type { ApplyOptions } from '../../src/main/document-service';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/main/main.ts', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true); let expression = '';
const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'handle' && node.arguments[0]?.getText(parsed) === 'IPC.managePixelLink') expression = node.arguments[1].getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
function fixture(sourceName = 'Tiles') {
  let document: PixelDocument | undefined = createPixelDocument('project'); document.filePath = '/project/drawing.aidraw'; let incarnation = 'original';
  const bytes = createCanvas(2, 2).toBuffer('image/png'); const sha256 = createHash('sha256').update(bytes).digest('hex');
  document.assets.cache = { id: 'cache', name: 'tiles.png', mimeType: 'image/png', byteLength: bytes.length, data: bytes.toString('base64'), sha256, source: 'embedded' };
  document.linkedAssets = [{ id: 'link', name: sourceName, mode: 'embedded', sha256, cachedPreviewAssetId: 'cache' }];
  const original = structuredClone(document); let inverse: CanvasTransaction;
  const service = { getDocument: () => structuredClone(document), getDocumentIncarnation: () => incarnation, apply: vi.fn(async (tx: CanvasTransaction, options?: ApplyOptions) => {
    if (!document || options?.expectedDocumentIncarnationId && options.expectedDocumentIncarnationId !== incarnation) return { status: 'conflict', message: 'Document reopened' };
    try { const result = applyTransaction(document, CanvasTransactionSchema.parse(tx)); document = result.document as PixelDocument; inverse = result.inverse; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Document changed' }; }
  }) };
  const dialog = { showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: ['/project/new.png'] })), showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: '/project/out.png' })) };
  const write = vi.fn(async () => undefined); const read = vi.fn(async () => bytes); const stat = vi.fn(async () => { throw new Error('Absent'); });
  const handler = runInNewContext(`(() => { ${ts.transpileModule(`const handler = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return handler; })()`, { service, dialog, mainWindow: {}, readApprovedProjectLinkSource: read, writeApprovedTarget: write, stat, normalizedAuthorityPath: (path: string) => path, safeFileStem: (name: string) => name, embedPixelLink, externalizePixelLink, portableProjectAssetPath, preparePixelLinkRelink, projectLinkFileExtension, verifiedPixelLinkCache, dirname, extname, join, resolve, createId, generatedTransactionLabel, HUMAN_ACTOR, nowIso, Error });
  return { original, current: () => document, inverse: () => inverse, service, dialog, read, write, stat, run: (action = 'extract') => handler({}, original.id, 'link', action), change: (kind: string) => { if (kind === 'reopen') incarnation = 'reopened'; else if (kind === 'close') document = undefined; else if (kind === 'save-as') document!.filePath = '/other/drawing.aidraw'; else document!.revision++; } };
}
describe('project-link dialog admission', () => {
  it.each(['embed', 'extract', 'relink'])('admits a long Unicode source name during %s with exact Undo', async (action) => {
    const f = fixture('🎨'.repeat(100));
    await expect(f.run(action)).resolves.toMatchObject({ updated: true });
    const tx = f.service.apply.mock.calls[0][0]; expect(tx.label.length).toBeLessThanOrEqual(200); expect(tx.label.endsWith('…')).toBe(true);
    expect(Buffer.from(tx.label).toString('utf8')).toBe(tx.label);
    const restored = applyTransaction(f.current()!, f.inverse()).document as PixelDocument;
    expect(restored.linkedAssets).toEqual(f.original.linkedAssets); expect(restored.assets).toEqual(f.original.assets);
  });
  it.each(['reopen', 'close', 'edit', 'save-as'])('refuses extraction before writing after %s during the dialog', async (kind) => {
    const f = fixture(); f.dialog.showSaveDialog.mockImplementation(async () => { f.change(kind); return { canceled: false, filePath: '/project/out.png' }; });
    await expect(f.run()).rejects.toThrow(); expect(f.write).not.toHaveBeenCalled(); expect(f.service.apply).not.toHaveBeenCalled();
  });
  it('rechecks extraction after asynchronous destination inspection', async () => {
    const f = fixture(); f.stat.mockImplementation(async () => { f.change('reopen'); throw new Error('Absent'); });
    await expect(f.run()).rejects.toThrow(); expect(f.write).not.toHaveBeenCalled();
  });
  it('does not relink a reopened same-ID project after reading the source', async () => {
    const f = fixture(); f.read.mockImplementation(async () => { f.change('reopen'); return Buffer.from(f.original.assets.cache.data!, 'base64'); });
    await expect(f.run('relink')).rejects.toThrow(); expect(f.current()).toEqual(f.original); expect(f.service.apply).not.toHaveBeenCalled();
  });
  it('reports the written extraction if the later link update cannot be confirmed', async () => {
    const f = fixture(); f.write.mockImplementation(async () => { f.change('edit'); });
    await expect(f.run()).resolves.toMatchObject({ updated: false, filePath: '/project/out.png', message: expect.stringContaining('file was written') });
    expect(f.write).toHaveBeenCalledOnce(); expect(f.current()!.linkedAssets).toEqual(f.original.linkedAssets);
  });
  it('does not roll back or replay a link update whose reply was lost after commit', async () => {
    const f = fixture(); const apply = f.service.apply.getMockImplementation()!;
    f.service.apply.mockImplementation(async (...args) => { await apply(...args); throw new Error('Reply lost'); });
    await expect(f.run()).resolves.toMatchObject({ updated: false, filePath: '/project/out.png', message: expect.stringContaining('could not be confirmed') });
    expect(f.current()!.linkedAssets[0]).toMatchObject({ mode: 'linked', relativePath: 'out.png' }); expect(f.service.apply).toHaveBeenCalledOnce(); expect(f.write).toHaveBeenCalledOnce();
  });
  it.each(['embed', 'extract', 'relink'])('retains valid %s and exact link/cache Undo', async (action) => {
    const f = fixture(); await expect(f.run(action)).resolves.toMatchObject({ updated: true });
    expect(f.service.apply).toHaveBeenCalledOnce(); expect(f.service.apply.mock.calls[0][0].expectedDocumentRevision).toBe(0);
    expect(f.service.apply.mock.calls[0][1]).toMatchObject({ expectedDocumentIncarnationId: 'original', expectedDocumentFilePath: '/project/drawing.aidraw' });
    const restored = applyTransaction(f.current()!, f.inverse()).document as PixelDocument;
    expect(restored.linkedAssets).toEqual(f.original.linkedAssets); expect(restored.assets).toEqual(f.original.assets);
  });
  it('keeps cancellation quiet and refuses invalid actions before a dialog', async () => {
    const f = fixture(); f.dialog.showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' });
    await expect(f.run()).resolves.toMatchObject({ updated: false, cancelled: true }); expect(f.write).not.toHaveBeenCalled();
    await expect(f.run('unknown')).rejects.toThrow('Unknown'); expect(f.dialog.showSaveDialog).toHaveBeenCalledOnce();
  });
});
