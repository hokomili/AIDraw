import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument } from '@aidraw/core';
import { planPaletteCycleEdit } from '../../src/common/palette-cycle-edit';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function callback(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture() {
  const document = createPixelDocument('sprite'); const draft = { id: 'cycle', name: 'Walk', fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 };
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void; const pending = new Promise<boolean>((done, fail) => { resolve = done; reject = fail; }); const apply = vi.fn(() => pending);
  const context: Record<string, any> = { document, cycleDraft: draft, cycleDraftRef: { current: draft }, cycleSourceRef: { current: { id: 'opening', original: undefined, paletteEntryIds: document.palette.map((entry) => entry.id), pending: false } }, paletteMountedRef: { current: true }, apply, applyTransaction: apply, setCycleDraft: vi.fn(), setCyclePending: vi.fn(), setCycleActionError: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) }, structuredClone };
  context.planPaletteCycleEdit = planPaletteCycleEdit; context.Error = Error; context.closeCycle = callback('closeCycle', context);
  return { context, document, apply, resolve, reject, save: callback('saveCycle', context) };
}
describe('palette-cycle draft ownership', () => {
  it('admits one cycle save before controls repaint', async () => {
    const f = fixture(); const first = f.save(); const second = f.save(); f.resolve(true); await Promise.all([first, second]); expect(f.apply).toHaveBeenCalledOnce();
  });
  it('does not close a newer cycle draft with an older save reply', async () => {
    const f = fixture(); const pending = f.save(); f.context.cycleSourceRef.current = { id: 'newer', pending: true }; f.resolve(true); await pending; expect(f.context.setCycleDraft).not.toHaveBeenCalled();
  });
  it('contains rejected cycle saving and retains the draft', async () => {
    const f = fixture(); const pending = f.save(); f.reject(new Error('Reply lost')); await expect(pending).resolves.toBeUndefined(); expect(f.context.setCycleDraft).not.toHaveBeenCalled(); expect(f.context.setCycleActionError).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'));
  });
  it('holds the draft and excludes a refused save from closing it', async () => {
    const f = fixture(); const pending = f.save(); callback('updateCycleDraft', f.context)({ ...f.context.cycleDraft, name: 'Changed during save' }); expect(f.context.setCycleDraft).not.toHaveBeenCalled();
    f.resolve(false); await pending; expect(f.context.setCycleDraft).not.toHaveBeenCalled(); expect(f.context.setCyclePending).toHaveBeenLastCalledWith(false);
  });
  it('keeps errors and completion from a closed opening out of its successor', async () => {
    const f = fixture(); const pending = f.save(); callback('closeCycle', f.context)(); f.context.setCycleActionError.mockClear(); f.context.setCyclePending.mockClear(); f.context.cycleSourceRef.current = { id: 'newer', pending: true };
    f.reject(new Error('Old failure')); await pending; expect(f.context.setCycleActionError).not.toHaveBeenCalled(); expect(f.context.setCyclePending).not.toHaveBeenCalled();
  });
  it('plans against live unrelated cycles and forwards that same document revision', async () => {
    const f = fixture(); f.document.revision = 7; f.document.paletteCycles.push({ id: 'other', name: 'Other', fromIndex: 4, toIndex: 5, direction: 'reverse', stepMs: 120 });
    const pending = f.save(); f.resolve(true); await pending; expect(f.apply.mock.calls[0]).toEqual(['Add palette cycle', [{ kind: 'pixel.palette-cycles.replace', cycles: [f.document.paletteCycles[0], f.context.cycleDraft] }], f.document.id, 7]);
  });
  it('refuses an externally edited cycle while keeping the original draft', async () => {
    const f = fixture(); f.context.cycleSourceRef.current.original = structuredClone(f.context.cycleDraft); f.document.paletteCycles = [{ ...f.context.cycleDraft, name: 'Edited elsewhere' }];
    await f.save(); expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setCycleDraft).not.toHaveBeenCalled(); expect(f.context.setCycleActionError).toHaveBeenCalledWith(expect.stringContaining('changed'));
  });
  it('does not submit from an inactive document or unmounted panel', async () => {
    const f = fixture(); f.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: createPixelDocument('sprite') } }); await f.save(); expect(f.apply).not.toHaveBeenCalled();
    f.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: f.document } }); f.context.paletteMountedRef.current = false; await f.save(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('closes an unchanged cycle without a canonical edit', async () => {
    const f = fixture(); f.context.cycleSourceRef.current.original = structuredClone(f.context.cycleDraft); f.document.paletteCycles = [structuredClone(f.context.cycleDraft)];
    await f.save(); expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setCycleDraft).toHaveBeenCalledWith(undefined);
  });
  it('keys the panel by document and holds cycle fields with Cancel outside', () => {
    expect(source).toContain('<PalettePanel key={document.id} document={document} />'); expect(source).toContain('disabled={cyclePending} aria-busy={cyclePending}'); expect(source).toContain('onClose={closeCycle}'); expect(source).toContain('onClick={closeCycle}');
  });
});
