import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction, CanvasTransactionSchema, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasTransaction } from '@aidraw/core';
import { applyPortablePalette, parsePaletteFile } from '../../src/common/palette-interchange';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/main/main.ts', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true); let expression = '';
const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'handle' && node.arguments[0]?.getText(parsed) === 'IPC.importPalette') expression = node.arguments[1].getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
function fixture() {
  let document = createPixelDocument('sprite'); let incarnation = 'original'; const original = structuredClone(document);
  const service = { getDocument: () => structuredClone(document), getDocumentIncarnation: () => incarnation, apply: vi.fn(async (transaction: CanvasTransaction, options?: { expectedDocumentIncarnationId?: string }) => {
    if (options?.expectedDocumentIncarnationId && options.expectedDocumentIncarnationId !== incarnation) return { status: 'conflict', message: 'Document reopened' };
    try { const result = applyTransaction(document, CanvasTransactionSchema.parse(transaction)); if (result.document.kind !== 'pixel') throw new Error('Expected pixel'); document = result.document; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Document changed' }; }
  }) };
  const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: ['palette.gpl'] })); const readApprovedPaletteSource = vi.fn(async () => Buffer.from('GIMP Palette\nName: Imported\n255 0 0 Red\n')); const recordInterchangeReport = vi.fn(async () => ({ id: 'report' }));
  const context = { service, dialog: { showOpenDialog }, mainWindow: {}, readApprovedPaletteSource, applyPortablePalette, parsePaletteFile, extname, createId, HUMAN_ACTOR, nowIso, recordInterchangeReport, Error };
  const handler = runInNewContext(`(() => { ${ts.transpileModule(`const handler = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return handler; })()`, context);
  return { original, current: () => document, reopen: () => { incarnation = 'replacement'; }, edit: () => { document.palette.push({ id: 'newer', name: 'Newer color', color: '#123456' }); document.revision += 1; }, recolor: () => { document.palette[2].color = '#123456'; document.revision += 1; }, service, showOpenDialog, readApprovedPaletteSource, recordInterchangeReport, run: (mode = 'replace-slots') => handler({}, document.id, mode) };
}
describe('palette import source admission (production handler)', () => {
  it.each(['replace-slots', 'append-unique'])('keeps the existing bounded Unicode palette-name behavior in %s mode', async (mode) => {
    const f = fixture(); const name = '🎨'.repeat(100);
    f.readApprovedPaletteSource.mockResolvedValue(Buffer.from(`GIMP Palette\nName: ${name}\n255 0 0 Red\n`));
    await expect(f.run(mode)).resolves.toMatchObject({ imported: true, reportId: 'report' });
    const tx = f.service.apply.mock.calls[0][0]; expect(tx.label.length).toBeLessThanOrEqual(200);
    expect(Buffer.from(tx.label).toString('utf8')).toBe(tx.label); expect(tx.label.endsWith('…')).toBe(false);
    expect(f.recordInterchangeReport).toHaveBeenCalledOnce(); expect(f.current().revision).toBe(1);
  });
  it.each(['replace-slots', 'append-unique'])('preserves a newer palette while the %s file dialog waits', async (mode) => {
    const f = fixture(); f.showOpenDialog.mockImplementation(async () => { f.edit(); return { canceled: false, filePaths: ['palette.gpl'] }; });
    await expect(f.run(mode)).rejects.toThrow('Document changed'); expect(f.current().palette.at(-1)?.id).toBe('newer'); expect(f.current().revision).toBe(1); expect(f.recordInterchangeReport).not.toHaveBeenCalled();
  });
  it('does not apply to a same-ID document reopened while choosing a file', async () => {
    const f = fixture(); f.showOpenDialog.mockImplementation(async () => { f.reopen(); return { canceled: false, filePaths: ['palette.gpl'] }; });
    await expect(f.run()).rejects.toThrow('Document reopened'); expect(f.current()).toEqual(f.original); expect(f.recordInterchangeReport).not.toHaveBeenCalled();
  });
  it('preserves a same-slot color change during append import', async () => {
    const f = fixture(); f.showOpenDialog.mockImplementation(async () => { f.recolor(); return { canceled: false, filePaths: ['palette.gpl'] }; });
    await expect(f.run('append-unique')).rejects.toThrow('Document changed'); expect(f.current().palette[2].color).toBe('#123456');
  });
  it.each(['replace-slots', 'append-unique'])('preserves ordinary successful %s import and its report', async (mode) => {
    const f = fixture(); await expect(f.run(mode)).resolves.toMatchObject({ imported: true, reportId: 'report' }); expect(f.current().revision).toBe(1); expect(f.service.apply.mock.calls[0][0].expectedDocumentRevision).toBe(0); expect(f.service.apply.mock.calls[0][1]).toEqual({ expectedDocumentIncarnationId: 'original' }); expect(f.recordInterchangeReport).toHaveBeenCalledOnce();
  });
  it('keeps cancellation quiet and validates the mode before reading a file', async () => {
    const f = fixture(); f.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] }); await expect(f.run()).resolves.toMatchObject({ imported: false, cancelled: true }); expect(f.readApprovedPaletteSource).not.toHaveBeenCalled(); expect(f.service.apply).not.toHaveBeenCalled();
    await expect(f.run('unknown')).rejects.toThrow('Unknown palette import mode'); expect(f.showOpenDialog).toHaveBeenCalledOnce();
  });
});
