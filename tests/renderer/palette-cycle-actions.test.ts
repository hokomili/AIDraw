import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, type PaletteCycle } from '@aidraw/core';
import { createPaletteCycleDraft, reviewPaletteCycleDraft } from '../../src/renderer/palette-cycle-draft';
import { planPaletteCycleEdit } from '../../src/common/palette-cycle-edit';
import { paletteColorWithRgb } from '../../src/common/palette-color';
import { applyPaletteSelectionEdit } from '../../src/renderer/palette-selection-action';
import { afterEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function callback(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  if (!expression) throw new Error(`Missing callback ${name}`);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { ...context });
}
function fieldChange(name: string, context: Record<string, unknown>) {
  let expression = '', refExpression = '';
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'input') {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      if (attributes.some((entry) => entry.name.getText(parsed) === 'value' && ts.isJsxExpression(entry.initializer!) && entry.initializer.expression?.getText(parsed) === `cycleDraft.${name}`)) {
        const change = attributes.find((entry) => entry.name.getText(parsed) === 'onChange')!;
        expression = (change.initializer as ts.JsxExpression).expression!.getText(parsed);
        const ref = attributes.find((entry) => entry.name.getText(parsed) === 'ref'); if (ref) refExpression = (ref.initializer as ts.JsxExpression).expression!.getText(parsed);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(panel); if (!expression) throw new Error(`Missing cycle field ${name}`);
  const native = { isConnected: true, value: '' }, change = runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { ...context });
  const register = refExpression && runInNewContext(ts.transpileModule(`(${refExpression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { ...context }); if (register) register(native);
  cycleCleanups.push(() => { native.isConnected = false; if (register) register(null); });
  return (event: { target: { value: string } }) => { native.value = event.target.value; change({ target: native, currentTarget: native }); };
}
const cycleCleanups: (() => void)[] = [];
afterEach(() => { cycleCleanups.splice(0).forEach(cleanup => cleanup()); });
function fixture() {
  const document = createPixelDocument('sprite'); const original: PaletteCycle = { id: 'cycle', name: 'Walk', fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 }; const draft = createPaletteCycleDraft(original);
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void; const pending = new Promise<boolean>((done, fail) => { resolve = done; reject = fail; }); const apply = vi.fn<(...args: unknown[]) => Promise<boolean>>(() => pending);
  const state: Record<string, any> = { snapshot: { activeDocumentId: document.id, activeDocument: document }, pixelIndex: 2, primaryColor: '#123456', selectedTool: 'pencil', apply, notify: vi.fn() }, listeners = new Set<() => void>(), scope = new AbortController(), busy = { current: false };
  const context: Record<string, any> = { document, cycleDraft: draft, cycleDraftRef: { current: draft }, cycleSourceRef: { current: { id: 'opening', original: undefined, paletteEntryIds: document.palette.map((entry) => entry.id), pending: false } }, paletteMountedRef: { current: true }, apply, applyTransaction: apply, setCycleDraft: vi.fn(), setCyclePending: vi.fn(), setCycleActionError: vi.fn(), useEditorStore: { getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } }, structuredClone };
  Object.assign(context, { cycleFieldLease: {}, cycleNameSourceRef: { current: undefined }, cycleFromSourceRef: { current: undefined }, cycleToSourceRef: { current: undefined }, cycleDirectionSourceRef: { current: undefined }, cycleStepSourceRef: { current: undefined } });
  Object.assign(context, { paletteActionPendingRef: busy, setPaletteActionPending: vi.fn((value: boolean) => { busy.current = value; }), paletteDocumentRef: { current: document }, paletteAwaitingRevisionRef: { current: undefined }, paletteSelectionScopeRef: { current: scope }, index: 2, storedIndex: 2, setColor: vi.fn(), paletteColorWithRgb, applyPaletteSelectionEdit });
  context.applyPaletteSelection = callback('applyPaletteSelection', context);
  const retire = () => { context.paletteMountedRef.current = false; scope.abort(); }; cycleCleanups.push(() => { retire(); resolve(false); });
  const publish = (revision = state.snapshot.activeDocument.revision + 1) => {
    const adopted = structuredClone(state.snapshot.activeDocument); adopted.revision = revision; state.snapshot = { activeDocumentId: adopted.id, activeDocument: adopted };
    let expression = ''; const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.arguments[0]?.getText(parsed).includes('paletteDocumentRef.current = document')) expression = node.arguments[0].getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
    if (!expression) throw new Error('Missing palette source layout'); runInNewContext(ts.transpileModule('(' + expression + ')()', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { ...context, document: adopted }); listeners.forEach(listener => listener());
  };

  context.planPaletteCycleEdit = planPaletteCycleEdit; context.reviewPaletteCycleDraft = reviewPaletteCycleDraft; context.createPaletteCycleDraft = createPaletteCycleDraft; context.createId = () => 'new-opening'; context.Error = Error;
  context.cycleOpeningId = context.cycleSourceRef.current.id; context.cycleEditorIsCurrent = callback('cycleEditorIsCurrent', context); context.closeCycle = callback('closeCycle', context);
  context.setCycleDraft.mockImplementation((value: unknown) => { context.cycleDraftRef.current = value; });
  context.updateCycleDraft = callback('updateCycleDraft', context);
  return { context, document, original, apply, resolve, reject, state, busy, retire, publish, rgb: callback('updateSelectedColor', context), save: callback('saveCycle', context) };
}
function deleteFixture() {
  const f = fixture(); f.document.paletteCycles = [structuredClone(f.original), { ...f.original, id: 'other', name: 'Other cycle' }];
  f.context.apply = callback('apply', f.context); f.context.notify = f.state.notify; f.context.preparePaletteCycleDeletionFocus = vi.fn();
  let expression = ''; const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button') {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      if (attributes.some(entry => entry.name.getText(parsed) === 'title' && entry.initializer?.getText(parsed) === '"Delete palette cycle"')) {
        const change = attributes.find(entry => entry.name.getText(parsed) === 'onClick')!; expression = (change.initializer as ts.JsxExpression).expression!.getText(parsed);
      }
    }
    ts.forEachChild(node, visit);
  }; visit(panel); if (!expression) throw new Error('Missing cycle Delete binding');
  if (expression.includes('deletePaletteCycle')) f.context.deletePaletteCycle = callback('deletePaletteCycle', f.context);
  const action = runInNewContext(ts.transpileModule('(' + expression + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { ...f.context, cycle: f.original });
  return { ...f, remove: (button?: HTMLButtonElement) => action({ currentTarget: button }) };
}
const cycleSettle = async () => { await Promise.resolve(); await Promise.resolve(); };
describe('palette-cycle draft ownership', () => {
  it('opens, edits and saves a fresh cycle after the preceding opening closes', async () => {
    const f = fixture(); const oldClose = f.context.closeCycle; oldClose();
    callback('openCycle', f.context)(f.original); const opening = f.context.cycleSourceRef.current;
    expect(opening).toMatchObject({ id: 'new-opening', pending: false, paletteEntryIds: f.document.palette.map((entry) => entry.id) });
    expect(f.context.cycleDraftRef.current).toEqual(createPaletteCycleDraft(f.original));
    f.context.cycleOpeningId = opening.id; f.context.cycleEditorIsCurrent = callback('cycleEditorIsCurrent', f.context); f.context.closeCycle = callback('closeCycle', f.context);
    callback('updateCycleDraft', f.context)({ stepMs: '200' }); oldClose(); expect(f.context.cycleDraftRef.current.stepMs).toBe('200');
    f.apply.mockResolvedValueOnce(true); await callback('saveCycle', f.context)();
    expect(f.apply).toHaveBeenCalledOnce(); expect(f.context.cycleSourceRef.current).toBeUndefined(); expect(f.context.cycleDraftRef.current).toBeUndefined();
  });

  it.each(['edit', 'close', 'save'])('retires an old %s callback when a new cycle opening replaces it', async (action) => {
    const f = fixture(); const edit = f.context.updateCycleDraft; const close = f.context.closeCycle;
    const successor = { ...f.context.cycleDraftRef.current, id: 'successor', name: 'Successor' };
    const opening = { ...f.context.cycleSourceRef.current, id: 'successor-opening' };
    f.context.cycleSourceRef.current = opening; f.context.cycleDraftRef.current = successor;
    f.apply.mockResolvedValueOnce(true);
    if (action === 'edit') edit({ name: 'Retired input' });
    if (action === 'close') close();
    if (action === 'save') await f.save();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setCycleDraft).not.toHaveBeenCalled();
    expect(f.context.cycleDraftRef.current).toBe(successor); expect(f.context.cycleSourceRef.current).toBe(opening);
  });

  it.each(['already open', 'pending', 'inactive document', 'unmount'])('does not open a cycle editor with %s', (condition) => {
    const f = fixture(); const open = callback('openCycle', f.context);
    if (condition === 'pending') f.context.cycleSourceRef.current.pending = true;
    if (condition === 'inactive document' || condition === 'unmount') f.context.cycleSourceRef.current = undefined;
    if (condition === 'inactive document') f.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: createPixelDocument('sprite') } });
    if (condition === 'unmount') f.context.paletteMountedRef.current = false;
    const before = f.context.cycleSourceRef.current; open(f.original);
    expect(f.context.setCycleDraft).not.toHaveBeenCalled(); expect(f.context.cycleSourceRef.current).toBe(before);
  });

  it.each(['fromIndex', 'toIndex', 'stepMs'])('retains an empty %s input until the user completes it', async (name) => {
    const f = fixture(); fieldChange(name, f.context)({ target: { value: '' } });
    expect(f.context.cycleDraftRef.current[name]).toBe(''); await f.save();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setCycleActionError).toHaveBeenCalledWith(expect.any(String)); expect(f.context.cycleDraftRef.current[name]).toBe('');
  });

  it('preserves an earlier field change when another input changes before repaint', () => {
    const f = fixture(); const name = fieldChange('name', f.context); const step = fieldChange('stepMs', f.context);
    name({ target: { value: 'Water' } }); step({ target: { value: '250' } });
    expect(f.context.cycleDraftRef.current).toMatchObject({ name: 'Water', stepMs: '250' });
  });

  it.each([['fromIndex', '1.5'], ['toIndex', '999'], ['stepMs', '15'], ['stepMs', '16.5']])('retains invalid %s value %s without a canonical request', async (name, value) => {
    const f = fixture(); fieldChange(name, f.context)({ target: { value } }); await f.save();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.context.cycleDraftRef.current[name]).toBe(value); expect(f.context.setCycleActionError).toHaveBeenCalledWith(expect.any(String));
  });

  it('submits complete numeric values while retaining raw text through refusal and explicit retry', async () => {
    const f = fixture();
    for (const [name, value] of [['name', 'Water'], ['fromIndex', '02'], ['toIndex', '5'], ['stepMs', '0250']]) fieldChange(name, f.context)({ target: { value } });
    const pending = f.save();
    expect(f.apply.mock.calls[0]).toEqual(['Add palette cycle', [{ kind: 'pixel.palette-cycles.replace', cycles: [{ ...f.original, name: 'Water', fromIndex: 2, toIndex: 5, stepMs: 250 }] }], f.document.id, f.document.revision]);
    f.resolve(false); await pending; expect(f.context.cycleDraftRef.current).toMatchObject({ fromIndex: '02', stepMs: '0250' });
    f.apply.mockResolvedValueOnce(true); await f.save(); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.context.cycleDraftRef.current).toBeUndefined();
  });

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
    f.resolve(false); await pending; expect(f.context.setCycleDraft).not.toHaveBeenCalled(); expect(f.context.setCyclePending).toHaveBeenLastCalledWith(false); expect(f.context.setCycleActionError).toHaveBeenLastCalledWith(expect.stringContaining('not applied'));
  });
  it('keeps errors and completion from a closed opening out of its successor', async () => {
    const f = fixture(); const pending = f.save(); callback('closeCycle', f.context)(); f.context.setCycleActionError.mockClear(); f.context.setCyclePending.mockClear(); f.context.cycleSourceRef.current = { id: 'newer', pending: true };
    f.reject(new Error('Old failure')); await pending; expect(f.context.setCycleActionError).not.toHaveBeenCalled(); expect(f.context.setCyclePending).not.toHaveBeenCalled();
  });
  it('plans against live unrelated cycles and forwards that same document revision', async () => {
    const f = fixture(); f.document.revision = 7; f.document.paletteCycles.push({ id: 'other', name: 'Other', fromIndex: 4, toIndex: 5, direction: 'reverse', stepMs: 120 });
    const pending = f.save(); f.resolve(true); await pending; expect(f.apply.mock.calls[0]).toEqual(['Add palette cycle', [{ kind: 'pixel.palette-cycles.replace', cycles: [f.document.paletteCycles[0], f.original] }], f.document.id, 7]);
  });
  it('refuses an externally edited cycle while keeping the original draft', async () => {
    const f = fixture(); f.context.cycleSourceRef.current.original = structuredClone(f.original); f.document.paletteCycles = [{ ...f.original, name: 'Edited elsewhere' }];
    await f.save(); expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setCycleDraft).not.toHaveBeenCalled(); expect(f.context.setCycleActionError).toHaveBeenCalledWith(expect.stringContaining('changed'));
  });
  it('does not submit from an inactive document or unmounted panel', async () => {
    const f = fixture(); f.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: createPixelDocument('sprite') } }); await f.save(); expect(f.apply).not.toHaveBeenCalled();
    f.context.useEditorStore.getState = () => ({ snapshot: { activeDocument: f.document } }); f.context.paletteMountedRef.current = false; await f.save(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('closes an unchanged cycle without a canonical edit', async () => {
    const f = fixture(); f.context.cycleSourceRef.current.original = structuredClone(f.original); f.document.paletteCycles = [structuredClone(f.original)];
    await f.save(); expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setCycleDraft).toHaveBeenCalledWith(undefined);
  });
  it('keys the panel by document and holds cycle fields with Cancel outside', () => {
    expect(source).toContain('<PalettePanel key={document.id} document={document} />'); expect(source).toContain('disabled={cyclePending} aria-busy={cyclePending}'); expect(source).toContain('onClose={closeCycle}'); expect(source).toContain('onClick={closeCycle}');
  });
});


describe('palette cycle shared admission', () => {
  it('retains a local cycle draft without dispatch while another palette action owns admission', async () => { const f = fixture(); f.busy.current = true; const pending = f.save(); f.resolve(false); await pending; expect(f.apply).not.toHaveBeenCalled(); expect(f.context.cycleDraftRef.current).toBeDefined(); expect(f.context.setCyclePending).not.toHaveBeenCalled(); });
  it('holds confirmed cycle admission until source adoption after its draft closes', async () => { const f = fixture(); const first = f.save(); expect(f.busy.current).toBe(true); f.resolve(true); await first; expect(f.context.cycleDraftRef.current).toBeUndefined(); expect(f.busy.current).toBe(true); f.publish(); expect(f.busy.current).toBe(false); });
  it('keeps cycle admission pending when source publication precedes the reply', async () => { const f = fixture(); const first = f.save(); f.publish(); expect(f.busy.current).toBe(true); f.resolve(true); await first; expect(f.busy.current).toBe(false); });
  it('blocks RGB after the pending cycle draft is cancelled', async () => { const f = fixture(); f.document.palette[2].color = '#11223380'; const first = f.save(); callback('closeCycle', f.context)(); f.rgb('#abcdef'); expect(f.apply).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); f.resolve(false); await first; expect(f.busy.current).toBe(false); expect(f.context.setColor).not.toHaveBeenCalled(); });
  it('holds a live-cycle revision newer than committed props through that source and its next revision', async () => { const f = fixture(); const live = structuredClone(f.document); live.revision = 3; f.state.snapshot = { activeDocumentId: live.id, activeDocument: live }; const first = f.save(); expect(f.apply.mock.calls[0][3]).toBe(3); f.resolve(true); await first; expect(f.busy.current).toBe(true); f.publish(3); expect(f.busy.current).toBe(true); f.publish(4); expect(f.busy.current).toBe(false); });
  it('clears refused cycle admission while preserving raw draft and deliberate retry', async () => { const f = fixture(); fieldChange('stepMs', f.context)({ target: { value: '0250' } }); const first = f.save(); expect(f.busy.current).toBe(true); f.resolve(false); await first; expect(f.busy.current).toBe(false); expect(f.context.cycleDraftRef.current.stepMs).toBe('0250'); f.apply.mockResolvedValueOnce(false); await f.save(); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.busy.current).toBe(false); });
  it('retires cycle completion without writing old palette state', async () => { const f = fixture(); const first = f.save(); f.retire(); f.resolve(true); await first; expect(f.context.setPaletteActionPending).toHaveBeenCalledExactlyOnceWith(true); expect(f.busy.current).toBe(false); });
  it('keeps an unchanged cycle outside shared palette admission and history', async () => { const f = fixture(); f.context.cycleSourceRef.current.original = structuredClone(f.original); f.document.paletteCycles = [structuredClone(f.original)]; await f.save(); expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setPaletteActionPending).not.toHaveBeenCalled(); expect(f.context.cycleDraftRef.current).toBeUndefined(); });
});


describe('palette cycle delete shared admission', () => {
  it('does not dispatch cycle Delete while another palette action owns admission', () => { const f = deleteFixture(); f.busy.current = true; f.remove(); expect(f.apply).not.toHaveBeenCalled(); });
  it('admits one cycle Delete before controls repaint', () => { const f = deleteFixture(); f.remove(); f.remove(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); });
  it('holds confirmed cycle Delete admission through source adoption', async () => { const f = deleteFixture(); f.remove(); f.resolve(true); await cycleSettle(); expect(f.busy.current).toBe(true); f.publish(); expect(f.busy.current).toBe(false); });
  it('holds cycle Delete when source publication precedes its reply', async () => { const f = deleteFixture(); f.remove(); f.publish(); expect(f.busy.current).toBe(true); f.resolve(true); await cycleSettle(); expect(f.busy.current).toBe(false); });
  it.each(['different props', 'newer live revision', 'inactive document', 'unmount', 'missing cycle'])('refuses cycle Delete with %s', condition => {
    const f = deleteFixture();
    if (condition === 'different props') f.context.paletteDocumentRef.current = structuredClone(f.document);
    if (condition === 'newer live revision') f.state.snapshot.activeDocument = { ...f.document, revision: f.document.revision + 1 };
    if (condition === 'inactive document') f.state.snapshot.activeDocument = createPixelDocument('sprite');
    if (condition === 'unmount') f.context.paletteMountedRef.current = false;
    if (condition === 'missing cycle') f.document.paletteCycles = [];
    f.remove(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('releases refused cycle Delete and permits only deliberate retry', async () => { const f = deleteFixture(); f.remove(); expect(f.busy.current).toBe(true); f.resolve(false); await cycleSettle(); expect(f.busy.current).toBe(false); f.apply.mockResolvedValueOnce(false); f.remove(); await cycleSettle(); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.busy.current).toBe(false); });
  it('retires cycle Delete completion without a component state write', async () => { const f = deleteFixture(); f.remove(); f.retire(); f.resolve(true); await cycleSettle(); expect(f.context.setPaletteActionPending).toHaveBeenCalledExactlyOnceWith(true); expect(f.busy.current).toBe(false); });
  it.each([2, 300])('preserves other cycles and raw paint choice %s in the exact source request', async selected => { const f = deleteFixture(); f.state.pixelIndex = selected; f.remove(); expect(f.apply.mock.calls[0]).toEqual(['Delete palette cycle', [{ kind: 'pixel.palette-cycles.replace', cycles: [{ ...f.original, id: 'other', name: 'Other cycle' }] }], f.document.id, f.document.revision]); f.resolve(false); await cycleSettle(); expect(f.state.pixelIndex).toBe(selected); expect(f.state.primaryColor).toBe('#123456'); expect(f.context.setColor).not.toHaveBeenCalled(); });
});


describe('palette cycle Delete focus completion binding', () => {
  it('captures the actual Delete target and confirms its focus completion once', async () => { const f = deleteFixture(); const button = {} as HTMLButtonElement; const restore = Object.assign(vi.fn(), { dispose: vi.fn() }); f.context.preparePaletteCycleDeletionFocus.mockReturnValue(restore); f.remove(button); expect(f.context.preparePaletteCycleDeletionFocus).toHaveBeenCalledExactlyOnceWith('cycle', button); f.resolve(true); await cycleSettle(); expect(restore).toHaveBeenCalledOnce(); expect(restore.dispose).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); f.publish(); expect(f.busy.current).toBe(false); });
  it('does not arm blocked Delete and disposes a refused focus completion', async () => { const f = deleteFixture(); const restore = Object.assign(vi.fn(), { dispose: vi.fn() }); f.context.preparePaletteCycleDeletionFocus.mockReturnValue(restore); f.busy.current = true; f.remove({} as HTMLButtonElement); expect(f.context.preparePaletteCycleDeletionFocus).not.toHaveBeenCalled(); f.busy.current = false; f.remove({} as HTMLButtonElement); f.resolve(false); await cycleSettle(); expect(restore).not.toHaveBeenCalled(); expect(restore.dispose).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(false); });
});
