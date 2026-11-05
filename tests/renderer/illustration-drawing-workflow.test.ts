import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCanvas, DOMMatrix, DOMPoint, Path2D } from '@napi-rs/canvas';
import {
  applyTransaction, CanvasTransactionSchema, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso,
  type CanvasOperation, type IllustrationDocument, type PathObject, type ShapeObject, type VectorLayer,
} from '@aidraw/core';
import * as HitTest from '../../src/renderer/canvas/illustration-hit-test';
import { resolveIllustrationVectorLayer } from '../../src/renderer/canvas/illustration-vector-target';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';
import { approximateLocalObjectBounds, illustrationGroupRequiresIsolation, illustrationObjectHasTransform } from '../../src/common/illustration-geometry';
import { applyCanvasStrokeStyle } from '../../src/common/canvas-stroke';
import { canvasPaint } from '../../src/common/canvas-paint';
import { collectReplayMasks } from '../../src/renderer/replay';
import { paintTileCachePlan } from '../../src/common/paint-tile-cache';
import { inspectPathNodes, movePathPoint, setPathClosed } from '../../src/common/path-nodes';

const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('canvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>();
let renderEffect = '';
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node.getText(tree));
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) declarations.set(node.name.text, node.initializer.getText(tree));
  if (ts.isCallExpression(node) && node.expression.getText(tree) === 'useEffect' && node.arguments[0]?.getText(tree).includes('canvas.width =')) renderEffect = node.arguments[0].getText(tree);
  ts.forEachChild(node, visit);
}
visit(tree);
const evaluate = (expression: string, context: Record<string, any>) => runInNewContext('(() => {' + ts.transpileModule('const result = (' + expression + ');', {
  compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
}).outputText + '\nreturn result; })()', context);
const bind = (name: string, context: Record<string, any>) => {
  const body = declarations.get(name);
  if (!body) throw new Error('Missing production function ' + name);
  return evaluate(body, context);
};
afterEach(() => vi.unstubAllGlobals());

