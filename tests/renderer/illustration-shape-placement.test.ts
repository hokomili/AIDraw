import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createElement, Fragment, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyTransaction, CanvasTransactionSchema, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso,
  type CanvasTransaction, type IllustrationDocument, type VectorLayer,
} from '@aidraw/core';
import { parseIllustrationShapeCoordinates, type IllustrationShapeTool } from '../../src/common/illustration-shape-placement';
import { applyIllustrationSelectionEdit } from '../../src/renderer/illustration-selection-edit';
import { resolveIllustrationVectorLayer } from '../../src/renderer/canvas/illustration-vector-target';
import { useEditorStore } from '../../src/renderer/store';
import type { WorkspaceSnapshot } from '../../src/common/contracts';

const subject = process.env.AIDRAW_ILLUSTRATION_SHAPE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted illustration-shape subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>();
let buttonNode: ts.JsxElement | undefined, dialogNode: ts.JsxSelfClosingElement | undefined, layoutBody: string | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) declarations.set(node.name.text, 'const ' + node.name.text + ' = (' + node.initializer.getText(tree) + ');');
  if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node.getText(tree));
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(tree) === 'button' && node.openingElement.attributes.getText(tree).includes('bindShapePlacementSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(tree) === 'EntryDialog' && node.attributes.getText(tree).includes('shapePlacementOpen.id')) dialogNode = node;
  if (ts.isCallExpression(node) && node.expression.getText(tree) === 'useLayoutEffect' && node.arguments[0]?.getText(tree).includes('shapePlacementOpeningRef')) layoutBody = node.arguments[0].getText(tree);
  ts.forEachChild(node, visit);
}; visit(tree);
const evaluate = (body: string, context: object): any => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const snapshot = (document: IllustrationDocument) => ({ activeDocument: document, activeDocumentId: document.id } as WorkspaceSnapshot);
const shapes: IllustrationShapeTool[] = ['line', 'rectangle', 'ellipse', 'polygon', 'star'];
const cleanup: Array<() => void> = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); vi.unstubAllGlobals(); });
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };

