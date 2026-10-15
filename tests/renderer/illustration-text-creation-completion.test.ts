import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement, type ReactElement } from 'react';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import {
  applyTransaction, CanvasTransactionSchema, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso,
  type CanvasOperation, type IllustrationDocument, type PointSample, type VectorLayer,
} from '@aidraw/core';
import { resolveIllustrationVectorLayer } from '../../src/renderer/canvas/illustration-vector-target';

const subject = process.env.AIDRAW_TEXT_CREATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted text-creation subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function evaluate(expression: string, context: Record<string, unknown>): unknown {
  const code = ts.transpileModule('const extracted = (' + expression + ');', {
    compilerOptions: { target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return runInNewContext('(() => { ' + code + '; return extracted; })()', context);
}
function production(name: string, context: Record<string, unknown>): (...args: unknown[]) => unknown {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) expression = node.initializer.getText(tree);
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(tree);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  if (!expression) throw new Error('Missing production function ' + name);
  return evaluate(expression, context) as (...args: unknown[]) => unknown;
}
let textDialog: string | undefined;
const locateDialog = (node: ts.Node) => {
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(tree) === 'EntryDialog'
    && node.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === 'title'
      && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'Add illustration text')) textDialog = node.getText(tree);
  ts.forEachChild(node, locateDialog);
};
locateDialog(tree);
if (!textDialog) throw new Error('Missing actual illustration text dialog binding');
type Dialog = { title: string; initialValue: string; onSubmit: (value: string) => Promise<void>; onClose: () => void };
type Pending = { label: string; operations: CanvasOperation[]; resolve: (accepted: boolean) => void; reject: (reason: Error) => void };
const point = (x = 10, y = 20): PointSample => ({ x, y, pressure: 0.5, time: 0 });
function fixture() {
  const document = createIllustrationDocument('Text creation completion');
  const state = { snapshot: { activeDocument: document }, selectedTool: 'text', selectedEntityIds: [] as string[], canvasAnimation: undefined };
  const current = { point: undefined as PointSample | undefined };
  const pending: Pending[] = [];
  const setTextDialogPoint = vi.fn((next: PointSample | undefined | ((previous: PointSample | undefined) => PointSample | undefined)) => {
    current.point = typeof next === 'function' ? next(current.point) : next;
  });
  const apply = vi.fn((label: string, operations: CanvasOperation[]) => new Promise<boolean>((resolve, reject) => {
    pending.push({ label, operations, resolve, reject });
  }));
  const canvas = { isConnected: true, focus: vi.fn(), setPointerCapture: vi.fn() };
  const context: Record<string, unknown> = {
    document, tool: 'text', selectedIds: state.selectedEntityIds, color: '#123456', brushSize: 4, opacity: 0.75,
    canvasRef: { current: canvas }, mountedRef: { current: true }, setTextDialogPoint, apply,
    useEditorStore: { getState: () => state }, resolveIllustrationVectorLayer, createId, nowIso, HUMAN_ACTOR, IDENTITY_TRANSFORM, structuredClone,
  };
  context.objectBase = production('objectBase', context);
  const open = (next: PointSample) => {
    context.toWorld = () => next;
    production('onPointerDown', context)({ currentTarget: canvas, button: 0, buttons: 1, pointerId: 1, defaultPrevented: false });
    expect(current.point).toBe(next);
  };
  const dialog = (): Dialog => {
    if (!current.point) throw new Error('No current text opening');
    const openingContext = { ...context, textDialogPoint: current.point };
    const element = evaluate(textDialog!, {
      ...openingContext, React: { createElement }, EntryDialog: 'entry-dialog',
      addTextAtPoint: production('addTextAtPoint', openingContext),
    }) as ReactElement<Dialog>;
    return element.props;
  };
  const submitWithoutDialog = (value: string) => production('addTextAtPoint', { ...context, textDialogPoint: current.point })(value) as Promise<void>;
  return { document, state, current, pending, context, canvas, apply, setTextDialogPoint, open, dialog, submitWithoutDialog };
}

