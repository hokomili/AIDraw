import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, extname, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas } from '@napi-rs/canvas';
import { applyTransaction, CanvasTransactionSchema, createId, createPixelDocument, generatedTransactionLabel, nowIso, type Actor, type AsyncJob, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { applyPortablePalette, parsePaletteFile } from '../../src/common/palette-interchange';
import { externalizePixelLink } from '../../src/common/pixel-links';
import { portableProjectAssetPath, preparePixelLinkRelink, verifiedPixelLinkCache } from '../../src/main/pixel-link-files';
import type { ApplyOptions } from '../../src/main/document-service';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/main/main.ts', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true);
const declaration = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'runApprovedFileJob')!;
const actor: Actor = { id: 'agent-session', kind: 'agent', name: 'Asset author', color: '#445566' };
function fixture(action: 'palette' | 'relink' | 'extract', sourceName = 'Tiles') {
  let document = createPixelDocument('project'); document.filePath = '/project/drawing.aidraw'; let incarnation = 'original'; const bytes = createCanvas(2, 2).toBuffer('image/png'); const sha256 = createHash('sha256').update(bytes).digest('hex');
  document.assets.cache = { id: 'cache', name: 'tiles.png', mimeType: 'image/png', byteLength: bytes.length, sha256, data: bytes.toString('base64'), source: 'embedded' };
  document.linkedAssets = [{ id: 'link', name: sourceName, mode: 'embedded', cachedPreviewAssetId: 'cache', sha256 }];
  const original = structuredClone(document); let inverse!: CanvasTransaction;
  const service = { getDocument: () => structuredClone(document), getDocumentIncarnation: () => incarnation, upsertJob: vi.fn<(job: AsyncJob) => void>(), apply: vi.fn(async (tx: CanvasTransaction, options?: ApplyOptions) => {
    if (options?.expectedDocumentIncarnationId && options.expectedDocumentIncarnationId !== incarnation) return { status: 'conflict', message: 'Document reopened' };
    if (options?.expectedDocumentFilePath && options.expectedDocumentFilePath !== document.filePath) return { status: 'conflict', message: 'Project path changed' };
    try { const result = applyTransaction(document, CanvasTransactionSchema.parse(tx)); document = result.document as PixelDocument; inverse = result.inverse; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Document changed' }; }
  }) };
  const readPalette = vi.fn(async () => Buffer.from(`GIMP Palette\nName: ${sourceName}\n255 0 0 Red\n`)); const readLink = vi.fn(async () => bytes); const write = vi.fn(async () => undefined); const approveOverwrite = vi.fn(async () => undefined); const report = vi.fn(async () => ({ id: 'report' }));
  const context = { service, nowIso, resolve, extname, basename, createId, generatedTransactionLabel, approvedOverwritePaths: () => new Set<string>(), readApprovedPaletteSource: readPalette, readApprovedProjectLinkSource: readLink, writeApprovedTarget: write, assertOverwriteAuthority: approveOverwrite, applyPortablePalette, parsePaletteFile, externalizePixelLink, portableProjectAssetPath, preparePixelLinkRelink, verifiedPixelLinkCache, recordInterchangeReport: report, Error };
  const run = runInNewContext(`(() => { ${ts.transpileModule(declaration.getText(parsed), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return runApprovedFileJob; })()`, context);
  const request = action === 'palette' ? { action: 'import', path: '/project/palette.gpl', paletteMode: 'append-unique' } : { action: `project-link-${action}`, path: sourceName === 'Tiles' ? '/project/tiles.png' : `/project/${sourceName}.png`, projectLinkId: 'link' };
  const job = { id: 'job', kind: action === 'extract' ? 'export' : 'import', status: 'queued', progress: 0, actor, createdAt: nowIso(), updatedAt: nowIso(), result: { documentId: document.id, request } };
  return { service, readPalette, readLink, write, approveOverwrite, report, original, current: () => document, inverse: () => inverse, run: () => run(job), final: () => service.upsertJob.mock.calls.at(-1)![0], change: (kind: string) => { if (kind === 'reopen') incarnation = 'replacement'; else if (kind === 'save-as') document.filePath = '/other/project.aidraw'; else { document.palette[2].color = '#123456'; document.revision++; } } };
}
describe('approved pixel file-job source ownership', () => {
  it.each(['palette', 'relink', 'extract'] as const)('completes a valid long-name %s job with a bounded generated label', async (action) => {
    const f = fixture(action, 'F'.repeat(196)); await f.run();
    expect(f.final()).toMatchObject({ status: 'completed', result: { output: { reportId: 'report' } } });
    const tx = f.service.apply.mock.calls[0][0]; expect(tx.label.length).toBeLessThanOrEqual(200); expect(tx.label.endsWith('…')).toBe(action !== 'palette');
    expect(tx.actor).toEqual(actor); expect(f.report).toHaveBeenCalledOnce();
    const restored = applyTransaction(f.current(), f.inverse()).document as PixelDocument;
    expect(restored.palette).toEqual(f.original.palette); expect(restored.assets).toEqual(f.original.assets); expect(restored.linkedAssets).toEqual(f.original.linkedAssets);
  });
  it.each(['edit', 'reopen'])('preserves the palette after %s while the approved input is read', async (kind) => {
    const f = fixture('palette'); f.readPalette.mockImplementation(async () => { f.change(kind); return Buffer.from('GIMP Palette\n255 0 0 Red\n'); });
    await f.run(); expect(f.final()).toMatchObject({ status: 'failed', error: { retryable: false } }); expect(f.current().palette[2].color).toBe(kind === 'edit' ? '#123456' : f.original.palette[2].color); expect(f.report).not.toHaveBeenCalled();
  });
  it.each(['reopen', 'save-as'])('refuses relinking after %s while reading', async (kind) => {
    const f = fixture('relink'); f.readLink.mockImplementation(async () => { f.change(kind); return Buffer.from(f.original.assets.cache.data!, 'base64'); });
    await f.run(); expect(f.final().status).toBe('failed'); expect(f.current().linkedAssets).toEqual(f.original.linkedAssets); expect(f.report).not.toHaveBeenCalled();
  });
  it.each(['edit', 'reopen', 'save-as'])('does not extract a stale source after %s during overwrite admission', async (kind) => {
    const f = fixture('extract'); f.approveOverwrite.mockImplementation(async () => { f.change(kind); });
    await f.run(); expect(f.final().status).toBe('failed'); expect(f.write).not.toHaveBeenCalled(); expect(f.current().linkedAssets).toEqual(f.original.linkedAssets);
  });
  it('retains partial file-output evidence when the link update is refused after writing', async () => {
    const f = fixture('extract'); f.write.mockImplementation(async () => { f.change('edit'); }); await f.run();
    expect(f.final()).toMatchObject({ status: 'failed', error: { message: expect.stringContaining('file was written'), retryable: false } }); expect(f.write).toHaveBeenCalledOnce(); expect(f.report).not.toHaveBeenCalled();
  });
  it('does not replay or erase an extracted link after a committed reply is lost', async () => {
    const f = fixture('extract'); const apply = f.service.apply.getMockImplementation()!;
    f.service.apply.mockImplementation(async (...args) => { await apply(...args); throw new Error('Lost reply'); }); await f.run();
    expect(f.final()).toMatchObject({ status: 'failed', error: { message: expect.stringContaining('file was written'), retryable: false } });
    expect(f.current().linkedAssets[0]).toMatchObject({ mode: 'linked', relativePath: 'tiles.png' }); expect(f.service.apply).toHaveBeenCalledOnce(); expect(f.write).toHaveBeenCalledOnce();
  });
  it('does not claim a written file or submit a link edit when output fails', async () => {
    const f = fixture('extract'); f.write.mockRejectedValueOnce(new Error('Output could not be confirmed')); await f.run();
    expect(f.final()).toMatchObject({ status: 'failed', error: { message: 'Output could not be confirmed', retryable: false } }); expect(f.service.apply).not.toHaveBeenCalled(); expect(f.report).not.toHaveBeenCalled();
  });
  it.each(['palette', 'relink', 'extract'] as const)('preserves valid %s completion, report, attribution and canonical inverse', async (action) => {
    const f = fixture(action); await f.run(); expect(f.final()).toMatchObject({ status: 'completed', result: { output: { reportId: 'report' } } }); expect(f.report).toHaveBeenCalledOnce();
    const [transaction, options] = f.service.apply.mock.calls[0]; expect(transaction.actor).toEqual(actor); expect(transaction.expectedDocumentRevision).toBe(0); expect(options?.expectedDocumentIncarnationId).toBe('original');
    const restored = applyTransaction(f.current(), f.inverse()).document as PixelDocument; expect(restored.palette).toEqual(f.original.palette); expect(restored.assets).toEqual(f.original.assets); expect(restored.linkedAssets).toEqual(f.original.linkedAssets);
  });
});
