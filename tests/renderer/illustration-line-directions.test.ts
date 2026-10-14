import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMMatrix, DOMPoint } from '@napi-rs/canvas';
import {
  applyTransaction, CanvasTransactionSchema, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso,
  type CanvasTransaction, type IllustrationDocument, type PointSample, type ShapeObject, type VectorLayer,
} from '@aidraw/core';
import { useEditorStore } from '../../src/renderer/store';
import { resolveIllustrationVectorLayer } from '../../src/renderer/canvas/illustration-vector-target';
import { objectMatrix } from '../../src/renderer/canvas/illustration-hit-test';
import type { WorkspaceSnapshot } from '../../src/common/contracts';

const subject = process.env.AIDRAW_SIGNED_LINE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted signed-line subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
type SourceFunction = (...args: unknown[]) => unknown;
function evaluate(expression: string, context: Record<string, unknown>): SourceFunction {
  const code = ts.transpileModule('const extracted = (' + expression + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;
  return runInNewContext('(() => { ' + code + '; return extracted; })()', context);
}
function sourceFunction(name: string, context: Record<string, unknown>): SourceFunction {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) expression = node.initializer.getText(tree);
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(tree);
    ts.forEachChild(node, visit);
  };
  visit(tree); if (!expression) throw new Error('Missing production function ' + name);
  return evaluate(expression, context);
}
function canvasBinding(name: string, context: Record<string, unknown>): SourceFunction {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(tree) === 'canvas') {
      for (const attribute of node.attributes.properties) {
        if (ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === name && attribute.initializer && ts.isJsxExpression(attribute.initializer)) expression = attribute.initializer.expression?.getText(tree);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree); if (!expression) throw new Error('Missing actual canvas binding ' + name);
  return evaluate(expression, context);
}
const snapshot = (document: IllustrationDocument) => ({ activeDocument: document, activeDocumentId: document.id } as WorkspaceSnapshot);
let restoreStore: (() => void) | undefined;
afterEach(() => { restoreStore?.(); restoreStore = undefined; vi.unstubAllGlobals(); });