function fixture(tool: IllustrationShapeTool = 'rectangle', overrides: Record<string, any> = {}) {
  const originalState = useEditorStore.getState(), document = createIllustrationDocument('Coordinate shapes'), selection: string[] = [];
  let opening: any, submitting = false, engine = document, responseOrder: 'publication-first' | 'reply-first' = 'publication-first', replyGate: ReturnType<typeof deferred> | undefined, response: 'commit' | 'refuse' | 'throw' = 'commit';
  const results: ReturnType<typeof applyTransaction>[] = [], publishers: Array<() => void> = [], notify = vi.fn();
  useEditorStore.setState({ snapshot: snapshot(document), selectedTool: tool, selectedEntityIds: selection, primaryColor: '#123456', brushSize: 4, opacity: 0.75, canvasAnimation: undefined, notify });
  const publish = () => useEditorStore.setState({ snapshot: snapshot(engine) });
  const submit = vi.fn(async (value: CanvasTransaction) => {
    const transaction = CanvasTransactionSchema.parse(value);
    if (response === 'throw') throw new Error('Unknown apply reply');
    if (response === 'refuse') return { status: 'conflict' as const, message: 'Controlled refusal' };
    const result = applyTransaction(engine, transaction); if (result.document.kind !== 'illustration') throw new Error('Expected illustration');
    engine = result.document; results.push(result);
    if (responseOrder === 'publication-first') publish(); else publishers.push(publish);
    if (replyGate) await replyGate.promise;
    return { status: 'committed' as const };
  });
  vi.stubGlobal('window', { aidraw: { applyTransaction: submit } });
  const sourceRef = { current: undefined as any }, buttonRef = { current: null as any }, openingRef = { current: undefined as any }, pendingRef = { current: undefined as any }, mountedRef = { current: true };
  const base: Record<string, any> = {
    React: { createElement, Fragment }, EntryDialog: 'EntryDialog', document, tool, selectedIds: selection, color: '#123456', brushSize: 4, opacity: 0.75,
    shapePlacementSourceRef: sourceRef, shapePlacementButtonRef: buttonRef, shapePlacementOpeningRef: openingRef, shapePlacementPendingRef: pendingRef, mountedRef,
    selectionNudgePendingRef: { current: undefined }, gestureRef: { current: undefined }, textEditRef: { current: undefined }, textDialogPoint: undefined, pathCommitPendingRef: { current: false }, pathPointsRef: { current: [] },
    setShapePlacementOpen: (next: any) => { opening = next; openingRef.current = next; },
    setShapePlacementSubmitting: (next: boolean) => { submitting = next; },
    setSelectedId: (id: string) => useEditorStore.getState().setSelectedEntity(id),
    useEditorStore, parseIllustrationShapeCoordinates, applyIllustrationSelectionEdit, resolveIllustrationVectorLayer,
    createId: vi.fn(createId), HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso, structuredClone, noPaint: { kind: 'none' }, ...overrides,
  };
  const names = ['solid', 'strokeStyle', 'objectBase', 'gestureToShape', 'shapePlacementSourceLease', 'bindShapePlacementSource', 'shapePlacementDocument', 'closeShapePlacement', 'openShapePlacement', 'shapePlacementError', 'previewShapePlacement', 'createShapePlacement'];
  const makeRoute = () => {
    if (!buttonNode || !dialogNode) return undefined;
    const code = names.map(name => { const entry = declarations.get(name); if (!entry) throw new Error('Missing production declaration ' + name); return entry; }).join('\n');
    return evaluate(code + '\n({' + names.join(',') + '});', { ...base });
  };
  let route = makeRoute();
  const native: any = { isConnected: true, focus: vi.fn() };
  const renderButton = (activeRoute = route): ReactElement<any> | undefined => buttonNode && activeRoute ? evaluate(buttonNode.getText(tree), { ...base, ...activeRoute, shapePlacementOpen: opening, shapePlacementSubmitting: submitting }) : undefined;
  const renderDialog = (): any => dialogNode && route && opening ? evaluate(dialogNode.getText(tree), { ...base, ...route, shapePlacementOpen: opening }).props : undefined;
  let layoutCleanup: (() => void) | undefined;
  if (layoutBody) layoutCleanup = evaluate('(' + layoutBody + ')();', { ...base });
  const button = renderButton();
  if (button) button.props.ref(native);
  const open = (event: any = {}) => { button?.props.onClick({ currentTarget: native, defaultPrevented: false, ...event }); return opening; };
  const replaceRoute = () => { route = makeRoute(); const next = renderButton(); next?.props.ref(native); return { route, button: next }; };
  const unmount = () => { mountedRef.current = false; layoutCleanup?.(); };
  cleanup.push(() => { if (opening && route) route.closeShapePlacement(opening); unmount(); useEditorStore.setState(originalState, true); });
  return {
    document, selection, base, native, button, open, dialog: renderDialog, route: () => route, opening: () => openingRef.current, submitting: () => submitting, pendingRef, mountedRef, submit, results, notify, engine: () => engine,
    state: () => useEditorStore.getState(), set: (next: any) => useEditorStore.setState(next), replaceRoute, unmount,
    response: (value: typeof response) => { response = value; }, order: (value: typeof responseOrder) => { responseOrder = value; },
    gate: () => { replyGate = deferred(); return replyGate; }, publishReplies: () => { while (publishers.length) publishers.shift()!(); },
  };
}
const absent = (f: ReturnType<typeof fixture>) => { expect(f.button).toBeUndefined(); expect(f.open()).toBeUndefined(); expect(f.submit).not.toHaveBeenCalled(); };

describe('illustration shape coordinate parser', () => {
  it.each([
    ['line', '10.5, -20.25; -9.5, 3e1', 10.5, -20.25, 20, 50.25],
    ['rectangle', '10.5, -20.25; -9.5, 3e1', -9.5, -20.25, 20, 50.25],
    ['ellipse', ' 0, 0 ; .5, 2 ', 0, 0, 0.5, 2],
    ['star', '2, 3; 12, 23', 2, 3, 10, 20],
    ['polygon', '+2, -3; -8, -23', -8, -23, 10, 20],
    ['rectangle', '2000000, 0; 1000000, 1', 1000000, 0, 1000000, 1],
    ['line', '-1000000, 0; 0, 0', -1000000, 0, 1000000, 0],
  ] as const)('admits %s %s without rounding', (tool, value, x, y, width, height) => {
    expect(parseIllustrationShapeCoordinates(value, tool)).toMatchObject({ x, y, width, height });
  });
  it.each(['', '0,0', '0,0;1,1;2,2', '0,,0;1,1', '0,0;,1', '0x10,0;20,20', 'Infinity,0;1,1', 'NaN,0;1,1', '1e309,0;1,1', '0,0;0,0', '0,0;0.5,-0.5', '0,0;1000001,0', '-1000001,0;0,0', ' '.repeat(97)])('refuses invalid or unsupported coordinates %j', value => {
    expect(() => parseIllustrationShapeCoordinates(value, 'line')).toThrow();
  });
  it('checks the producer origin for line versus reversed area geometry', () => {
    expect(() => parseIllustrationShapeCoordinates('2000000,0;1000000,1', 'line')).toThrow();
    expect(parseIllustrationShapeCoordinates('2000000,0;1000000,1', 'rectangle')).toMatchObject({ x: 1000000, width: 1000000 });
  });
});