function fixture(tool = 'rectangle') {
  vi.stubGlobal('Path2D', Path2D); vi.stubGlobal('DOMMatrix', DOMMatrix); vi.stubGlobal('DOMPoint', DOMPoint);
  const document = createIllustrationDocument('Draw, select and edit');
  document.artboard.width = 360; document.artboard.height = 260;
  document.objects = {};
  for (const layer of Object.values(document.layers)) {
    if (layer.type === 'vector') layer.objectIds = [];
    if (layer.type === 'paint') layer.strokes = [];
  }
  const first = Object.values(document.layers).find((layer): layer is VectorLayer => layer.type === 'vector')!;
  const bitmap = createCanvas(480, 380), canvas = {
    isConnected: true, focus: vi.fn(), setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: () => true,
    get width() { return bitmap.width; }, set width(value: number) { bitmap.width = value; },
    get height() { return bitmap.height; }, set height(value: number) { bitmap.height = value; },
    getContext: () => bitmap.getContext('2d'),
  };
  const state: any = { snapshot: { activeDocument: document }, selectedTool: tool, selectedEntityIds: [first.id], notify: vi.fn(), canvasAnimation: undefined };
  const commits: ReturnType<typeof applyTransaction>[] = [];
  const apply = vi.fn(async (label: string, operations: CanvasOperation[], expectedDocumentRevision?: number) => {
    const active = state.snapshot.activeDocument;
    const transaction = CanvasTransactionSchema.parse({
      id: createId('tx'), clientOperationId: createId('operation'), documentId: active.id, actor: HUMAN_ACTOR,
      label, createdAt: nowIso(), playback: { mode: 'instant', speed: 1 }, operations, expectedDocumentRevision,
    });
    const result = applyTransaction(active, transaction);
    commits.push(result); state.snapshot = { activeDocument: result.document };
    return true;
  });
  state.setSelectedEntity = (id: string) => { state.selectedEntityIds = [id]; };
  state.setTool = (value: string) => { state.selectedTool = value; };
  state.revealEntity = vi.fn();
  const gestureRef = { current: undefined as any }, pathPointsRef = { current: [] as any[] }, pathTargetRef = { current: undefined as any };
  const window = {
    devicePixelRatio: 1, document: { createElement: () => createCanvas(1, 1), getElementById: () => canvas },
    aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'drawing-lock' })), releaseHumanLock: vi.fn(async () => undefined) },
  };
  const view = { scale: 1.2, offsetX: 23, offsetY: 21 };
  const context: Record<string, any> = {
    useCallback: (callback: (...args: any[]) => any) => callback,
    document, tool, selectedIds: state.selectedEntityIds, useEditorStore: { getState: () => state }, apply,
    mountedRef: { current: true }, canvasRef: { current: canvas }, gestureRef, pathPointsRef, pathTargetRef,
    setGesture: (value: any) => { gestureRef.current = value; }, setPathPoints: (value: any[]) => { pathPointsRef.current = value; },
    pathCommitPendingRef: { current: false }, setPathCommitting: vi.fn(), vectorLayerPendingRef: { current: false }, setVectorLayerCreating: vi.fn(),
    shapePlacementOpeningRef: { current: undefined }, textDialogPointRef: { current: undefined }, pointerFinishRef: { current: Promise.resolve() },
    setSelectedId: state.setSelectedEntity, setSelectedIds: (ids: string[]) => { state.selectedEntityIds = ids; },
    setTextDialogPoint: vi.fn(), nodeRenderTimeMs: undefined, setZoom: vi.fn(), pan: { x: 0, y: 0 }, retireTransformEditSource: vi.fn(),
    view, color: '#d14f73', brushSize: 3, brushPreset: 'round', opacity: 0.8, size: { width: 480, height: 380 },
    playbacks: [], imageCacheRef: { current: new Map() }, window, Path2D, DOMMatrix, DOMPoint,
    HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, nowIso, structuredClone, noPaint: { kind: 'none' },
    resolveIllustrationVectorLayer, createIllustrationSelectionEligibility, canvasPaint, applyCanvasStrokeStyle,
    approximateLocalObjectBounds, illustrationGroupRequiresIsolation, illustrationObjectHasTransform, collectReplayMasks, paintTileCachePlan,
    inspectPathNodes, movePathPoint, setPathClosed, ...HitTest,
  };
  const names = ['objectBase', 'solid', 'strokeStyle', 'cubicPath', 'safePathNodes', 'drawPathControls', 'applyObjectTransform',
    'adjustmentFilter', 'objectFilter', 'approximateBounds', 'paintValue', 'drawShape', 'drawObject', 'transformedObjectPath', 'gestureToShape', 'toWorld',
    'captureVectorDrawingTarget', 'currentVectorDrawingLayer', 'selectCreatedObject', 'finishPath', 'addVectorDrawingLayer',
    'currentNodeEditDocument', 'captureNodeEditSource', 'onPointerMove', 'onPointerDown', 'finishGesture'];
  for (const name of names) context[name] = bind(name, context);
  const refresh = () => {
    context.document = state.snapshot.activeDocument; context.tool = state.selectedTool; context.selectedIds = state.selectedEntityIds;
    context.gesture = gestureRef.current; context.pathPoints = pathPointsRef.current;
  };
  const event = (x: number, y: number, overrides: object = {}) => ({
    button: 0, buttons: 1, pointerId: 1, currentTarget: canvas, target: canvas, defaultPrevented: false,
    shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, pressure: 0.5, timeStamp: 0,
    nativeEvent: { offsetX: x * view.scale + view.offsetX, offsetY: y * view.scale + view.offsetY }, ...overrides,
  });
  const render = () => {
    refresh(); evaluate(renderEffect, context)();
    return Buffer.from(bitmap.getContext('2d').getImageData(0, 0, bitmap.width, bitmap.height).data);
  };
  return { document, first, state, commits, apply, canvas, context, gestureRef, pathPointsRef, refresh, event, render, window };
}