function fixture(tool: 'line' | 'rectangle' | 'ellipse' | 'polygon' | 'star', arrow = false) {
  const initialState = useEditorStore.getState(), document = createIllustrationDocument('Directed canvas geometry');
  restoreStore = () => useEditorStore.setState(initialState, true);
  let live = document, captured = false;
  const results: ReturnType<typeof applyTransaction>[] = [], notify = vi.fn();
  useEditorStore.setState({ snapshot: snapshot(document), selectedTool: tool, selectedEntityIds: [], primaryColor: '#123456', brushSize: 4, opacity: 0.75, canvasAnimation: undefined, notify });
  const submit = vi.fn(async (value: CanvasTransaction) => {
    // Mirror the exact trusted IPC schema boundary, followed by the real reducer.
    const transaction = CanvasTransactionSchema.parse(value), result = applyTransaction(live, transaction);
    if (result.document.kind !== 'illustration') throw new Error('Expected illustration');
    live = result.document; results.push(result); useEditorStore.setState({ snapshot: snapshot(live) });
    return { status: 'committed' as const };
  });
  vi.stubGlobal('window', { aidraw: { applyTransaction: submit } });
  vi.stubGlobal('DOMMatrix', DOMMatrix); vi.stubGlobal('DOMPoint', DOMPoint);
  const canvas = { isConnected: true, focus: vi.fn(), setPointerCapture: vi.fn(() => { captured = true; }), hasPointerCapture: () => captured, releasePointerCapture: vi.fn(() => { captured = false; }) };
  const gestureRef = { current: undefined as unknown }, pointerFinishRef = { current: Promise.resolve() };
  const context: Record<string, unknown> = {
    document, tool, canvasRef: { current: canvas }, mountedRef: { current: true }, gestureRef, pointerFinishRef,
    selectionNudgePendingRef: { current: undefined },
    setGesture: (value: unknown) => { gestureRef.current = value; },
    toWorld: (event: { point: PointSample }) => ({ ...event.point }),
    useEditorStore, useCallback: (value: unknown) => value,
    applyToActiveDocument: (...args: Parameters<ReturnType<typeof useEditorStore.getState>['apply']>) => useEditorStore.getState().apply(...args),
    color: '#123456', brushSize: 4, opacity: 0.75, noPaint: { kind: 'none' },
    resolveIllustrationVectorLayer, HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, nowIso, structuredClone,
  };
  for (const name of ['solid', 'objectBase', 'strokeStyle', 'gestureToShape', 'apply', 'onCanvasNudgePointerCapture', 'onPointerDown', 'onPointerMove', 'finishGesture']) context[name] = sourceFunction(name, context);
  const downCapture = canvasBinding('onPointerDownCapture', context), down = canvasBinding('onPointerDown', context), move = canvasBinding('onPointerMove', context), up = canvasBinding('onPointerUp', context);
  const point = (x: number, y: number): PointSample => ({ x, y, pressure: 0.5, time: x + y });
  const event = (x: number, y: number, type: string) => ({
    type, point: point(x, y), button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1,
    target: canvas, currentTarget: canvas, defaultPrevented: false, altKey: arrow, shiftKey: false, pressure: type === 'pointerup' ? 0 : 0.5,
  });
  const draw = async (dx: number, dy: number) => {
    const first = event(10, 20, 'pointerdown'); downCapture(first); down(first);
    move(event(10 + dx / 2, 20 + dy / 2, 'pointermove'));
    up(event(10 + dx, 20 + dy, 'pointerup')); await pointerFinishRef.current;
  };
  return { document, submit, results, notify, canvas, gestureRef, draw, live: () => live };
}
const directions = [
  ['southeast', 60, 70], ['[change] northeast', 60, -70], ['[change] southwest', -60, 70], ['[change] northwest', -60, -70],
  ['east', 60, 0], ['[change] west', -60, 0], ['south', 0, 70], ['[change] north', 0, -70],
] as const;
const directedCases = (['line', 'arrow'] as const).flatMap(tool => directions.map(([name, dx, dy]) => [tool, name, dx, dy] as const));

