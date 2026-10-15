import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOMMatrix, DOMPoint } from '@napi-rs/canvas';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, type CanvasOperation, type GroupLayer, type GroupObject, type IllustrationDocument, type PathObject, type PointSample, type VectorLayer } from '@aidraw/core';
import { convertPathNode, deletePathNode, insertPathNode, inspectPathNodes, movePathPoint, nearestPathLocation } from '../../src/common/path-nodes';
import { worldToLocal } from '../../src/renderer/canvas/illustration-hit-test';
import { createIllustrationSelectionEligibility } from '../../src/common/illustration-selection-eligibility';

const subject = process.env.AIDRAW_NODE_SCENE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted node scene source is required.');
const finalSubject = subject === 'final', timestamp = '2026-10-15T00:00:00.000Z';
const source = readFileSync(new URL('../../src/renderer/canvas/IllustrationCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('canvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>();
const locate = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.initializer && ['apply','currentNodeEditDocument','captureNodeEditSource','onPointerDown','onDoubleClick','finishGesture'].includes(node.name.getText(tree))) expressions.set(node.name.getText(tree), node.initializer.getText(tree)); ts.forEachChild(node, locate); };
locate(tree);
function bind(name: string, context: Record<string, any>): (...args: any[]) => any {
  const text = expressions.get(name); if (!text) throw new Error('Missing actual callback ' + name);
  const code = ts.transpileModule('const result = (' + text + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS } }).outputText;
  return runInNewContext('(() => {' + code + '; return result; })()', context);
}
afterEach(() => vi.unstubAllGlobals());
const base = (id: string, layerId: string) => ({ id, revision: 0, name: id, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, layerId, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: structuredClone(IDENTITY_TRANSFORM) });
function scene() {
  const document = createIllustrationDocument('Node scene ownership'), layer = Object.values(document.layers).find((item): item is VectorLayer => item.type === 'vector');
  if (!layer) throw new Error('Expected vector layer');
  const path: PathObject = { ...base('path', layer.id), type: 'path', pathData: 'M 10 10 C 20 10 30 20 40 20 C 50 20 60 10 70 10', closed: false, fillRule: 'nonzero', fill: { kind: 'none' }, stroke: { paint: { kind: 'solid', color: '#123456' }, width: 2, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  document.objects = { [path.id]: path }; layer.objectIds = [path.id]; return { document, layer, path };
}
type Scene = ReturnType<typeof scene>;
function objectGroup(s: Scene, id = 'object-group'): GroupObject { const group: GroupObject = { ...base(id, s.layer.id), type: 'group', childIds: [s.path.id] }; s.document.objects[id] = group; s.layer.objectIds.push(id); return group; }
function layerGroup(s: Scene): GroupLayer {
  const group: GroupLayer = { id: 'layer-group', revision: 0, name: 'Layer group', createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, type: 'group', visible: true, locked: false, opacity: 1, blendMode: 'normal', childIds: [s.layer.id] };
  s.document.layers[group.id] = group; s.layer.parentId = group.id; s.document.layerIds = s.document.layerIds.map(id => id === s.layer.id ? group.id : id); return group;
}
const protectedScenes: Array<{ name: string; arrange: (s: Scene) => void }> = [
  { name: 'hidden path', arrange: s => { s.path.visible = false; } },
  { name: 'locked path', arrange: s => { s.path.locked = true; } },
  { name: 'hidden vector layer', arrange: s => { s.layer.visible = false; } },
  { name: 'locked vector layer', arrange: s => { s.layer.locked = true; } },
  { name: 'hidden object parent', arrange: s => { objectGroup(s).visible = false; } },
  { name: 'locked object parent', arrange: s => { objectGroup(s).locked = true; } },
  { name: 'hidden layer parent', arrange: s => { layerGroup(s).visible = false; } },
  { name: 'locked layer parent', arrange: s => { layerGroup(s).locked = true; } },
  { name: 'ambiguous object parents', arrange: s => { objectGroup(s, 'first-owner'); objectGroup(s, 'second-owner'); } },
  { name: 'detached path root', arrange: s => { s.layer.objectIds = []; } },
  { name: 'detached layer root', arrange: s => { s.document.layerIds = s.document.layerIds.filter(id => id !== s.layer.id); } },
  { name: 'missing layer parent', arrange: s => { s.layer.parentId = 'missing'; } },
];
type NodeAction = 'convert' | 'delete' | 'insert' | 'drag';

interface LockReply { acquired: boolean; lockId?: string }
function editing() {
  vi.stubGlobal('DOMMatrix', DOMMatrix); vi.stubGlobal('DOMPoint', DOMPoint);
  const s = scene(), selection = [s.path.id], state: { snapshot: { activeDocument: IllustrationDocument }; selectedTool: string; selectedEntityIds: string[]; notify: ReturnType<typeof vi.fn>; canvasAnimation?: undefined } = { snapshot: { activeDocument: s.document }, selectedTool: 'node', selectedEntityIds: selection, notify: vi.fn() };
  const backend = vi.fn<(label: string, operations: CanvasOperation[], documentId?: string, revision?: number) => Promise<boolean>>().mockResolvedValue(true);
  const acquire = vi.fn<(request: { documentId: string; objectIds: string[] }) => Promise<LockReply>>().mockResolvedValue({ acquired: true, lockId: 'owned-node-lock' });
  const release = vi.fn<(lockId: string) => Promise<void>>().mockResolvedValue(undefined);
  const canvas = { isConnected: true, focus: vi.fn(), setPointerCapture: vi.fn(), hasPointerCapture: () => true, releasePointerCapture: vi.fn(), getContext: () => null };
  const gestureRef = { current: undefined as any }, mountedRef = { current: true }, pointerFinishRef = { current: Promise.resolve() }, selected = vi.fn();
  const setGesture = vi.fn((value: any) => { gestureRef.current = typeof value === 'function' ? value(gestureRef.current) : value; });
  const geometry = vi.fn(worldToLocal);
  const context: Record<string, any> = { nodeRenderTimeMs: undefined, tool: 'node', document: s.document, selectedIds: selection, mountedRef, canvasRef: { current: canvas }, gestureRef, setGesture, pointerFinishRef,
    view: { scale: 4 }, toWorld: (event: { point: PointSample }) => event.point, useEditorStore: { getState: () => state },
    applyToActiveDocument: backend, useCallback: (callback: any) => callback, window: { aidraw: { acquireHumanLock: acquire, releaseHumanLock: release } },
    worldToLocal: geometry, safePathNodes: inspectPathNodes, convertPathNode, deletePathNode, insertPathNode, nearestPathLocation, movePathPoint, createIllustrationSelectionEligibility,
    onPointerMove: vi.fn(), setSelectedId: selected, hitTest: vi.fn(), pathPointsRef: { current: [] }, pathCommitPendingRef: { current: false } };
  context.apply = bind('apply', context);
  if (finalSubject) { context.currentNodeEditDocument = bind('currentNodeEditDocument', context); context.captureNodeEditSource = bind('captureNodeEditSource', context); }
  const down = bind('onPointerDown', context), double = bind('onDoubleClick', context), finish = bind('finishGesture', context);
  const point = (x: number, y: number): PointSample => ({ x, y, pressure: 0.5, time: 0 });
  const event = (x: number, y: number, overrides: Record<string, unknown> = {}) => ({ point: point(x,y), button: 0, buttons: 1, pointerId: 4, target: canvas, currentTarget: canvas,
    defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...overrides });
  const drain = () => new Promise<void>(resolve => setImmediate(resolve));
  const start = (action: NodeAction): Promise<void> => {
    if (action === 'convert') return double(event(40,20));
    if (action === 'delete') { down(event(40,20,{ctrlKey:true})); return drain(); }
    if (action === 'insert') { down(event(25,15,{altKey:true})); return drain(); }
    down(event(40,20)); if (!gestureRef.current) return drain();
    gestureRef.current = { ...gestureRef.current, end: point(48,24) }; return finish(event(48,24));
  };
  return { s, state, selection, backend, acquire, release, canvas, gestureRef, mountedRef, pointerFinishRef, setGesture, selected, geometry, context, down, double, finish, event, point, drain, start };
}
const actions: NodeAction[] = ['convert','delete','insert','drag'];

describe('node scene eligibility and revision-bound delivery (actual callbacks, controlled replies)', () => {
  for (const action of actions) {
    it.each(protectedScenes)('[change] ' + action + ' refuses $name before geometry or lock requests', async ({ arrange }) => {
      const f = editing(); arrange(f.s); const before = JSON.stringify(f.s.document); await f.start(action); await f.drain();
      expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.backend).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.release).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
      if (finalSubject) expect(f.geometry).not.toHaveBeenCalled(); expect(f.selected).not.toHaveBeenCalled(); expect(JSON.stringify(f.s.document)).toBe(before);
    });
    it('[change] ' + action + ' retains real path geometry and forwards the captured document revision', async () => {
      const f = editing(), before = JSON.stringify(f.s.document); await f.start(action); await f.drain();
      expect(f.acquire).toHaveBeenCalledExactlyOnceWith({ documentId: f.s.document.id, objectIds: [f.s.path.id] }); expect(f.backend).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-node-lock');
      const [label, operations, documentId, documentRevision] = f.backend.mock.calls[0]; expect(label).toBe(action === 'convert' ? 'Convert to corner node' : action === 'delete' ? 'Delete path node' : action === 'insert' ? 'Insert path node' : 'Move path node');
      expect(documentId).toBe(f.s.document.id); expect(documentRevision).toBe(finalSubject ? f.s.document.revision : undefined); expect(operations).toHaveLength(1);
      const operation = operations[0]; if (operation.kind !== 'illustration.object.replace' || operation.object.type !== 'path') throw new Error('Expected the actual path replacement');
      expect(operation.expectedRevision).toBe(f.s.path.revision); expect(operation.object.id).toBe(f.s.path.id);
      const nodes = inspectPathNodes(operation.object.pathData); expect(nodes).toHaveLength(action === 'delete' ? 2 : action === 'insert' ? 4 : 3);
      if (action === 'drag') expect(nodes[1].anchor).toEqual({ x: 48, y: 24 }); expect(JSON.stringify(f.s.document)).toBe(before);
    });
    it.each(['document-revision','selection','path-protection'] as const)('[change] ' + action + ' refuses late %s after acquiring the owned lock', async reason => {
      const f = editing(); let unlock!: (reply: LockReply) => void; f.acquire.mockReturnValueOnce(new Promise<LockReply>(resolve => { unlock = resolve; }));
      const pending = f.start(action); await f.drain(); expect(f.acquire).toHaveBeenCalledOnce();
      if (reason === 'document-revision') f.state.snapshot.activeDocument = { ...f.s.document, revision: f.s.document.revision + 1 };
      if (reason === 'selection') f.state.selectedEntityIds = [];
      if (reason === 'path-protection') f.s.path.locked = true;
      const before = JSON.stringify(f.state.snapshot.activeDocument); unlock({ acquired: true, lockId: 'late-owned-lock' }); await pending; await f.drain();
      expect(f.backend).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.release).toHaveBeenCalledExactlyOnceWith('late-owned-lock'); expect(JSON.stringify(f.state.snapshot.activeDocument)).toBe(before);
    });
    it.each(['unmounted','detached','tool','document-id'] as const)(action + ' retains late %s ownership refusal and releases its owned lock', async reason => {
      const f = editing(); let unlock!: (reply: LockReply) => void; f.acquire.mockReturnValueOnce(new Promise<LockReply>(resolve => { unlock = resolve; }));
      const pending = f.start(action); await f.drain(); expect(f.acquire).toHaveBeenCalledOnce();
      if (reason === 'unmounted') f.mountedRef.current = false;
      if (reason === 'detached') f.canvas.isConnected = false;
      if (reason === 'tool') f.state.selectedTool = 'select';
      if (reason === 'document-id') f.state.snapshot.activeDocument = { ...f.s.document, id: 'another-document' };
      unlock({ acquired: true, lockId: 'retired-owned-lock' }); await pending; await f.drain();
      expect(f.backend).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('retired-owned-lock');
    });
  }

  it.each(['revision','selection','protection'] as const)('[change] conversion rechecks %s after the preceding gesture finishes and before requesting a lock', async reason => {
    const f = editing(); let finishPrevious!: () => void; f.pointerFinishRef.current = new Promise<void>(resolve => { finishPrevious = resolve; });
    const pending = f.start('convert'); expect(f.acquire).not.toHaveBeenCalled();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.s.document, revision: f.s.document.revision + 1 };
    if (reason === 'selection') f.state.selectedEntityIds = [];
    if (reason === 'protection') f.s.layer.locked = true;
    finishPrevious(); await pending; await f.drain(); expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.backend).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
    expect(f.release).toHaveBeenCalledTimes(finalSubject ? 0 : 1);
  });
  it('[change] gesture tokens keep scalar revisions when a mutable source fixture changes', async () => {
    const f = editing(); f.down(f.event(40,20)); const gesture = f.gestureRef.current;
    if (finalSubject) expect(gesture.nodeEditSource).toMatchObject({ documentId: f.s.document.id, documentRevision: 0, pathId: 'path', pathRevision: 0, selection: f.selection });
    f.s.document.revision = 1; f.gestureRef.current = { ...gesture, end: f.point(48,24) }; await f.finish(f.event(48,24)); await f.drain();
    expect(f.backend).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-node-lock');
  });
  it('retains stationary node release without requiring a source token or applying a transaction', async () => {
    const f = editing(), point = f.point(40,20); f.gestureRef.current = { kind: 'node', start: point, end: point, pathObject: {}, pathNodeIndex: 0, pathPointKind: 'anchor', lockPromise: Promise.resolve({ acquired: true, lockId: 'stationary-lock' }) };
    await f.finish(f.event(40,20)); expect(f.backend).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('stationary-lock');
  });
  it.each(actions)('%s retains lock refusal without applying or releasing an unowned lock', async action => {
    const f = editing(); f.acquire.mockResolvedValueOnce({ acquired: false }); await f.start(action); await f.drain(); expect(f.acquire).toHaveBeenCalledOnce(); expect(f.backend).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled();
  });
  it.each(actions)('%s retains a rejected apply reply and still releases the owned lock', async action => {
    const f = editing(), before = JSON.stringify(f.s.document); f.backend.mockResolvedValue(false); await f.start(action); await f.drain();
    expect(f.backend).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-node-lock'); expect(JSON.stringify(f.s.document)).toBe(before);
  });
  it('[change] keeps a primary protected path instead of retargeting a later eligible selection', async () => {
    const f = editing(); f.s.path.locked = true; const other: PathObject = { ...structuredClone(f.s.path), id: 'other-path', locked: false };
    f.s.document.objects[other.id] = other; f.s.layer.objectIds.push(other.id); f.state.selectedEntityIds = [f.s.path.id, other.id]; await f.start('convert'); await f.drain();
    expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 0 : 1); if (!finalSubject) expect(f.acquire).toHaveBeenCalledWith({ documentId: f.s.document.id, objectIds: [f.s.path.id] }); expect(f.selected).not.toHaveBeenCalled();
  });
  it.each(['defaultPrevented','detached','unmounted','wrong-tool'] as const)('retains %s initial conversion refusal', async reason => {
    const f = editing(); if (reason === 'detached') f.canvas.isConnected = false; if (reason === 'unmounted') f.mountedRef.current = false; if (reason === 'wrong-tool') f.state.selectedTool = 'select';
    await f.double(f.event(40,20,reason === 'defaultPrevented' ? { defaultPrevented: true } : {})); expect(f.acquire).not.toHaveBeenCalled(); expect(f.backend).not.toHaveBeenCalled();
  });
});