describe('illustration text creation completion ownership (actual source bindings, controlled state and replies)', () => {
  it.each([
    ['different coordinates', point(80, 90)], ['identical coordinates', point()],
    ['negative coordinates', point(-30, -40)], ['origin', point(0, 0)],
  ] as const)('[change] retains a successor at %s when an older accepted reply arrives', async (_label, successor) => {
    const f = fixture(); f.open(point()); const first = f.dialog(), submission = first.onSubmit('First caption');
    first.onClose(); expect(f.current.point).toBeUndefined(); f.open(successor);
    const newer = f.dialog();
    f.pending[0].resolve(true); await submission;
    expect(f.current.point).toBe(finalSubject ? successor : undefined);
    expect(newer.title).toBe('Add illustration text'); expect(f.apply).toHaveBeenCalledOnce();
  });

  it.each([false, true])('[change] keeps the newer pending dialog until its own accepted=%s reply', async accepted => {
    const f = fixture(); f.open(point()); const first = f.dialog(), earlier = first.onSubmit('Earlier');
    first.onClose(); const successor = point(40, 50); f.open(successor); const later = f.dialog().onSubmit('Later');
    expect(f.apply).toHaveBeenCalledTimes(2);
    f.pending[0].resolve(true); await earlier;
    expect(f.current.point).toBe(finalSubject ? successor : undefined);
    f.pending[1].resolve(accepted); await later;
    expect(f.current.point).toBe(accepted ? undefined : finalSubject ? successor : undefined);
  });

  it('[change] retains a refused newer submission after the older success arrives last', async () => {
    const f = fixture(); f.open(point()); const first = f.dialog(), earlier = first.onSubmit('Earlier');
    first.onClose(); const successor = point(40, 50); f.open(successor); const later = f.dialog().onSubmit('Later');
    f.pending[1].resolve(false); await later; expect(f.current.point).toBe(successor);
    f.pending[0].resolve(true); await earlier; expect(f.current.point).toBe(finalSubject ? successor : undefined);
  });

  it('does not resurrect an already accepted successor when the older reply arrives last', async () => {
    const f = fixture(); f.open(point()); const first = f.dialog(), earlier = first.onSubmit('Earlier');
    first.onClose(); f.open(point(40, 50)); const later = f.dialog().onSubmit('Later');
    f.pending[1].resolve(true); await later; expect(f.current.point).toBeUndefined();
    f.pending[0].resolve(true); await earlier; expect(f.current.point).toBeUndefined(); expect(f.apply).toHaveBeenCalledTimes(2);
  });

  it('closes the submitting dialog on its own accepted reply', async () => {
    const f = fixture(), own = point(); f.open(own); const submission = f.dialog().onSubmit('Caption');
    expect(f.current.point).toBe(own); f.pending[0].resolve(true); await submission; expect(f.current.point).toBeUndefined();
    expect(f.apply).toHaveBeenCalledOnce();
  });

  it('keeps an explicitly closed dialog closed after accepted completion', async () => {
    const f = fixture(); f.open(point()); const dialog = f.dialog(), submission = dialog.onSubmit('Caption');
    dialog.onClose(); f.pending[0].resolve(true); await submission; expect(f.current.point).toBeUndefined(); expect(f.apply).toHaveBeenCalledOnce();
  });

  it.each([
    ['refusal', false], ['refusal', true], ['rejection', false], ['rejection', true],
  ] as const)('preserves the draft after %s with successor=%s', async (outcome, replace) => {
    const f = fixture(), original = point(); f.open(original); const dialog = f.dialog(), submission = dialog.onSubmit('Caption');
    const settlement = submission.catch(() => undefined), newer = point(50, 60);
    if (replace) { dialog.onClose(); f.open(newer); }
    if (outcome === 'rejection') f.pending[0].reject(new Error('Controlled lost reply')); else f.pending[0].resolve(false);
    await settlement; expect(f.current.point).toBe(replace ? newer : original); expect(f.apply).toHaveBeenCalledOnce();
  });

  it.each(['missing-point', 'blank', 'unmounted', 'foreign-document', 'protected-layer'] as const)('retains existing %s creation refusal', async reason => {
    const f = fixture();
    if (reason !== 'missing-point') f.open(point());
    const before = f.current.point;
    if (reason === 'unmounted') (f.context.mountedRef as { current: boolean }).current = false;
    if (reason === 'foreign-document') f.state.snapshot.activeDocument = { ...f.document, id: 'foreign-document' };
    if (reason === 'protected-layer') for (const layer of Object.values(f.document.layers)) if (layer.type === 'vector') layer.locked = true;
    await f.submitWithoutDialog(reason === 'blank' ? ' \t ' : 'Caption');
    expect(f.apply).not.toHaveBeenCalled(); expect(f.current.point).toBe(before);
  });

  it('[change] preserves the successor while the original add and canonical Undo retain exact text geometry and style', async () => {
    const f = fixture(), origin = point(-12.5, 24.75), before = structuredClone(f.document); f.open(origin);
    const first = f.dialog(), submission = first.onSubmit('  Caption Ω  '); first.onClose(); const successor = point(); f.open(successor);
    expect(f.pending).toHaveLength(1); const requested = f.pending[0], operations = requested.operations;
    expect(requested.label).toBe('Add text'); expect(operations).toHaveLength(1);
    const operation = operations[0]; if (operation.kind !== 'illustration.object.add' || operation.object.type !== 'text') throw new Error('Expected actual text creation');
    const object = operation.object;
    expect(object).toMatchObject({
      type: 'text', text: 'Caption Ω', width: 600, height: 80, align: 'left', lineHeight: 1.2,
      transform: { x: origin.x, y: origin.y }, ranges: [{ start: 0, end: 'Caption Ω'.length, fontFamily: 'Segoe UI', fontSize: 64, fontWeight: 700, fontStyle: 'normal', color: '#123456', letterSpacing: 0 }],
    });
    const transaction = CanvasTransactionSchema.parse({
      id: createId('tx'), clientOperationId: createId('human-op'), documentId: f.document.id, expectedDocumentRevision: f.document.revision,
      actor: HUMAN_ACTOR, label: requested.label, createdAt: nowIso(), operations,
    });
    const result = applyTransaction(f.document, transaction); if (result.document.kind !== 'illustration') throw new Error('Expected illustration result');
    f.state.snapshot.activeDocument = result.document;
    requested.resolve(true); await submission;
    expect(f.current.point).toBe(finalSubject ? successor : undefined); expect(result.document.objects[object.id]).toEqual(object);
    expect((result.document.layers[object.layerId] as VectorLayer).objectIds).toContain(object.id);
    const undone = applyTransaction(result.document, result.inverse).document as IllustrationDocument;
    expect(undone.objects).toEqual(before.objects);
    expect((undone.layers[object.layerId] as VectorLayer).objectIds).toEqual((before.layers[object.layerId] as VectorLayer).objectIds);
    expect(f.document).toEqual(before);
  });
});
