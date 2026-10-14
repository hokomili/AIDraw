import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import {
  applyTransaction, createId, createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso,
  type CanvasOperation, type GroupLayer, type IllustrationDocument, type PointSample, type VectorLayer,
} from '@aidraw/core';
import { resolveIllustrationVectorLayer } from '../../src/renderer/canvas/illustration-vector-target';

const subject = process.env.AIDRAW_VECTOR_TARGET_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted vector-target subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('IllustrationCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function sourceFunction(name: string, context: Record<string, unknown>): (...args: unknown[]) => unknown {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) expression = node.initializer.getText(tree);
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(tree);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  if (!expression) throw new Error('Missing production function ' + name);
  const code = ts.transpileModule('const extracted = (' + expression + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;
  return runInNewContext('(() => { ' + code + '; return extracted; })()', context);
}

function group(document: IllustrationDocument, id: string, children: string[]): GroupLayer {
  const timestamp = nowIso();
  const result: GroupLayer = {
    id, name: id, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id,
    visible: true, locked: false, opacity: 1, blendMode: 'normal', type: 'group', childIds: children,
  };
  document.layers[id] = result;
  return result;
}
function fixture() {
  const document = createIllustrationDocument('Vector creation target');
  const first = Object.values(document.layers).find((layer): layer is VectorLayer => layer.type === 'vector')!;
  const fallback: VectorLayer = { ...structuredClone(first), id: 'fallback-vector', name: 'Fallback vector', objectIds: [] };
  document.layers[fallback.id] = fallback; document.layerIds.push(fallback.id);
  const canvas = { isConnected: true, hasPointerCapture: () => false, releasePointerCapture: vi.fn() };
  const gestureRef = { current: undefined as unknown };
  const points: PointSample[] = [{ x: 10, y: 20, pressure: 0.25, time: 0 }, { x: 70, y: 90, pressure: 0.75, time: 10 }];
  const pathPointsRef = { current: [...points] };
  const state = { snapshot: { activeDocument: document }, selectedTool: 'rectangle', selectedEntityIds: [] as string[] };
  const apply = vi.fn(async (label: string, operations: CanvasOperation[]) => { void label; void operations; return true; });
  const setTextDialogPoint = vi.fn();
  const context: Record<string, unknown> = {
    document, tool: 'rectangle', canvasRef: { current: canvas }, mountedRef: { current: true },
    gestureRef, setGesture: (next: unknown) => { gestureRef.current = next; },
    pathPointsRef, pathCommitPendingRef: { current: false },
    setPathPoints: (next: PointSample[]) => { pathPointsRef.current = next; },
    onPointerMove: vi.fn(), toWorld: () => points[1], apply,
    textDialogPoint: { x: 10, y: 20 }, setTextDialogPoint,
    color: '#123456', brushSize: 4, opacity: 0.75, noPaint: { kind: 'none' },
    resolveIllustrationVectorLayer, HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, nowIso, structuredClone,
    useEditorStore: { getState: () => state },
  };
  for (const name of ['solid', 'objectBase', 'strokeStyle', 'cubicPath', 'gestureToShape']) context[name] = sourceFunction(name, context);
  const event = { button: 0, pointerId: 1, currentTarget: canvas, target: canvas, defaultPrevented: false, altKey: false };
  return { document, first, fallback, canvas, points, pathPointsRef, gestureRef, state, context, apply, event, setTextDialogPoint };
}
type Fixture = ReturnType<typeof fixture>;
const routes = ['rectangle', 'ellipse', 'line', 'arrow', 'polygon', 'star', 'pen', 'pencil', 'bezier', 'text'] as const;
type Route = typeof routes[number];
async function create(f: Fixture, route: Route) {
  const tool = route === 'arrow' ? 'line' : route;
  f.context.tool = tool; f.state.selectedTool = tool;
  if (route === 'text') {
    await sourceFunction('addTextAtPoint', f.context)('Created text');
  } else if (route === 'bezier') {
    await sourceFunction('onDoubleClick', f.context)(f.event);
  } else {
    f.gestureRef.current = {
      kind: route === 'pen' || route === 'pencil' ? 'stroke' : 'shape',
      start: f.points[0], end: f.points[1], points: f.points, arrow: route === 'arrow',
    };
    await sourceFunction('finishGesture', f.context)(f.event);
  }
}
function nestFirst(f: Fixture) {
  const parent = group(f.document, 'parent-group', [f.first.id]);
  f.first.parentId = parent.id;
  f.document.layerIds = f.document.layerIds.filter(id => id !== f.first.id);
  f.document.layerIds.push(parent.id);
  return parent;
}
function submitted(f: Fixture) {
  expect(f.apply).toHaveBeenCalledOnce();
  const [label, operations] = f.apply.mock.calls[0];
  expect(operations).toHaveLength(1);
  const operation = operations[0];
  if (operation.kind !== 'illustration.object.add') throw new Error('Expected one canonical object add');
  return { label, operation };
}

describe('illustration vector creation destinations (source callbacks, not native dispatch)', () => {
  it.each(routes)('[change] skips a locked ancestor for %s creation', async route => {
    const f = fixture(), parent = nestFirst(f); parent.locked = true;
    const before = JSON.stringify(f.document);
    await create(f, route);
    expect(submitted(f).operation.object.layerId).toBe(finalSubject ? f.fallback.id : f.first.id);
    expect(JSON.stringify(f.document)).toBe(before);
  });
  it.each(routes)('[change] skips a hidden ancestor for %s creation', async route => {
    const f = fixture(), parent = nestFirst(f); parent.visible = false;
    await create(f, route);
    expect(submitted(f).operation.object.layerId).toBe(finalSubject ? f.fallback.id : f.first.id);
  });
  it.each(routes)('[change] refuses %s creation when every vector branch is protected', async route => {
    const f = fixture(), parent = nestFirst(f); parent.locked = true; f.fallback.locked = true;
    const before = JSON.stringify(f.document), draft = structuredClone(f.pathPointsRef.current);
    await create(f, route);
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
    expect(JSON.stringify(f.document)).toBe(before);
    if (route === 'bezier') expect(f.pathPointsRef.current).toEqual(finalSubject ? draft : []);
    if (route === 'text') expect(f.setTextDialogPoint).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
  });
  it.each(routes)('keeps the first eligible nested destination, geometry and canonical Undo for %s', async route => {
    const f = fixture(); nestFirst(f);
    const before = structuredClone(f.document), { first, fallback } = f;
    await create(f, route);
    const { label, operation } = submitted(f);
    expect(operation.object.layerId).toBe(first.id);
    const result = applyTransaction(f.document, {
      id: createId('tx'), clientOperationId: createId('operation'), documentId: f.document.id,
      expectedDocumentRevision: f.document.revision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations: [operation],
    });
    if (result.document.kind !== 'illustration') throw new Error('Expected illustration');
    expect(result.document).toMatchObject({ revision: 1, dirty: true, activity: [expect.objectContaining({ label, actor: HUMAN_ACTOR, operationCount: 1 })] });
    expect((result.document.layers[first.id] as VectorLayer).objectIds).toEqual([operation.object.id]);
    expect(result.document.layers[fallback.id]).toEqual(before.layers[fallback.id]);
    expect(result.document.objects[operation.object.id]).toEqual(operation.object);
    if (operation.object.type === 'shape') {
      expect(operation.object).toMatchObject({ shape: route, width: 60, height: 70, transform: { x: 10, y: 20 } });
      expect(operation.object.stroke.paint).toEqual({ kind: 'solid', color: '#123456' });
    } else if (operation.object.type === 'vector-stroke') {
      expect(operation.object.points).toEqual(f.points);
    } else if (operation.object.type === 'text') {
      expect(operation.object).toMatchObject({ text: 'Created text', width: 600, height: 80, transform: { x: 10, y: 20 } });
    } else if (operation.object.type === 'path') {
      expect(operation.object.pathData).toMatch(/^M 10 20 C /);
    }
    const undo = applyTransaction(result.document, result.inverse).document;
    if (undo.kind !== 'illustration') throw new Error('Expected illustration Undo');
    expect(undo.objects).toEqual(before.objects);
    expect((undo.layers[first.id] as VectorLayer).objectIds).toEqual(first.objectIds);
    expect(undo.layers[fallback.id]).toEqual(before.layers[fallback.id]);
    expect(f.document).toEqual(before);
  });
  it.each(routes)('keeps existing root-layer protection for %s', async route => {
    const f = fixture(); f.first.locked = true;
    await create(f, route);
    expect(submitted(f).operation.object.layerId).toBe(f.fallback.id);
  });

  it.each(['hidden-root', 'locked-root', 'hidden-parent', 'locked-parent', 'hidden-grandparent', 'locked-grandparent', 'missing-parent', 'wrong-parent-kind', 'missing-child-link', 'orphan-root', 'layer-cycle'] as const)(
    'resolves past %s without changing the document',
    reason => {
      const f = fixture(), parent = nestFirst(f), grandparent = group(f.document, 'grandparent-group', [parent.id]);
      parent.parentId = grandparent.id;
      f.document.layerIds = f.document.layerIds.filter(id => id !== parent.id); f.document.layerIds.push(grandparent.id);
      if (reason === 'hidden-root') f.first.visible = false;
      if (reason === 'locked-root') f.first.locked = true;
      if (reason === 'hidden-parent') parent.visible = false;
      if (reason === 'locked-parent') parent.locked = true;
      if (reason === 'hidden-grandparent') grandparent.visible = false;
      if (reason === 'locked-grandparent') grandparent.locked = true;
      if (reason === 'missing-parent') delete f.document.layers[parent.id];
      if (reason === 'wrong-parent-kind') f.first.parentId = f.fallback.id;
      if (reason === 'missing-child-link') parent.childIds = [];
      if (reason === 'orphan-root') f.document.layerIds = f.document.layerIds.filter(id => id !== grandparent.id);
      if (reason === 'layer-cycle') { grandparent.parentId = parent.id; parent.childIds.push(grandparent.id); }
      const before = JSON.stringify(f.document);
      expect(resolveIllustrationVectorLayer(f.document)).toBe(f.fallback);
      expect(JSON.stringify(f.document)).toBe(before);
    },
  );
  it('keeps insertion order among eligible layers and refuses documents with no vector destination', () => {
    const f = fixture(), before = JSON.stringify(f.document);
    f.document.layerIds.reverse();
    expect(resolveIllustrationVectorLayer(f.document)).toBe(f.first);
    f.document.layerIds.reverse();
    expect(JSON.stringify(f.document)).toBe(before);
    delete f.document.layers[f.first.id]; delete f.document.layers[f.fallback.id];
    expect(resolveIllustrationVectorLayer(f.document)).toBeUndefined();
  });
  it('[change] keeps a shape preview absent when no vector branch is editable', () => {
    const f = fixture(), parent = nestFirst(f); parent.visible = false; f.fallback.locked = true;
    const shape = (f.context.gestureToShape as (...args: unknown[]) => unknown)({ start: f.points[0], end: f.points[1] }, 'rectangle', f.document, '#123456', 4, 0.75);
    expect(Boolean(shape)).toBe(!finalSubject);
    expect(f.apply).not.toHaveBeenCalled();
  });
});