describe('directed illustration gesture geometry through actual source bindings and strict IPC (not native dispatch)', () => {
  it.each(directedCases)('keeps %s world endpoints and canonical admission for %s', async (tool, _name, dx, dy) => {
    void _name;
    const f = fixture('line', tool === 'arrow'), before = structuredClone(f.document), accepted = finalSubject || dx >= 0 && dy >= 0;
    await f.draw(dx, dy);
    expect(f.submit).toHaveBeenCalledOnce();
    const transaction = f.submit.mock.calls[0][0], operation = transaction.operations[0];
    if (operation.kind !== 'illustration.object.add' || operation.object.type !== 'shape') throw new Error('Expected one shape add');
    const object = operation.object;
    expect(object).toMatchObject({ shape: tool, width: finalSubject ? Math.abs(dx) : dx, height: finalSubject ? Math.abs(dy) : dy, fill: { kind: 'none' }, stroke: { paint: { kind: 'solid', color: '#123456' }, width: 4, opacity: 0.75 } });
    expect(object.transform).toMatchObject({ x: 10, y: 20, rotation: 0, scaleX: finalSubject && dx < 0 ? -1 : 1, scaleY: finalSubject && dy < 0 ? -1 : 1 });
    const affine = objectMatrix(object), matrix = new DOMMatrix([affine.a!, affine.b!, affine.c!, affine.d!, affine.e!, affine.f!]);
    const start = matrix.transformPoint(new DOMPoint(0, 0)), end = matrix.transformPoint(new DOMPoint(object.width, object.height));
    expect(start.x).toBeCloseTo(10, 10); expect(start.y).toBeCloseTo(20, 10);
    expect(end.x).toBeCloseTo(10 + dx, 10); expect(end.y).toBeCloseTo(20 + dy, 10);
    expect(CanvasTransactionSchema.safeParse(transaction).success).toBe(accepted);
    expect(f.results).toHaveLength(accepted ? 1 : 0);
    expect(f.notify).toHaveBeenCalledTimes(accepted ? 0 : 1);
    expect(f.gestureRef.current).toBeUndefined(); expect(f.canvas.releasePointerCapture).toHaveBeenCalledOnce();
    expect(f.document).toEqual(before);
    if (!accepted) {
      expect(f.live()).toBe(f.document);
      expect(f.live().activity).toEqual([]);
      return;
    }
    const result = f.results[0], live = f.live(), layerId = object.layerId;
    expect(live).toMatchObject({ revision: 1, dirty: true, activity: [expect.objectContaining({ label: 'Add ' + tool, actor: HUMAN_ACTOR, operationCount: 1 })] });
    expect(live.objects[object.id]).toEqual(object);
    expect((live.layers[layerId] as VectorLayer).objectIds).toEqual([object.id]);
    const undone = applyTransaction(live, result.inverse).document;
    if (undone.kind !== 'illustration') throw new Error('Expected illustration Undo');
    expect(undone.objects).toEqual(before.objects);
    expect((undone.layers[layerId] as VectorLayer).objectIds).toEqual((before.layers[layerId] as VectorLayer).objectIds);
  });

  it.each((['rectangle', 'ellipse', 'polygon', 'star'] as const).flatMap(tool => [[60, 70], [60, -70], [-60, 70], [-60, -70]].map(([dx, dy]) => [tool, dx, dy] as const)))(
    'preserves canonical %s area geometry for deltas %s, %s',
    async (tool, dx, dy) => {
      const f = fixture(tool); await f.draw(dx, dy);
      expect(f.submit).toHaveBeenCalledOnce(); expect(f.results).toHaveLength(1); expect(f.notify).not.toHaveBeenCalled();
      const object = Object.values(f.live().objects)[0] as ShapeObject;
      expect(object).toMatchObject({ shape: tool, width: 60, height: 70, transform: { x: Math.min(10, 10 + dx), y: Math.min(20, 20 + dy), scaleX: 1, scaleY: 1 }, fill: { kind: 'solid', color: '#123456bf' } });
      if (tool === 'rectangle') expect(object.cornerRadius).toBe(12);
      if (tool === 'polygon') expect(object.sides).toBe(6);
      if (tool === 'star') expect(object).toMatchObject({ sides: 5, innerRadius: 0.46 });
    },
  );
  it.each((['line', 'arrow'] as const).flatMap(tool => [[0, 0], [0.5, 0.5], [-0.5, 0.5]].map(([dx, dy]) => [tool, dx, dy] as const)))(
    'keeps sub-unit %s gestures with deltas %s, %s uncommitted',
    async (tool, dx, dy) => {
      const f = fixture('line', tool === 'arrow'); await f.draw(dx, dy);
      expect(f.submit).not.toHaveBeenCalled(); expect(f.results).toEqual([]); expect(f.live()).toBe(f.document); expect(f.notify).not.toHaveBeenCalled();
    },
  );
  it.each((['line', 'arrow'] as const).flatMap(tool => [1_000_001, -1_000_001].map(dx => [tool, dx] as const)))(
    'retains canonical extent refusal for oversized %s delta %s',
    async (tool, dx) => {
      const f = fixture('line', tool === 'arrow'); await f.draw(dx, 0);
      expect(f.submit).toHaveBeenCalledOnce(); expect(f.results).toEqual([]); expect(f.live()).toBe(f.document); expect(f.notify).toHaveBeenCalledOnce();
      expect(CanvasTransactionSchema.safeParse(f.submit.mock.calls[0][0]).success).toBe(false);
    },
  );
});
