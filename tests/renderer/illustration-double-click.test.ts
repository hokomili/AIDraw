import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMMatrix, DOMPoint } from '@napi-rs/canvas';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, createIllustrationDocument, nowIso, type PointSample } from '@aidraw/core';
import { convertPathNode, inspectPathNodes, movePathPoint, setPathClosed } from '../../src/common/path-nodes';
import { worldToLocal } from '../../src/renderer/canvas/illustration-hit-test';
import { resolveIllustrationVectorLayer } from '../../src/renderer/canvas/illustration-vector-target';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';

const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

// Exercise exact source handlers with explicit UI/backend stubs; this is not
// browser dispatch, native input, rendering, or installed-package acceptance.
function sourceFunction(name: string, context: Record<string, unknown>): (...args: unknown[]) => unknown {
  let expression: string | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed);
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(parsed);
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  if (!expression) throw new Error(`Missing source handler ${name}`);
  const code = ts.transpileModule(`const extracted = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return runInNewContext(`(() => { ${code}\nreturn extracted; })()`, context) as (...args: unknown[]) => unknown;
}

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  vi.stubGlobal('DOMMatrix', DOMMatrix);
  vi.stubGlobal('DOMPoint', DOMPoint);
  const document = createIllustrationDocument('Double click');
  const pathPointsRef = { current: [] as PointSample[] };
  const apply = vi.fn(async () => true);
  const acquireHumanLock = vi.fn(async () => ({ acquired: true, lockId: 'owned-lock' }));
  const releaseHumanLock = vi.fn(async () => undefined);
  const canvas = { isConnected: true, getContext: vi.fn(() => null), focus: vi.fn(), setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn() };
  const context: Record<string, unknown> = {
    nodeRenderTimeMs: undefined, tool: 'bezier', document, pathPointsRef, pathCommitPendingRef: { current: false },
    pointerFinishRef: { current: Promise.resolve() }, mountedRef: { current: true },
    setPathPoints: (points: PointSample[]) => { pathPointsRef.current = points; },
    toWorld: (event: { point: PointSample }) => event.point,
    apply, color: '#123456', brushSize: 4, opacity: 0.75, noPaint: { kind: 'none' },
    selectedIds: [], view: { scale: 1 }, canvasRef: { current: canvas },
    HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, nowIso, structuredClone, resolveIllustrationVectorLayer, createIllustrationSelectionEligibility,
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: document }, selectedTool: context.tool, selectedEntityIds: context.selectedIds }) }, worldToLocal, convertPathNode, movePathPoint, setPathClosed,
    window: { aidraw: { acquireHumanLock, releaseHumanLock } },
    illustrationTextObjectIsEditable: vi.fn(() => true), hitTest: vi.fn(), beginTextEdit: vi.fn(),
    onPointerMove: vi.fn(), setGesture: vi.fn(), gestureRef: { current: undefined },
  };
  for (const name of ['objectBase', 'solid', 'strokeStyle', 'cubicPath']) context[name] = sourceFunction(name, context);
  for (const name of ['currentNodeEditDocument', 'captureNodeEditSource']) context[name] = sourceFunction(name, context);
  context.safePathNodes = inspectPathNodes;
  const down = sourceFunction('onPointerDown', context);
  const double = sourceFunction('onDoubleClick', context);
  const key = sourceFunction('onCanvasKeyDown', context);
  const point = (x: number, y: number) => ({ x, y, pressure: 0.5, time: x + y });
  const event = (x: number, y: number) => ({
    point: point(x, y), button: 0, buttons: 1, pointerId: 1, detail: 0, altKey: false,
    defaultPrevented: false, target: canvas, currentTarget: canvas,
  });
  return { context, document, pathPointsRef, apply, acquireHumanLock, releaseHumanLock, down, double, key, point, event };
}

describe('illustration canvas double-click routing', () => {
  it('commits one path after zero-detail pointer presses and removes duplicate finish anchors', async () => {
    const f = fixture();
    for (const [x, y] of [[10, 10], [80, 60], [10, 110], [10, 110]]) f.down(f.event(x, y));
    expect(f.apply).not.toHaveBeenCalled();
    await f.double({ ...f.event(10, 110), detail: 2 });
    expect(f.apply).toHaveBeenCalledTimes(1);
    const [label, operations] = f.apply.mock.calls[0] as unknown as [string, Array<{ object: { pathData: string; closed: boolean } }>];
    expect(label).toBe('Add Bézier path');
    expect(operations).toHaveLength(1);
    expect(operations[0].object.closed).toBe(false);
    expect(inspectPathNodes(operations[0].object.pathData).map((node) => node.anchor)).toEqual([{ x: 10, y: 10 }, { x: 80, y: 60 }, { x: 10, y: 110 }]);
    expect(f.pathPointsRef.current).toEqual([]);
    await f.double({ ...f.event(10, 110), detail: 2 });
    expect(f.apply).toHaveBeenCalledTimes(1);
  });

  it('serializes the existing Alt-finish action as an actually closed path', async () => {
    const f = fixture();
    f.down(f.event(10, 10)); f.down(f.event(80, 60)); f.down(f.event(10, 110));
    await f.double({ ...f.event(10, 110), detail: 2, altKey: true });
    const [, operations] = f.apply.mock.calls[0] as unknown as [string, Array<{ object: { pathData: string; closed: boolean } }>];
    expect(operations[0].object.closed).toBe(true);
    expect(operations[0].object.pathData.trim()).toMatch(/Z$/i);
    expect(inspectPathNodes(operations[0].object.pathData)).toHaveLength(3);
  });

  it('retains a refused path draft and prevents a duplicate pending commit', async () => {
    const f = fixture();
    f.down(f.event(10, 10)); f.down(f.event(80, 60));
    const before = structuredClone(f.pathPointsRef.current);
    let resolve!: (accepted: boolean) => void;
    f.apply.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; }));
    const first = f.double({ ...f.event(80, 60), detail: 2 });
    await f.double({ ...f.event(80, 60), detail: 2 });
    expect(f.apply).toHaveBeenCalledTimes(1);
    resolve(false); await first;
    expect(f.pathPointsRef.current).toEqual(before);
    expect(f.context.pathCommitPendingRef).toEqual({ current: false });
  });

  it('cancels an uncommitted path on Escape without a canonical edit', () => {
    const f = fixture(); f.down(f.event(10, 10)); f.down(f.event(80, 60));
    const event = { key: 'Escape', nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    f.key(event);
    expect(f.pathPointsRef.current).toEqual([]);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(f.apply).not.toHaveBeenCalled();
    expect(source).toContain("if (tool !== 'bezier') setPathPoints([])");
  });

  it('routes selected text double-click through eligibility instead of pointer detail', async () => {
    const f = fixture(); f.context.tool = 'select';
    const text = { id: 'text' };
    (f.context.hitTest as ReturnType<typeof vi.fn>).mockReturnValue(text);
    await f.double({ ...f.event(10, 10), detail: 2 });
    expect(f.context.beginTextEdit).toHaveBeenCalledWith(text);
    expect(f.apply).not.toHaveBeenCalled();
    expect(source).not.toContain('event.detail');
    expect(source).toContain('onDoubleClick={(event) => void onDoubleClick(event)}');
  });

  it('waits for the preceding gesture before one revision-checked node conversion', async () => {
    const f = fixture(); f.context.tool = 'node';
    const layer = Object.values(f.document.layers).find((item) => item.type === 'vector');
    if (!layer || layer.type !== 'vector') throw new Error('Expected vector layer');
    const base = (f.context.objectBase as (id: string, name: string) => object)(layer.id, 'Path');
    const path = { ...base, id: 'path', revision: 7, type: 'path', pathData: 'M 10 10 C 20 10 30 20 40 20 C 50 20 60 10 70 10', closed: false };
    f.document.objects.path = path as typeof f.document.objects[string]; layer.objectIds.push(path.id);
    f.context.selectedIds = ['path'];
    let release!: () => void;
    f.context.pointerFinishRef = { current: new Promise<void>((done) => { release = done; }) };
    const converted = f.double({ ...f.event(40, 20), detail: 2 });
    expect(f.acquireHumanLock).not.toHaveBeenCalled();
    release(); await converted;
    expect(f.apply).toHaveBeenCalledTimes(1);
    expect(f.apply).toHaveBeenCalledWith('Convert to corner node', [expect.objectContaining({ kind: 'illustration.object.replace', expectedRevision: 7 })], f.document.revision);
    expect(f.releaseHumanLock).toHaveBeenCalledWith('owned-lock');
    expect(f.document.objects.path).toEqual(path);
  });

  it('releases a stationary node gesture without creating an extra transaction', async () => {
    const f = fixture(); f.context.tool = 'node';
    const same = f.point(10, 10);
    f.context.gestureRef = { current: { kind: 'node', start: same, end: same, pathObject: {}, pathNodeIndex: 0, pathPointKind: 'anchor', lockPromise: Promise.resolve({ acquired: true, lockId: 'owned-lock' }) } };
    await sourceFunction('finishGesture', f.context)(f.event(10, 10));
    expect(f.apply).not.toHaveBeenCalled();
    expect(f.releaseHumanLock).toHaveBeenCalledWith('owned-lock');
  });
});