describe('native illustration coordinate action and canonical creation (controlled source, not mounted dispatch)', () => {
  it.each(shapes)('[change] opens, previews and confirms one %s at typed coordinates with Undo', async tool => {
    const f = fixture(tool); expect(Boolean(f.button)).toBe(finalSubject);
    if (!finalSubject) { absent(f); return; }
    const opening = f.open(), dialog = f.dialog();
    expect(opening).toMatchObject({ tool, color: '#123456', brushSize: 4, opacity: 0.75, document: { id: f.document.id, revision: 0 } });
    expect(dialog).toMatchObject({ title: 'Draw ' + tool + ' at coordinates', label: 'Start X, Y; end X, Y', initialValue: '0, 0; 100, 100', maxLength: 96, submitLabel: 'Draw shape', returnFocusRef: f.base.shapePlacementButtonRef });
    const allocated = f.base.createId.mock.calls.length, preview = dialog.preview('10,20;-10,-5');
    expect(text(preview)).toContain('From 10, 20 to -10, -5'); expect(text(preview)).toContain('20 × 25 artboard units'); expect(text(preview)).toContain(opening.layerName);
    expect(f.base.createId).toHaveBeenCalledTimes(allocated); expect(f.submit).not.toHaveBeenCalled(); expect(dialog.validate('10,20;-10,-5')).toBeUndefined();
    await dialog.onSubmit('10,20;-10,-5');
    expect(f.submit).toHaveBeenCalledOnce(); expect(f.results).toHaveLength(1); expect(f.opening()).toBeUndefined(); expect(f.submitting()).toBe(false);
    const transaction = f.submit.mock.calls[0][0]; expect(transaction.expectedDocumentRevision).toBe(0);
    expect(transaction.operations).toHaveLength(1); const operation = transaction.operations[0];
    if (operation.kind !== 'illustration.object.add' || operation.object.type !== 'shape') throw new Error('Expected one shape add');
    const object = operation.object; expect(object).toMatchObject({ shape: tool, layerId: opening.layerId, width: 20, height: 25, transform: { x: tool === 'line' ? 10 : -10, y: tool === 'line' ? 20 : -5, scaleX: tool === 'line' ? -1 : 1, scaleY: tool === 'line' ? -1 : 1 } });
    expect(f.state().selectedEntityIds).toEqual([object.id]);
    expect(f.engine()).toMatchObject({ revision: 1, dirty: true, activity: [expect.objectContaining({ operationCount: 1, actor: HUMAN_ACTOR })] });
    const undone = applyTransaction(f.engine(), f.results[0].inverse).document;
    if (undone.kind !== 'illustration') throw new Error('Expected illustration Undo');
    expect(undone.objects).toEqual({}); expect((undone.layers[opening.layerId] as VectorLayer).objectIds).toEqual([]);
    expect(f.document.objects).toEqual({});
  });

  it.each(['handled', 'detached', 'foreign', 'old-render', 'document', 'revision', 'tool', 'selection', 'color', 'size', 'opacity', 'locked-target', 'gesture', 'text-edit', 'text-dialog', 'path-commit', 'path-draft', 'nudge-pending'] as const)(
    'refuses %s coordinate admission without a canonical request',
    reason => {
      const f = fixture('rectangle', reason === 'text-dialog' ? { textDialogPoint: { x: 0, y: 0 } } : {}); if (!finalSubject) { absent(f); return; }
      const event: any = {};
      if (reason === 'handled') event.defaultPrevented = true;
      if (reason === 'detached') f.native.isConnected = false;
      if (reason === 'foreign') event.currentTarget = { isConnected: true };
      if (reason === 'old-render') f.replaceRoute();
      if (reason === 'document') f.set({ snapshot: snapshot({ ...f.document, id: 'other-document' }) });
      if (reason === 'revision') f.set({ snapshot: snapshot({ ...f.document, revision: 1 }) });
      if (reason === 'tool') f.set({ selectedTool: 'ellipse' });
      if (reason === 'selection') f.set({ selectedEntityIds: ['other-selection'] });
      if (reason === 'color') f.set({ primaryColor: '#abcdef' });
      if (reason === 'size') f.set({ brushSize: 8 });
      if (reason === 'opacity') f.set({ opacity: 0.5 });
      if (reason === 'locked-target') { for (const layer of Object.values(f.document.layers)) layer.locked = true; }
      if (reason === 'gesture') f.base.gestureRef.current = {};
      if (reason === 'text-edit') f.base.textEditRef.current = {};
      if (reason === 'path-commit') f.base.pathCommitPendingRef.current = true;
      if (reason === 'path-draft') f.base.pathPointsRef.current = [{ x: 0, y: 0 }];
      if (reason === 'nudge-pending') f.base.selectionNudgePendingRef.current = {};
      f.open(event); expect(f.opening()).toBeUndefined(); expect(f.submit).not.toHaveBeenCalled();
    },
  );

  it.each(['tool-return', 'color-return', 'size-return', 'opacity-return', 'selection-return', 'revision', 'target'] as const)('retires an observed %s opening without fallback or replay', async reason => {
    const f = fixture(); if (!finalSubject) { absent(f); return; }
    const opening = f.open(), dialog = f.dialog();
    if (reason === 'tool-return') { f.set({ selectedTool: 'ellipse' }); f.set({ selectedTool: 'rectangle' }); }
    if (reason === 'color-return') { f.set({ primaryColor: '#abcdef' }); f.set({ primaryColor: '#123456' }); }
    if (reason === 'size-return') { f.set({ brushSize: 8 }); f.set({ brushSize: 4 }); }
    if (reason === 'opacity-return') { f.set({ opacity: 0.5 }); f.set({ opacity: 0.75 }); }
    if (reason === 'selection-return') { f.set({ selectedEntityIds: ['other'] }); f.set({ selectedEntityIds: f.selection }); }
    if (reason === 'revision') f.set({ snapshot: snapshot({ ...f.document, revision: 1 }) });
    if (reason === 'target') { const changed = structuredClone(f.document); changed.layers[opening.layerId].locked = true; f.set({ snapshot: snapshot(changed) }); }
    expect(opening.retired).toBe(true); expect(dialog.validate('0,0;20,20')).toContain('Reopen');
    await expect(dialog.onSubmit('0,0;20,20')).rejects.toThrow(/Reopen/); expect(f.submit).not.toHaveBeenCalled(); expect(f.opening()).toBe(opening);
  });

  it.each(['refuse', 'throw'] as const)('[change] retains the coordinate opening after %s and permits only an explicit retry', async response => {
    const f = fixture(); if (!finalSubject) { absent(f); return; }
    const opening = f.open(), dialog = f.dialog(); f.response(response);
    await expect(dialog.onSubmit('0,0;20,20')).rejects.toThrow(/could not be confirmed/);
    expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false); expect(f.submitting()).toBe(false); expect(f.submit).toHaveBeenCalledOnce(); expect(f.engine()).toBe(f.document);
    f.response('commit'); await dialog.onSubmit('0,0;20,20'); expect(f.submit).toHaveBeenCalledTimes(2); expect(f.opening()).toBeUndefined(); expect(f.results).toHaveLength(1);
  });

  it.each(['publication-first', 'reply-first'] as const)('[change] owns one coordinate creation with %s delivery', async order => {
    const f = fixture(); if (!finalSubject) { absent(f); return; }
    f.order(order); const opening = f.open(), dialog = f.dialog(), gate = f.gate(), first = dialog.onSubmit('0,0;20,20');
    expect(opening.pending).toBe(true); expect(f.submitting()).toBe(true); expect(f.submit).toHaveBeenCalledOnce();
    await dialog.onSubmit('1,1;30,30'); expect(f.submit).toHaveBeenCalledOnce();
    if (order === 'publication-first') { expect(f.state().snapshot?.activeDocument?.revision).toBe(1); expect(opening.retired).toBe(false); expect(dialog.validate('0,0;20,20')).toBeUndefined(); }
    gate.resolve(); await first; if (order === 'reply-first') f.publishReplies();
    expect(f.results).toHaveLength(1); expect(f.opening()).toBeUndefined(); expect(f.submitting()).toBe(false); expect(f.pendingRef.current).toBeUndefined();
  });

  it.each(['cancel', 'unmount', 'selection'] as const)('[change] retires %s UI ownership while one dispatched request settles', async change => {
    const f = fixture(); if (!finalSubject) { absent(f); return; }
    const opening = f.open(), dialog = f.dialog(), gate = f.gate(), pending = dialog.onSubmit('0,0;20,20');
    if (change === 'cancel') dialog.onClose();
    if (change === 'unmount') f.unmount();
    if (change === 'selection') f.set({ selectedEntityIds: ['another-owner'] });
    gate.resolve(); await pending;
    expect(f.submit).toHaveBeenCalledOnce(); expect(f.results).toHaveLength(1); expect(f.state().selectedEntityIds).not.toEqual([Object.keys(f.engine().objects)[0]]);
    expect(opening.pending).toBe(false); expect(f.pendingRef.current).toBeUndefined(); if (change !== 'unmount') expect(f.submitting()).toBe(false);
  });

  it('rejects an old dialog after a newer opening without closing or submitting it', async () => {
    const f = fixture(); if (!finalSubject) { absent(f); return; }
    const first = f.open(), stale = f.dialog(); stale.onClose(); const second = f.open();
    expect(second).not.toBe(first); stale.onClose(); expect(f.opening()).toBe(second);
    await expect(stale.onSubmit('0,0;20,20')).rejects.toThrow(/Reopen/); expect(f.opening()).toBe(second); expect(f.submit).not.toHaveBeenCalled();
  });
});
