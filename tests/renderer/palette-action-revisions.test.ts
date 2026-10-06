import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { applyTransaction as reduceTransaction, HUMAN_ACTOR, createPixelDocument, replaceAndDeletePaletteIndexOperations, nowIso, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';
import { useEditorStore } from '../../src/renderer/store';
import { applyPaletteSelectionEdit } from '../../src/renderer/palette-selection-action';
import { paletteColorWithRgb } from '../../src/common/palette-color';
import { afterEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function callback(name: string, context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture(committed = true) {
  const document = createPixelDocument('sprite', 'Palette source'); document.revision = 4;
  let published = document;
  const applyTransaction = vi.fn(async () => { if (committed) { published = structuredClone(document); published.revision += 1; } return committed; }); const setColor = vi.fn();
  const context: Record<string, unknown> = { document, applyTransaction, index: 2, storedIndex: 2, structuredClone, paletteColorWithRgb, setColor, useEditorStore: (selector: (state: unknown) => unknown) => selector({ apply: applyTransaction }) };
  Object.assign(context.useEditorStore as object, { getState: () => ({ snapshot: snapshot(published), pixelIndex: context.index, primaryColor: '#654321', selectedTool: 'pencil', apply: context.applyTransaction, notify: vi.fn() }), subscribe: () => () => undefined });
  context.paletteDocumentRef = { get current() { return published; } }; context.paletteAwaitingRevisionRef = { current: undefined };
  context.paletteMountedRef = { current: true }; context.paletteSelectionScopeRef = { current: new AbortController() }; context.paletteActionPendingRef = { current: false }; context.setPaletteActionPending = (value: boolean) => { (context.paletteActionPendingRef as { current: boolean }).current = value; }; context.applyPaletteSelectionEdit = applyPaletteSelectionEdit;
  context.applyPaletteSelection = callback('applyPaletteSelection', context);
  context.apply = callback('apply', context);
  return { context, document, applyTransaction, setColor, update: callback('updateSelectedColor', context) };
}
afterEach(() => { Reflect.deleteProperty(globalThis, 'window'); });
function snapshot(document: PixelDocument): WorkspaceSnapshot {
  return { workspaceRevision: 1, activeDocument: document, activeDocumentId: document.id, documents: [], jobs: [], mcp: { running: true, sessions: [] }, canUndo: false, canRedo: false, agentHistories: [], checkpoints: [] };
}
describe('palette action source revisions', () => {
  it('does not create history for an unchanged RGB value with differently cased alpha', async () => {
    const f = fixture(); f.document.palette[2].color = '#ABCDFF8F'; await f.update('#abcdff'); expect(f.applyTransaction).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('retains alpha in palette RGB edits and the confirmed foreground color', async () => {
    const f = fixture(); f.document.palette[2].color = '#11223380'; await f.update('#abcdef');
    expect(f.applyTransaction.mock.calls[0]).toEqual(['Update palette color', [{ kind: 'pixel.palette.replace', palette: f.document.palette.map((entry, index) => index === 2 ? { ...entry, color: '#abcdef80' } : entry) }], f.document.id, 4]);
    expect(f.setColor).toHaveBeenCalledWith('#abcdef80');
  });

  it.each([300, Number.NaN])('edits the resolved paint color without replacing a retained atlas choice (%s)', async (storedIndex) => {
    const f = fixture(); f.context.index = 1; f.context.storedIndex = storedIndex;
    const host = f.context.useEditorStore as { getState(): Record<string, unknown> }; const getState = host.getState; host.getState = () => ({ ...getState(), pixelIndex: storedIndex });
    await f.update('#abcdef'); expect(f.applyTransaction).toHaveBeenCalledOnce(); expect(f.setColor).toHaveBeenCalledWith('#abcdef'); expect(f.context.storedIndex).toBe(storedIndex);
    expect(f.applyTransaction.mock.calls[0]).toEqual(['Update palette color', [{ kind: 'pixel.palette.replace', palette: f.document.palette.map((entry, index) => index === 1 ? { ...entry, color: '#abcdef' } : entry) }], f.document.id, 4]);
  });
  it('does not replace a newer palette choice with a delayed color reply', async () => {
    const f = fixture(); let resolve!: (value: boolean) => void; f.applyTransaction.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; }));
    const pending = f.update('#abcdef'); f.context.index = 3; resolve(true); await pending; expect(f.setColor).not.toHaveBeenCalled();
  });
  it('does not replace a newer selected index with a delayed reorder reply', async () => {
    const f = fixture(); let resolve!: (value: boolean) => void; f.applyTransaction.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; })); f.context.setIndex = vi.fn();
    const pending = callback('movePaletteEntry', f.context)(1); f.context.index = 5; resolve(true); await pending; expect(f.context.setIndex).not.toHaveBeenCalled();
  });
  it('binds the planned palette replacement to its source document and revision', async () => {
    const f = fixture(); await f.update('#abcdef'); expect(f.applyTransaction).toHaveBeenCalledWith('Update palette color', expect.arrayContaining([expect.objectContaining({ kind: 'pixel.palette.replace' })]), f.document.id, 4);
  });
  it('keeps the brush color after a refused palette edit', async () => {
    const f = fixture(false); await f.update('#abcdef'); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('preserves a newer canonical palette instead of overwriting its other color', async () => {
    const f = fixture(); const palette = structuredClone(f.document.palette); palette[3].color = '#112233';
    const transaction: CanvasTransaction = { id: 'newer', clientOperationId: 'newer', actor: HUMAN_ACTOR, documentId: f.document.id, expectedDocumentRevision: 4, label: 'Newer palette', createdAt: nowIso(), operations: [{ kind: 'pixel.palette.replace', palette }] };
    let live = reduceTransaction(f.document, transaction).document as PixelDocument; const before = structuredClone(live);
    const applyTransaction = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (request) => { try { live = reduceTransaction(live, request).document as PixelDocument; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Document changed' }; } });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } }); useEditorStore.setState({ snapshot: snapshot(live), primaryColor: '#654321', pixelIndex: 2 });
    f.context.useEditorStore = useEditorStore; f.context.applyTransaction = useEditorStore.getState().apply; f.context.setColor = useEditorStore.getState().setColor; await f.update('#abcdef');
    expect(applyTransaction).not.toHaveBeenCalled(); expect(live).toEqual(before); expect(useEditorStore.getState().primaryColor).toBe('#654321');
  });
  it('does not dispatch an old palette callback into another active document', async () => {
    const f = fixture(); const other = createPixelDocument('sprite', 'Other'); const applyTransaction = vi.fn();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { aidraw: { applyTransaction }, setTimeout: vi.fn() } }); useEditorStore.setState({ snapshot: snapshot(other) });
    f.context.useEditorStore = useEditorStore; f.context.applyTransaction = useEditorStore.getState().apply; await f.update('#abcdef'); expect(applyTransaction).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('retains ordinary confirmed color behavior and transparent index zero', async () => {
    const f = fixture(); await f.update('#abcdef'); expect(f.setColor).toHaveBeenCalledWith('#abcdef');
    const transparent = fixture(); transparent.context.index = 0; transparent.context.storedIndex = 0; await transparent.update('#123456'); expect(transparent.applyTransaction.mock.calls[0]).toEqual(['Update palette color', [expect.objectContaining({ palette: expect.arrayContaining([expect.objectContaining({ id: 'transparent', color: '#12345600' })]) })], transparent.document.id, 4]);
  });
  it('uses the same source guard for reorder actions', async () => {
    const f = fixture(); f.context.setIndex = vi.fn(); await callback('movePaletteEntry', f.context)(1);
    expect(f.applyTransaction).toHaveBeenCalledWith('Reorder palette color', expect.arrayContaining([expect.objectContaining({ kind: 'pixel.palette.reorder' })]), f.document.id, 4);
  });
});


function commitPaletteSource(context: Record<string, unknown>) {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.arguments[0]?.getText(parsed).includes('paletteDocumentRef.current = document')) expression = node.arguments[0].getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  if (expression) runInNewContext(ts.transpileModule('(' + expression + ')()', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}

const moveCleanups: (() => void)[] = [];
afterEach(() => { moveCleanups.splice(0).forEach(cleanup => cleanup()); });
function moveFixture() {
  type Host = Parameters<typeof applyPaletteSelectionEdit>[0]; type State = ReturnType<Host['getState']>;
  const document = createPixelDocument('sprite', 'Controlled move source'); document.revision = 4;
  const releases: ((value: boolean) => void)[] = [], listeners = new Set<(state: State) => void>(); const scope = new AbortController(); const busy = { current: false };
  const apply = vi.fn<State['apply']>(() => new Promise<boolean>(resolve => releases.push(resolve)));
  const state: State = { snapshot: snapshot(document), pixelIndex: 2, primaryColor: '#123456', selectedTool: 'pencil', apply, notify: vi.fn() };
  const emit = () => listeners.forEach(listener => listener(state));
  const setPending = vi.fn((value: boolean) => { busy.current = value; }), setIndex = vi.fn((index: number) => { state.pixelIndex = index; emit(); });
  const context: Record<string, any> = { document, index: 2, storedIndex: 2, applyPaletteSelectionEdit, paletteMountedRef: { current: true }, paletteSelectionScopeRef: { current: scope }, paletteActionPendingRef: busy, setPaletteActionPending: setPending, paletteDocumentRef: { current: document }, paletteAwaitingRevisionRef: { current: undefined }, setIndex, useEditorStore: { getState: () => state, subscribe: (listener: (state: State) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } } };
  context.paletteAppendRevisionRef = context.paletteAwaitingRevisionRef; // Baseline layout used the earlier private ref name.
  context.applyPaletteSelection = callback('applyPaletteSelection', context); const move = callback('movePaletteEntry', context);
  const retire = () => { context.paletteMountedRef.current = false; scope.abort(); }; moveCleanups.push(() => { retire(); releases.forEach(release => release(false)); });
  return { context, document, state, apply, move, busy, setPending, setIndex, retire, reply: (value: boolean) => releases.at(-1)!(value), publish: () => { const adopted = structuredClone(document); adopted.revision += 1; state.snapshot = snapshot(adopted); commitPaletteSource({ ...context, document: adopted }); emit(); } };
}
const moveFlush = async () => { for (let index = 0; index < 6; index++) await Promise.resolve(); };
describe('palette reorder request lane', () => {
  it('serializes both directions synchronously before the first reply', async () => {
    const f = moveFixture(); const first = f.move(-1); f.move(-1); f.move(1); expect(f.apply).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); f.reply(false); await first; expect(f.busy.current).toBe(false); expect(f.setIndex).not.toHaveBeenCalled();
  });
  it('holds both directions after an early success reply until source adoption', async () => {
    const f = moveFixture(); const first = f.move(-1); f.reply(true); await moveFlush(); expect(f.busy.current).toBe(true); f.move(1); expect(f.apply).toHaveBeenCalledOnce(); f.publish(); await first; expect(f.busy.current).toBe(false); expect(f.setIndex).toHaveBeenCalledExactlyOnceWith(1);
  });
  it('clears a retired waiting lane without writing component state or following selection', async () => {
    const f = moveFixture(); const first = f.move(-1); f.reply(true); await moveFlush(); expect(f.busy.current).toBe(true); f.retire(); await first; expect(f.busy.current).toBe(false); expect(f.setPending).toHaveBeenCalledExactlyOnceWith(true); expect(f.setIndex).not.toHaveBeenCalled(); f.move(1); expect(f.apply).toHaveBeenCalledOnce();
  });
  it('permits only a deliberate retry after a refused move', async () => {
    const f = moveFixture(); const first = f.move(-1); expect(f.busy.current).toBe(true); f.reply(false); await first; expect(f.busy.current).toBe(false); const retry = f.move(1); expect(f.apply).toHaveBeenCalledTimes(2); f.reply(false); await retry; expect(f.busy.current).toBe(false); expect(f.setIndex).not.toHaveBeenCalled();
  });
});


describe('unused palette Delete request lane', () => {
  const deletion = () => { const f = moveFixture(); Object.assign(f.context, { selectedUsage: 0, customOverride: false }); return { ...f, remove: callback('deletePaletteEntry', f.context) }; };
  it('admits one Delete while repeated removal and a move wait', async () => {
    const f = deletion(); const first = f.remove(); f.remove(); f.move(1); expect(f.apply).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); f.reply(false); await first; expect(f.busy.current).toBe(false);
  });
  it('holds Delete after an early reply until the source-adopted selection settles', async () => {
    const f = deletion(); const first = f.remove(); f.reply(true); await moveFlush(); expect(f.busy.current).toBe(true); f.remove(); expect(f.apply).toHaveBeenCalledOnce(); f.publish(); await first; expect(f.busy.current).toBe(false); expect(f.setIndex).toHaveBeenCalledExactlyOnceWith(2);
  });
  it('clears retired waiting Delete without following selection or writing panel state', async () => {
    const f = deletion(); const first = f.remove(); f.reply(true); await moveFlush(); expect(f.busy.current).toBe(true); f.retire(); await first; expect(f.busy.current).toBe(false); expect(f.setPending).toHaveBeenCalledExactlyOnceWith(true); expect(f.setIndex).not.toHaveBeenCalled(); f.remove(); expect(f.apply).toHaveBeenCalledOnce();
  });
  it('keeps a confirmed Delete pending after a later choice retires its UI follow-up', async () => {
    const f = deletion(); const first = f.remove(); f.setIndex(1); f.setIndex.mockClear(); f.reply(true); await first; expect(f.busy.current).toBe(true); f.remove(); expect(f.apply).toHaveBeenCalledOnce(); f.publish(); expect(f.busy.current).toBe(false); expect(f.state.pixelIndex).toBe(1); expect(f.setIndex).not.toHaveBeenCalled();
  });
  it('refuses an old Delete callback after a newer source is committed', () => {
    const f = deletion(); f.publish(); f.remove(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('retains the exact atomic unused-removal plan and deliberate refused retry', async () => {
    const f = deletion(); const ids = f.document.palette.map(row => row.id); ids.push(ids.splice(2, 1)[0]); const first = f.remove(); expect(f.apply).toHaveBeenCalledExactlyOnceWith('Delete unused palette color', [{ kind: 'pixel.palette.reorder', entryIds: ids, expectedRevision: 4 }, { kind: 'pixel.palette-cycles.replace', cycles: [] }, { kind: 'pixel.palette.replace', palette: f.document.palette.filter((_row, index) => index !== 2) }], f.document.id, 4); f.reply(false); await first; expect(f.apply).toHaveBeenCalledOnce(); const retry = f.remove(); expect(f.apply).toHaveBeenCalledTimes(2); f.reply(false); await retry; expect(f.setIndex).not.toHaveBeenCalled();
  });
});


describe('palette move source admission after later choices', () => {
  it.each([[-1, 'before-reply'], [-1, 'after-reply'], [1, 'before-reply'], [1, 'after-reply']] as const)('holds confirmed move %i through source adoption after a choice %s', async (direction, order) => {
    const f = moveFixture(); Object.assign(f.context, { applyTransaction: f.apply, createId: () => 'color-admission-test' }); f.context.apply = callback('apply', f.context); const add = callback('addPaletteEntry', f.context);
    const first = f.move(direction); if (order === 'after-reply') { f.reply(true); await moveFlush(); } f.setIndex(direction === -1 ? 3 : 1); f.setIndex.mockClear(); if (order === 'before-reply') f.reply(true); await first; expect(f.busy.current).toBe(true); add(); expect(f.apply).toHaveBeenCalledOnce(); f.publish(); expect(f.busy.current).toBe(false); expect(f.setIndex).not.toHaveBeenCalled(); expect(f.state.pixelIndex).toBe(direction === -1 ? 3 : 1);
    const current: Record<string, unknown> = { ...f.context, document: f.state.snapshot!.activeDocument }; current.apply = callback('apply', current); const next = callback('addPaletteEntry', current)(); expect(f.apply).toHaveBeenCalledTimes(2); expect(f.apply.mock.calls[1][2]).toBe(f.document.id); expect(f.apply.mock.calls[1][3]).toBe(5); f.reply(false); await next; expect(f.busy.current).toBe(false);
  });
  it('refuses a retained move callback after a newer committed source', () => {
    const f = moveFixture(); f.publish(); f.move(-1); expect(f.apply).not.toHaveBeenCalled();
  });
});


describe('palette Replace and delete request lane', () => {
  const replacement = () => { const f = moveFixture(); const setReplacementIndex = vi.fn(); Object.assign(f.context, { replacementIndex: 0, replaceAndDeletePaletteIndexOperations, setReplacementIndex, notify: vi.fn(), selectedUsage: 0, customOverride: false, applyTransaction: f.apply, createId: () => 'color-replace-test' }); f.context.apply = callback('apply', f.context); return { ...f, setReplacementIndex, replace: callback('replaceAndDeletePaletteEntry', f.context), add: callback('addPaletteEntry', f.context), remove: callback('deletePaletteEntry', f.context) }; };
  it('admits one replacement while repeated replacement and other palette actions wait', async () => {
    const f = replacement(); const first = f.replace(); f.replace(); f.add(); f.move(1); f.remove(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); f.reply(false); await first; expect(f.busy.current).toBe(false); expect(f.setIndex).not.toHaveBeenCalled(); expect(f.setReplacementIndex).not.toHaveBeenCalled();
  });
  it.each(['reply-first', 'publication-first'])('holds replacement until both source adoption and reply (%s)', async order => {
    const f = replacement(); const first = f.replace(); if (order === 'reply-first') { f.reply(true); await moveFlush(); } else f.publish(); expect(f.busy.current).toBe(true); f.replace(); expect(f.apply).toHaveBeenCalledOnce(); if (order === 'reply-first') f.publish(); else f.reply(true); await first; expect(f.busy.current).toBe(false); expect(f.setIndex).toHaveBeenCalledExactlyOnceWith(0); expect(f.setReplacementIndex).toHaveBeenCalledExactlyOnceWith(0);
  });
  it.each(['before-reply', 'after-reply'])('retains confirmed source admission after a later paint choice (%s)', async order => {
    const f = replacement(); const first = f.replace(); if (order === 'after-reply') { f.reply(true); await moveFlush(); } f.setIndex(1); f.setIndex.mockClear(); if (order === 'before-reply') f.reply(true); await first; expect(f.busy.current).toBe(true); f.add(); expect(f.apply).toHaveBeenCalledOnce(); f.publish(); expect(f.busy.current).toBe(false); expect(f.state.pixelIndex).toBe(1); expect(f.setIndex).not.toHaveBeenCalled(); expect(f.setReplacementIndex).not.toHaveBeenCalled();
  });
  it('refuses a retained replacement callback after a newer source', () => { const f = replacement(); f.publish(); f.replace(); expect(f.apply).not.toHaveBeenCalled(); });
  it('preserves the canonical replacement plan and permits only deliberate refused retry', async () => {
    const f = replacement(); const first = f.replace(); expect(f.apply).toHaveBeenCalledExactlyOnceWith('Replace and delete palette color', replaceAndDeletePaletteIndexOperations(f.document, 2, 0), f.document.id, 4); f.reply(false); await first; expect(f.apply).toHaveBeenCalledOnce(); const retry = f.replace(); expect(f.apply).toHaveBeenCalledTimes(2); f.reply(false); await retry; expect(f.busy.current).toBe(false); expect(f.setIndex).not.toHaveBeenCalled(); expect(f.setReplacementIndex).not.toHaveBeenCalled();
  });
  it('retires a source-waiting replacement without following selection or writing panel state', async () => {
    const f = replacement(); const first = f.replace(); f.reply(true); await moveFlush(); expect(f.busy.current).toBe(true); f.retire(); await first; expect(f.busy.current).toBe(false); expect(f.setPending).toHaveBeenCalledExactlyOnceWith(true); expect(f.setIndex).not.toHaveBeenCalled(); expect(f.setReplacementIndex).not.toHaveBeenCalled(); f.replace(); expect(f.apply).toHaveBeenCalledOnce();
  });
  it.each(['add', 'move', 'remove'] as const)('refuses replacement while %s owns admission', async action => {
    const f = replacement(); const first = action === 'move' ? f.move(-1) : f[action](); f.replace(); expect(f.apply).toHaveBeenCalledOnce(); f.reply(false); await first; expect(f.busy.current).toBe(false);
  });
});


function paletteChoiceBinding(context: Record<string, any>) {
  let expression = ''; const visit = (node: ts.Node) => { if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(parsed) === 'PaletteControls') { const attribute = node.attributes.properties.find((value) => ts.isJsxAttribute(value) && value.name.getText(parsed) === 'onReplacementChange') as ts.JsxAttribute; expression = (attribute.initializer as ts.JsxExpression).expression!.getText(parsed); } ts.forEachChild(node, visit); }; visit(panel);
  if (!expression) throw new Error('Palette replacement choice binding was not found');
  if (expression === 'setReplacementIndex') return context.setReplacementIndex as (index: number) => void;
  return callback(expression, context) as (index: number) => void;
}
describe('palette replacement target source admission', () => {
  const targetFixture = () => { const f = moveFixture(), setReplacementIndex = vi.fn(); Object.assign(f.context, { replacementIndex: 3, setReplacementIndex, replaceAndDeletePaletteIndexOperations, selectedUsage: 0, customOverride: false, applyTransaction: f.apply, createId: () => 'target-color-test', notify: vi.fn() }); f.context.apply = callback('apply', f.context); return { ...f, setReplacementIndex, choose: paletteChoiceBinding(f.context), add: callback('addPaletteEntry', f.context), remove: callback('deletePaletteEntry', f.context), replace: callback('replaceAndDeletePaletteEntry', f.context) }; };
  it.each(['add', 'move', 'remove', 'replace'] as const)('holds target choice synchronously while %s owns palette admission', async action => {
    const f = targetFixture(); const first = action === 'move' ? f.move(-1) : f[action](); f.choose(1); expect(f.setReplacementIndex).not.toHaveBeenCalled(); f.reply(false); await first; f.choose(1); expect(f.setReplacementIndex).toHaveBeenCalledExactlyOnceWith(1); expect(f.apply).toHaveBeenCalledOnce();
  });
  it('refuses a retained target choice after source adoption', () => { const f = targetFixture(); f.publish(); f.choose(1); expect(f.setReplacementIndex).not.toHaveBeenCalled(); });
  it('refuses a retained target choice after paint selection changes', () => { const f = targetFixture(); f.setIndex(1); f.choose(3); expect(f.setReplacementIndex).not.toHaveBeenCalled(); });
  it('retires target choice on panel cleanup', () => { const f = targetFixture(); f.retire(); f.choose(1); expect(f.setReplacementIndex).not.toHaveBeenCalled(); });
  it.each([-1, 2, 'past-end', Number.NaN])('refuses a target outside the current other-color options (%s)', index => { const f = targetFixture(); f.choose(typeof index === 'string' ? f.document.palette.length : index); expect(f.setReplacementIndex).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('preserves ordinary target draft changes without document history', () => { const f = targetFixture(); [0, 1, 3].forEach(index => f.choose(index)); expect(f.setReplacementIndex.mock.calls).toEqual([[0], [1], [3]]); expect(f.apply).not.toHaveBeenCalled(); });
  it.each([300, Number.NaN])('permits current resolved palette choice while preserving retained atlas index %s', stored => { const f = targetFixture(); f.state.pixelIndex = stored; f.context.storedIndex = stored; f.context.index = 1; paletteChoiceBinding(f.context)(3); expect(f.setReplacementIndex).toHaveBeenCalledExactlyOnceWith(3); expect(f.state.pixelIndex).toBe(stored); expect(f.apply).not.toHaveBeenCalled(); });
});


describe('palette RGB request admission', () => {
  const rgbFixture = () => { const f = moveFixture(), setColor = vi.fn(); f.document.palette[2].color = '#11223380'; Object.assign(f.context, { setColor, structuredClone, paletteColorWithRgb, replacementIndex: 3, setReplacementIndex: vi.fn(), replaceAndDeletePaletteIndexOperations, selectedUsage: 0, customOverride: false, notify: vi.fn(), applyTransaction: f.apply, createId: () => 'rgb-color-test' }); f.context.apply = callback('apply', f.context); return { ...f, setColor, rgb: callback('updateSelectedColor', f.context), add: callback('addPaletteEntry', f.context), remove: callback('deletePaletteEntry', f.context), replace: callback('replaceAndDeletePaletteEntry', f.context) }; };
  it('admits one RGB edit while repeated RGB and other palette actions wait', async () => {
    const f = rgbFixture(); const first = f.rgb('#abcdef'); f.rgb('#654321'); f.add(); f.move(-1); f.remove(); f.replace(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); f.reply(false); await first; expect(f.busy.current).toBe(false); expect(f.setColor).not.toHaveBeenCalled();
  });
  it.each(['reply-first', 'publication-first'])('holds RGB until reply and source adoption (%s)', async order => {
    const f = rgbFixture(); const first = f.rgb('#abcdef'); if (order === 'reply-first') { f.reply(true); await moveFlush(); } else f.publish(); expect(f.busy.current).toBe(true); f.rgb('#654321'); expect(f.apply).toHaveBeenCalledOnce(); if (order === 'reply-first') f.publish(); else f.reply(true); await first; expect(f.busy.current).toBe(false); expect(f.setColor).toHaveBeenCalledExactlyOnceWith('#abcdef80');
  });
  it.each(['before-reply', 'after-reply'])('retains confirmed RGB source admission after a later paint choice (%s)', async order => {
    const f = rgbFixture(); const first = f.rgb('#abcdef'); if (order === 'after-reply') { f.reply(true); await moveFlush(); } f.setIndex(1); if (order === 'before-reply') f.reply(true); await first; expect(f.busy.current).toBe(true); f.add(); expect(f.apply).toHaveBeenCalledOnce(); f.publish(); expect(f.busy.current).toBe(false); expect(f.state.pixelIndex).toBe(1); expect(f.setColor).not.toHaveBeenCalled();
  });
  it('refuses a retained RGB callback after source adoption', () => { const f = rgbFixture(); f.publish(); f.rgb('#abcdef'); expect(f.apply).not.toHaveBeenCalled(); });
  it('retires waiting RGB without foreground follow-up or panel state writes', async () => { const f = rgbFixture(); const first = f.rgb('#abcdef'); f.reply(true); await moveFlush(); expect(f.busy.current).toBe(true); f.retire(); await first; expect(f.busy.current).toBe(false); expect(f.setColor).not.toHaveBeenCalled(); expect(f.setPending).toHaveBeenCalledExactlyOnceWith(true); f.rgb('#654321'); expect(f.apply).toHaveBeenCalledOnce(); });
  it('retains exact RGB/alpha requests and only a deliberate refused retry', async () => { const f = rgbFixture(); const first = f.rgb('#abcdef'); expect(f.apply).toHaveBeenCalledExactlyOnceWith('Update palette color', [{ kind: 'pixel.palette.replace', palette: f.document.palette.map((entry, index) => index === 2 ? { ...entry, color: '#abcdef80' } : entry) }], f.document.id, 4); f.reply(false); await first; expect(f.apply).toHaveBeenCalledOnce(); const retry = f.rgb('#abcdef'); expect(f.apply).toHaveBeenCalledTimes(2); f.reply(false); await retry; expect(f.setColor).not.toHaveBeenCalled(); });
  it('keeps unchanged RGB outside pending admission and history', async () => { const f = rgbFixture(); await f.rgb('#112233'); expect(f.apply).not.toHaveBeenCalled(); expect(f.setPending).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled(); });
  it.each(['add', 'move', 'remove', 'replace'] as const)('refuses RGB while %s owns admission', async action => { const f = rgbFixture(); const first = action === 'move' ? f.move(-1) : f[action](); f.rgb('#abcdef'); expect(f.apply).toHaveBeenCalledOnce(); f.reply(false); await first; expect(f.busy.current).toBe(false); });
});


function conversionFixture(field: 'dithering' | 'alphaThreshold') {
  const f = moveFixture(); Object.assign(f.context, { applyTransaction: f.apply, notify: f.state.notify }); f.context.apply = callback('apply', f.context);
  let expression = '', reference = ''; const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ['select', 'input'].includes(node.tagName.getText(parsed))) {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      if (attributes.some(entry => entry.name.getText(parsed) === 'value' && entry.initializer?.getText(parsed).includes('document.conversionDefaults.' + field))) {
        const change = attributes.find(entry => entry.name.getText(parsed) === 'onChange')!; expression = (change.initializer as ts.JsxExpression).expression!.getText(parsed);
        const ref = attributes.find(entry => entry.name.getText(parsed) === 'ref'); if (ref) reference = (ref.initializer as ts.JsxExpression).expression!.getText(parsed);
      }
    }
    ts.forEachChild(node, visit);
  }; visit(panel); if (!expression) throw new Error('Missing conversion field ' + field);
  if (expression.includes('updateConversionDefaults')) f.context.updateConversionDefaults = callback('updateConversionDefaults', f.context);
  const source = { isConnected: true, value: '', disabled: false };
  Object.assign(f.context, { conversionFieldSourcesRef: { current: {} }, conversionFieldLease: {} });
  if (reference) {
    f.context.bindConversionField = callback('bindConversionField', f.context);
    f.context.ownsConversionField = callback('ownsConversionField', f.context);
    const bind = runInNewContext(ts.transpileModule('(' + reference + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { ...f.context });
    bind(source);
  }
  const action = runInNewContext(ts.transpileModule('(' + expression + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { ...f.context });
  return { ...f, change: (value = field === 'dithering' ? 'bayer-4x4' : '60') => { source.value = value; return action({ currentTarget: source, target: source }); } };
}
describe('palette conversion shared admission', () => {
  for (const field of ['dithering', 'alphaThreshold'] as const) {
    it(`${field} refuses incoming palette admission`, () => { const f = conversionFixture(field); f.busy.current = true; f.change(); expect(f.apply).not.toHaveBeenCalled(); });
    it(`${field} admits one change before controls repaint`, () => { const f = conversionFixture(field); f.change(); f.change(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.busy.current).toBe(true); });
    it(`${field} holds confirmed admission until source adoption`, async () => { const f = conversionFixture(field); f.change(); f.reply(true); await moveFlush(); expect(f.busy.current).toBe(true); f.change(); expect(f.apply).toHaveBeenCalledOnce(); f.publish(); expect(f.busy.current).toBe(false); });
    it(`${field} holds source-first admission until its reply`, async () => { const f = conversionFixture(field); f.change(); f.publish(); expect(f.busy.current).toBe(true); f.reply(true); await moveFlush(); expect(f.busy.current).toBe(false); });
    it.each(['different props', 'newer live revision', 'inactive document', 'unmount'])(`${field} refuses %s source`, condition => { const f = conversionFixture(field); if (condition === 'different props') f.context.paletteDocumentRef.current = structuredClone(f.document); if (condition === 'newer live revision') f.state.snapshot = snapshot({ ...f.document, revision: 5 }); if (condition === 'inactive document') f.state.snapshot = snapshot(createPixelDocument('sprite')); if (condition === 'unmount') f.retire(); f.change(); expect(f.apply).not.toHaveBeenCalled(); });
    it(`${field} permits only deliberate retry after refusal`, async () => { const f = conversionFixture(field); f.change(); expect(f.busy.current).toBe(true); f.reply(false); await moveFlush(); expect(f.busy.current).toBe(false); f.change(); expect(f.apply).toHaveBeenCalledTimes(2); f.reply(false); await moveFlush(); expect(f.busy.current).toBe(false); });
    it(`${field} retires completion without writing component state`, async () => { const f = conversionFixture(field); f.change(); f.retire(); f.reply(true); await moveFlush(); expect(f.setPending).toHaveBeenCalledExactlyOnceWith(true); expect(f.busy.current).toBe(false); });
    it(`${field} preserves every other conversion setting and exact source header`, async () => { const f = conversionFixture(field); if (field === 'dithering') f.document.conversionDefaults.alphaThreshold = 0.77; else f.document.conversionDefaults.dithering = 'floyd-steinberg'; f.change(); expect(f.apply.mock.calls[0]).toEqual([field === 'dithering' ? 'Change pixel conversion' : 'Change alpha threshold', [{ kind: 'pixel.conversion.replace', conversionDefaults: { ...f.document.conversionDefaults, [field]: field === 'dithering' ? 'bayer-4x4' : 0.6 } }], f.document.id, 4]); f.reply(false); await moveFlush(); expect(f.state.pixelIndex).toBe(2); expect(f.state.primaryColor).toBe('#123456'); expect(f.setIndex).not.toHaveBeenCalled(); });
    it(`${field} leaves an unchanged setting outside admission and history`, () => { const f = conversionFixture(field); f.change(field === 'dithering' ? 'none' : '50'); expect(f.apply).not.toHaveBeenCalled(); expect(f.setPending).not.toHaveBeenCalled(); });
  }
});