describe('basic illustration drawing workflow', () => {
  it.each(['rectangle', 'reverse-arrow', 'masked-rectangle'])('renders the actual %s pointer preview at exactly the committed pixels under pan/zoom, then undoes creation', async (kind) => {
    const f = fixture(kind === 'reverse-arrow' ? 'line' : 'rectangle');
    if (kind === 'masked-rectangle') {
      const mask: VectorLayer = { ...structuredClone(f.first), id: 'mask', objectIds: ['mask-rectangle'], visible: false };
      const shape = f.context.gestureToShape({ start: { x: 80, y: 40 }, end: { x: 170, y: 220 } }, 'rectangle', f.document, '#000000', 1, 1) as ShapeObject;
      shape.id = 'mask-rectangle'; shape.layerId = mask.id;
      f.document.objects[shape.id] = shape; f.document.layers[mask.id] = mask; f.document.layerIds.push(mask.id); f.first.maskLayerId = mask.id;
    }
    const start = kind === 'reverse-arrow' ? [240, 180] : [80, 70], end = kind === 'reverse-arrow' ? [90, 100] : [240, 190];
    f.context.onPointerDown(f.event(start[0], start[1], { altKey: kind === 'reverse-arrow' }));
    f.context.onPointerMove(f.event(end[0], end[1]));
    const preview = f.render();
    await f.context.finishGesture(f.event(end[0], end[1]));
    expect(f.apply).toHaveBeenCalledOnce();
    const created = f.state.snapshot.activeDocument.objects[f.state.selectedEntityIds[0]];
    expect(created.layerId).toBe(f.first.id);
    expect(f.state.selectedTool).toBe('select');
    expect(created.transform.x).toBe(start[0]); expect(created.transform.y).toBe(start[1]);
    if (kind === 'reverse-arrow') expect(created.transform).toMatchObject({ scaleX: -1, scaleY: -1 });
    f.state.selectedEntityIds = []; f.state.selectedTool = 'hand';
    expect(f.render().equals(preview)).toBe(true);
    if (kind === 'masked-rectangle') expect(f.state.snapshot.activeDocument.layers[f.first.id].maskLayerId).toBe('mask');
    const undone = applyTransaction(f.state.snapshot.activeDocument, f.commits[0].inverse);
    expect(undone.document.kind === 'illustration' && undone.document.objects[created.id]).toBeUndefined();
  });

  it('refuses a selected paint target instead of redirecting, and explicitly adds/selects a usable vector layer', async () => {
    const f = fixture(), paint = Object.values(f.document.layers).find((layer) => layer.type === 'paint')!;
    f.state.selectedEntityIds = [paint.id]; f.refresh();
    f.context.onPointerDown(f.event(70, 80));
    expect(f.gestureRef.current).toBeUndefined(); expect(f.apply).not.toHaveBeenCalled();
    expect(f.state.notify).toHaveBeenCalledWith(expect.stringContaining('Add vector layer'), 'warning');
    await f.context.addVectorDrawingLayer(); f.refresh();
    const id = f.state.selectedEntityIds[0];
    expect(id).not.toBe(f.first.id); expect(f.state.snapshot.activeDocument.layers[id].type).toBe('vector');
    f.context.onPointerDown(f.event(70, 80)); await f.context.finishGesture(f.event(170, 180));
    const object = f.state.snapshot.activeDocument.objects[f.state.selectedEntityIds[0]];
    expect(object.layerId).toBe(id);
    expect(f.state.snapshot.activeDocument.layers[f.first.id].objectIds).toEqual([]);
  });

  it('finishes a clicked curve into visible editable nodes, drags a control handle through the real reducer, and undoes/redoes the edit', async () => {
    const f = fixture('bezier');
    for (const [x, y] of [[70, 60], [150, 140], [240, 70]]) f.context.onPointerDown(f.event(x, y));
    expect(f.apply).not.toHaveBeenCalled();
    await f.context.finishPath(); f.refresh();
    const id = f.state.selectedEntityIds[0], path = f.state.snapshot.activeDocument.objects[id] as PathObject;
    expect(f.state.selectedTool).toBe('node'); expect(f.pathPointsRef.current).toEqual([]);
    const marks = { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), arc: vi.fn(), fill: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn() };
    f.context.drawPathControls(marks, path.pathData, 1);
    expect(marks.fillRect).toHaveBeenCalledWith(66, 56, 8, 8);
    expect(marks.fillRect).toHaveBeenCalledWith(146, 136, 8, 8);
    expect(marks.arc).toHaveBeenCalled();
    const handle = inspectPathNodes(path.pathData)[1].handleOut;
    f.context.onPointerDown(f.event(handle.x, handle.y));
    expect(f.gestureRef.current.pathPointKind).toBe('out');
    await f.context.finishGesture(f.event(handle.x + 24, handle.y - 18));
    const edited = f.state.snapshot.activeDocument;
    expect(edited.objects[id].pathData).not.toBe(path.pathData);
    expect(f.window.aidraw.acquireHumanLock).toHaveBeenCalledWith({ documentId: f.document.id, objectIds: [id] });
    expect(f.window.aidraw.releaseHumanLock).toHaveBeenCalledWith('drawing-lock');
    const undo = applyTransaction(edited, f.commits.at(-1)!.inverse);
    expect((undo.document as IllustrationDocument).objects[id]).toMatchObject({ pathData: path.pathData });
    const redo = applyTransaction(undo.document, undo.inverse);
    expect((redo.document as IllustrationDocument).objects[id]).toMatchObject({ pathData: edited.objects[id].pathData });
  });

  it('keeps hidden/locked ancestry protected and refuses a gesture whose destination changes after pointer-down', async () => {
    const f = fixture();
    const group = { ...structuredClone(f.first), id: 'protected', type: 'group' as const, childIds: [f.first.id], locked: true };
    f.first.parentId = group.id; f.document.layers[group.id] = group; f.document.layerIds = f.document.layerIds.filter((id) => id !== f.first.id).concat(group.id);
    expect(resolveIllustrationVectorLayer(f.document, [f.first.id])).toBeUndefined();
    group.locked = false; group.visible = false;
    expect(resolveIllustrationVectorLayer(f.document, [f.first.id])).toBeUndefined();
    group.visible = true;
    f.context.onPointerDown(f.event(60, 70));
    expect(f.gestureRef.current).toBeDefined();
    f.state.snapshot = { activeDocument: { ...structuredClone(f.document), revision: f.document.revision + 1 } };
    const before = structuredClone(f.state.snapshot.activeDocument);
    await f.context.finishGesture(f.event(180, 190));
    expect(f.apply).not.toHaveBeenCalled(); expect(f.state.snapshot.activeDocument).toEqual(before);
    expect(f.state.notify).toHaveBeenCalledWith(expect.stringContaining('target changed'), 'warning');
  });

  it('provides readable layer actions and an inspector action that enters node editing without changing artwork', () => {
    const app = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), appTree = ts.createSourceFile('app.tsx', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let actions = '', edit = '';
    const find = (node: ts.Node) => {
      if (ts.isJsxElement(node) && node.openingElement.attributes.getText(appTree).includes('"layer-add-actions illustration-layer-add-actions"')) actions = node.getText(appTree);
      if (ts.isVariableDeclaration(node) && node.name.getText(appTree) === 'editOnCanvas') edit = node.initializer!.getText(appTree);
      ts.forEachChild(node, find);
    }; find(appTree);
    const layers = evaluate(actions, { React: { createElement, Fragment }, addIllustrationLayer: vi.fn() });
    const html = renderToStaticMarkup(layers);
    expect(html).toContain('+ Vector layer'); expect(html).toContain('+ Paint layer'); expect(html).toContain('+ Group');
    const f = fixture('bezier');
    const path = { ...f.context.objectBase(f.first.id, 'Editable curve'), type: 'path', pathData: 'M 20 20 C 40 20 40 60 60 60', closed: false, fillRule: 'nonzero', fill: { kind: 'none' }, stroke: f.context.strokeStyle('#123456', 2, 1) } as PathObject;
    f.document.objects[path.id] = path; f.first.objectIds.push(path.id); f.state.selectedEntityIds = [path.id];
    const before = structuredClone(f.document);
    evaluate(edit, { document: f.document, object: path, objects: [path], selectedIds: f.state.selectedEntityIds, objectFieldMounted: { current: true },
      pathNodeCount: 2, createIllustrationSelectionEligibility, useEditorStore: { getState: () => f.state }, window: f.window })('node');
    expect(f.state.selectedTool).toBe('node'); expect(f.canvas.focus).toHaveBeenCalled();
    expect(f.state.revealEntity).toHaveBeenCalledWith(path.id); expect(f.document).toEqual(before);
  });
});
