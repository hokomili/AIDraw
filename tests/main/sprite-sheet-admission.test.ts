import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { HUMAN_ACTOR } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { validateSpriteSheetSliceOptions, type SpriteSheetSliceOptions } from '../../src/common/sprite-sheet';

const source = readFileSync(new URL('../../src/main/main.ts', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true);
let handler = '';
const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'handle' && node.arguments[0]?.getText(parsed) === 'IPC.importSpriteSheet') handler = node.arguments[1].getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
const compiled = ts.transpileModule(`(${handler})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const options: SpriteSheetSliceOptions = { frameWidth: 16, frameHeight: 16, marginX: 0, marginY: 0, spacingX: 0, spacingY: 0, order: 'rows', durationMs: 100, trimTransparent: false, skipEmpty: false };
function fixture() {
  const selection = { filePath: '/approved/sheet.png', name: 'Sheet', mimeType: 'image/png', sha256: 'approved-source', expiresAt: Date.now() + 120_000 };
  const pendingSpriteSheets = new Map([['selected', selection]]); let resolve!: (value: any) => void;
  const imported = { documents: [{ id: 'created', name: 'Created' }], warnings: [] };
  const importSpriteSheet = vi.fn(() => new Promise<typeof imported>((done) => { resolve = done; })); const addDocument = vi.fn(); const recordInterchangeReport = vi.fn(async () => ({ id: 'report' }));
  const run = runInNewContext(compiled, { pendingSpriteSheets, validateSpriteSheetSliceOptions, HUMAN_ACTOR, Date, engineRuntime: { rasterUtilities: { importSpriteSheet } }, service: { addDocument }, recordInterchangeReport });
  return { run: (id = 'selected', input = options) => run(undefined, id, input), selection, pendingSpriteSheets, importSpriteSheet, addDocument, recordInterchangeReport, imported, resolve: () => resolve(imported) };
}

describe('sprite-sheet approved-selection admission', () => {
  it.each([100, 250])('admits one import while a second duration %s request is pending', async (durationMs) => {
    const f = fixture(); const first = f.run(); const second = f.run('selected', { ...options, durationMs }); const observedSecond = Promise.resolve(second).then(() => 'accepted', (error: Error) => error.message);
    expect(f.importSpriteSheet).toHaveBeenCalledOnce(); expect(await observedSecond).toMatch(/already being imported/); expect(f.addDocument).not.toHaveBeenCalled(); f.resolve(); await expect(first).resolves.toMatchObject({ imported: true, documentId: 'created' }); expect(f.addDocument).toHaveBeenCalledExactlyOnceWith(f.imported.documents[0]); expect(f.pendingSpriteSheets.has('selected')).toBe(false);
  });
  it('releases a failed decode for an explicit retry without changing approved bytes', async () => {
    const f = fixture(); f.importSpriteSheet.mockRejectedValueOnce(new Error('Utility stopped')); await expect(f.run()).rejects.toThrow('Utility stopped'); expect(f.addDocument).not.toHaveBeenCalled(); expect(f.pendingSpriteSheets.get('selected')).toBe(f.selection);
    const next = f.run(); expect(f.importSpriteSheet).toHaveBeenLastCalledWith(f.selection.filePath, { options, name: f.selection.name, mimeType: f.selection.mimeType, expectedSha256: f.selection.sha256 }); f.resolve(); await next; expect(f.addDocument).toHaveBeenCalledOnce();
  });
  it('validates before admission and keeps the expiry limit for later attempts', async () => {
    const f = fixture(); await expect(f.run('selected', { ...options, frameWidth: 0 })).rejects.toThrow('Frame width'); expect(f.importSpriteSheet).not.toHaveBeenCalled(); f.selection.expiresAt = Date.now() - 1; await expect(f.run()).rejects.toThrow('expired'); expect(f.pendingSpriteSheets.has('selected')).toBe(false);
  });
  it('keeps an added document consumed if report confirmation fails', async () => {
    const f = fixture(); f.recordInterchangeReport.mockRejectedValueOnce(new Error('Report unavailable')); const waiting = f.run(); f.resolve(); await expect(waiting).rejects.toThrow('Report unavailable'); expect(f.addDocument).toHaveBeenCalledOnce(); await expect(f.run()).rejects.toThrow('expired'); expect(f.importSpriteSheet).toHaveBeenCalledOnce();
  });
  it('does not block a separate approved selection', async () => {
    const f = fixture(); f.pendingSpriteSheets.set('other', { ...f.selection, filePath: '/approved/other.png' }); f.importSpriteSheet.mockResolvedValue(f.imported); await Promise.all([f.run(), f.run('other')]); expect(f.importSpriteSheet).toHaveBeenCalledTimes(2); expect(f.addDocument).toHaveBeenCalledTimes(2); expect(f.pendingSpriteSheets.size).toBe(0);
  });
});
