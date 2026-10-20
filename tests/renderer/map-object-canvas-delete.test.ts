import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasOperationSchema, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasOperation, type MapObject, type PixelDocument, type PixelTilemap, type TilemapLayer } from '@aidraw/core';
import { prepareMapObjectKeyboardDelete } from '../../src/renderer/map-object-keyboard-delete';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { pixelSelectionNudgeOffset } from '../../src/renderer/shortcuts';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';

const subject = process.env.AIDRAW_MAP_OBJECT_CANVAS_DELETE_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted map-object deletion subject is required.');
const finalSubject = subject === 'final';
const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>(); let framePredicate = '';
function locate(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) expressions.set(node.name.text, node.initializer.getText(tree));
  if (ts.isCallExpression(node) && node.expression.getText(tree) === 'createSpriteFrameActionGuard') framePredicate = node.arguments[0].getText(tree);
  ts.forEachChild(node, locate);
}
locate(tree);
function evaluate(expression: string, context: Record<string, any>): any {
  const code = ts.transpileModule('const actual = (' + expression + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;
  return runInNewContext('(() => {' + code + ';return actual;})()', context);
}
function callback(name: string, context: Record<string, any>, optional = false): any {
  const expression = expressions.get(name);
  if (!expression) { if (optional) return () => undefined; throw new Error('Missing actual canvas callback ' + name); }
  return evaluate(expression, context);
}
const kinds = ['rectangle', 'ellipse', 'polygon', 'polyline', 'tile'] as const;
const keys = ['Delete', 'Backspace'] as const;
const orientations = ['orthogonal', 'isometric'] as const;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function transaction(document: PixelDocument, operations: CanvasOperation[], expectedDocumentRevision = document.revision) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Delete fixture transaction', operations, expectedDocumentRevision });
}
function fixture(kind: MapObject['type'] = 'rectangle', orientation: PixelTilemap['orientation'] = 'orthogonal', collision = false) {
  const initial = createPixelDocument('tilemap'), initialMap = initial.pixelAssets[initial.activeAssetId] as PixelTilemap, draft = structuredClone(initialMap), ground = draft.layers[draft.layerIds[0]];
  draft.orientation = orientation;
  const base = { id: collision ? 'objects' : 'shared-object', x: -3.5, y: 7.25, properties: { authored: 'retained', flag: false } };
  const object: MapObject = kind === 'tile' ? { ...base, type: kind, gid: 0x80000001, width: 16, height: 16, rotation: 30, name: 'Tile marker', className: 'Marker' }
    : kind === 'rectangle' || kind === 'ellipse' ? { ...base, type: kind, width: 8, height: 10 }
    : { ...base, type: kind, points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 4, y: 10 }] };
  const sibling: MapObject = { id: 'sibling', type: 'rectangle', x: 2, y: 4, width: 4, height: 6, properties: { exact: true } };
  const layer: TilemapLayer = { ...structuredClone(ground), id: 'objects', name: 'Objects', type: 'object', objects: [object, sibling], offsetX: 9, offsetY: -5, parentId: 'group' };
  delete layer.chunks;
  const group: TilemapLayer = { ...structuredClone(ground), id: 'group', name: 'Group', type: 'group', childIds: [layer.id], offsetX: 12, offsetY: -7 };
  delete group.chunks;
  const other: TilemapLayer = { ...structuredClone(layer), id: 'other-objects', name: 'Other objects' }; delete other.parentId;
  draft.layers[layer.id] = layer; draft.layers[group.id] = group; draft.layers[other.id] = other; draft.layerIds.push(group.id, other.id);
  const seed: CanvasOperation = { kind: 'pixel.asset.replace', asset: draft, expectedRevision: initialMap.revision };
  expect(CanvasOperationSchema.safeParse(seed).success).toBe(true);
  const document = transaction(initial, [seed]).document as PixelDocument, map = document.pixelAssets[draft.id] as PixelTilemap;
  const selectedOwner = { documentId: document.id, mapId: map.id, layerId: layer.id, objectId: object.id };
  const state = { document: document as PixelDocument, entity: object.id as string | undefined, owner: selectedOwner as typeof selectedOwner | undefined, tool: 'select' };
  const selection: { x: number; y: number }[] = [], selectionRef = { current: selection }, epoch = { current: 0 }, mountedRef = { current: true };
  const dom: Record<string, any> = { body: {}, activeElement: undefined, hasFocus: vi.fn(() => true) }, canvas: Record<string, any> = { isConnected: true, ownerDocument: dom };
  dom.activeElement = canvas;
  const canvasRef = { current: canvas as Record<string, any> | null }, pendingRef = { current: undefined as object | undefined }, startRef = { current: undefined };
  const cancelGesture = vi.fn(async () => { epoch.current++; pendingRef.current = undefined; });
  const acquire = vi.fn(async (): Promise<{ acquired: boolean; lockId?: string; reason?: string }> => ({ acquired: true, lockId: 'owned' }));
  const release = vi.fn(async (): Promise<void> => undefined), notify = vi.fn(), transformSelection = vi.fn(async () => undefined);
  let applied: ReturnType<typeof applyTransaction> | undefined;
  const commit = (operations: CanvasOperation[], revision: number) => { applied = transaction(state.document, operations, revision); state.document = applied.document as PixelDocument; return true; };
  const apply = vi.fn(async (_label: string, operations: CanvasOperation[], revision: number): Promise<boolean> => commit(operations, revision));
  const selectLayer = vi.fn((id: string) => { state.entity = id; state.owner = undefined; });
  const context: Record<string, any> = {
    document, tilemap: map, sprite: undefined, tool: 'select', selectedEntityId: object.id, selectedMapObjectOwner: selectedOwner, activeFrameId: undefined,
    selection, selectionRef, gestureEpochRef: epoch, globalThis: { document: dom }, canvasRef, mountedRef, hasTimeline: false, startRef,
    mapObjectGestureRef: { current: undefined }, lockPromiseRef: { current: undefined }, selectionOffsetRef: { current: undefined }, selectionNudgePendingRef: pendingRef,
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: state.document }, selectedEntityId: state.entity, selectedMapObjectOwner: state.owner, selectedTool: state.tool }) },
    cancelGesture, pauseFramePlayback: vi.fn(), pixelSelectionActionMatches, pixelSelectionNudgeOffset, transformSelection, notify,
    prepareMapObjectKeyboardDelete, prepareMapObjectNudge: () => undefined, applyGuarded: apply, setSelectedEntity: selectLayer,
    window: { aidraw: { acquireHumanLock: acquire, releaseHumanLock: release } },
  };
  const frameActions = createSpriteFrameActionGuard(evaluate(framePredicate, context)); frameActions.attach(); context.frameActions = frameActions;
  for (const name of ['readGestureContext', 'selectionActionCurrent', 'beginSelectionAction']) context[name] = callback(name, context);
  const prepare = vi.fn(callback('prepareMapObjectDelete', context, !finalSubject)); context.prepareMapObjectDelete = prepare;
  const run = callback('onCanvasKeyDown', context);
  const event = (key: string = 'Delete'): Record<string, any> => {
    const e: Record<string, any> = { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, defaultPrevented: false, target: canvas, currentTarget: canvas,
      nativeEvent: { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false }, stopPropagation: vi.fn() };
    e.preventDefault = vi.fn(() => { e.defaultPrevented = true; }); return e;
  };
  const liveMap = () => state.document.pixelAssets[map.id] as PixelTilemap;
  const undo = () => applyTransaction(state.document, applied!.inverse);
  return { document, map, layer: map.layers[layer.id], group: map.layers[group.id], other: map.layers[other.id], ground: map.layers[ground.id], object: map.layers[layer.id].objects![0], state,
    selectionRef, epoch, mountedRef, dom, canvas, canvasRef, pendingRef, frameActions, cancelGesture, acquire, release, notify, transformSelection, apply, selectLayer, context, prepare, run, event, liveMap, commit, undo };
}
type Fixture = ReturnType<typeof fixture>;
const refusals: { name: string; change: (f: Fixture, e: Record<string, any>) => void }[] = [
  { name: 'body focus', change: f => { f.dom.activeElement = f.dom.body; } },
  { name: 'other focus', change: f => { f.dom.activeElement = {}; } },
  { name: 'background window', change: f => { f.dom.hasFocus.mockReturnValue(false); } },
  { name: 'unregistered canvas', change: f => { f.canvasRef.current = null; } },
  { name: 'replaced canvas', change: f => { f.canvasRef.current = { isConnected: true, ownerDocument: f.dom }; } },
  { name: 'foreign document', change: f => { f.canvas.ownerDocument = { activeElement: f.canvas, hasFocus: () => true }; } },
  { name: 'unmounted', change: f => { f.mountedRef.current = false; } },
  { name: 'retired frame owner', change: f => { f.frameActions.detach(); } },
  { name: 'handled', change: (_f, e) => { e.defaultPrevented = true; } },
  { name: 'composing', change: (_f, e) => { e.nativeEvent.isComposing = true; } },
  { name: 'nested target', change: (_f, e) => { e.target = {}; } },
  { name: 'disconnected', change: f => { f.canvas.isConnected = false; } },
  ...['altKey', 'ctrlKey', 'metaKey', 'shiftKey'].map(name => ({ name, change: (_f: Fixture, e: Record<string, any>) => { e[name] = e.nativeEvent[name] = true; } })),
];
const selectionRefusals: { name: string; change: (f: Fixture) => void }[] = [
  { name: 'changed revision', change: f => { f.state.document = { ...f.document, revision: f.document.revision + 1 }; } },
  { name: 'changed entity', change: f => { f.state.entity = 'sibling'; } },
  { name: 'changed scoped owner', change: f => { f.state.owner = { ...f.state.owner!, layerId: f.other.id }; } },
  { name: 'changed tool', change: f => { f.state.tool = 'hand'; } },
  { name: 'non-select tool', change: f => { f.context.tool = f.state.tool = 'pencil'; } },
  ...['none', 'layer', 'missing'].map(name => ({ name, change: (f: Fixture) => { f.context.selectedMapObjectOwner = f.state.owner = undefined; f.context.selectedEntityId = f.state.entity = name === 'none' ? undefined : name === 'layer' ? f.ground.id : 'absent'; } })),
];
const protectedSources: { name: string; change: (f: Fixture) => void }[] = [
  { name: 'locked layer', change: f => { f.layer.locked = true; } },
  { name: 'hidden layer', change: f => { f.layer.visible = false; } },
  { name: 'locked parent', change: f => { f.group.locked = true; } },
  { name: 'hidden parent', change: f => { f.group.visible = false; } },
  { name: 'unattached root', change: f => { f.map.layerIds = [f.ground.id, f.other.id]; } },
  { name: 'duplicate inside layer', change: f => { f.layer.objects!.push(structuredClone(f.object)); } },
  { name: 'missing parent', change: f => { f.layer.parentId = 'absent'; } },
  { name: 'cyclic ancestry', change: f => { f.group.parentId = f.group.id; } },
];
const retirements: { name: string; change: (f: Fixture) => void }[] = [
  { name: 'epoch', change: f => { f.epoch.current++; } },
  { name: 'selection owner', change: f => { f.state.owner = { ...f.state.owner!, layerId: f.other.id }; } },
  { name: 'revision', change: f => { f.state.document = { ...f.document, revision: f.document.revision + 1 }; } },
  { name: 'document', change: f => { f.state.document = createPixelDocument('sprite'); } },
  { name: 'asset', change: f => { f.state.document = { ...f.document, activeAssetId: 'other-asset' }; } },
  { name: 'mount', change: f => { f.mountedRef.current = false; } },
];
describe('focused canvas map-object deletion through actual source and canonical transactions', () => {
  for (const orientation of orientations) for (const kind of kinds) for (const key of keys) it('[change] ' + orientation + ' ' + kind + ' ' + key + ' deletes one scoped object with Undo/Redo', async () => {
    const f = fixture(kind, orientation), before = structuredClone(f.document), e = f.event(key);
    f.run(e); await flush();
    expect(e.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(e.stopPropagation).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.transformSelection).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled();
    expect(f.document).toEqual(before);
    if (finalSubject) {
      expect(f.acquire).toHaveBeenCalledExactlyOnceWith({ documentId: f.document.id, objectIds: [f.map.id] }); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
      expect(f.liveMap().layers[f.layer.id].objects).toEqual([f.layer.objects![1]]); expect(f.liveMap().layers[f.other.id]).toEqual(f.other); expect(f.liveMap().layers[f.group.id]).toEqual(f.group);
      expect(f.liveMap().layers[f.ground.id]).toEqual(f.ground); expect(f.selectLayer).toHaveBeenCalledExactlyOnceWith(f.layer.id);
      const call = f.apply.mock.calls[0]; expect(call[0]).toBe('Delete map object'); expect(call[2]).toBe(f.document.revision);
      expect(CanvasOperationSchema.safeParse(call[1][0]).success).toBe(true); expect(call[1][0]).toMatchObject({ kind: 'pixel.tilemap.objects.replace', mapId: f.map.id, layerId: f.layer.id, expectedRevision: f.map.revision });
      const undone = f.undo(); expect((undone.document as PixelDocument).pixelAssets[f.map.id]).toMatchObject({ layers: { [f.layer.id]: { objects: f.layer.objects } } });
      const redone = applyTransaction(undone.document, undone.inverse).document as PixelDocument; expect((redone.pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects).toEqual([f.layer.objects![1]]);
    } else expect(f.state.document).toEqual(before);
    expect(f.pendingRef.current).toBeUndefined();
  });
  for (const spec of refusals) it('leaves ' + spec.name + ' input with its owner', async () => {
    const f = fixture(), e = f.event(); spec.change(f, e); const before = structuredClone(f.state.document); f.run(e); await flush();
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.selectLayer).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before);
  });
  for (const spec of selectionRefusals) it('refuses ' + spec.name + ' before command work', async () => {
    const f = fixture(); spec.change(f); const e = f.event(), before = structuredClone(f.state.document); f.run(e); await flush();
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled(); expect(f.selectLayer).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before);
  });
  for (const spec of protectedSources) it('[change] refuses ' + spec.name + ' without mutation', async () => {
    const f = fixture(); spec.change(f); const e = f.event(), before = structuredClone(f.state.document); f.run(e); await flush();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.selectLayer).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before);
    expect(e.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0);
  });
  for (const spec of retirements) it('[change] retires ' + spec.name + ' while awaiting the lock', async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId: string }>(); f.acquire.mockReturnValueOnce(lock.promise); f.run(f.event()); spec.change(f); const before = structuredClone(f.state.document);
    lock.resolve({ acquired: true, lockId: 'late-owned' }); await flush();
    expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.release).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.apply).not.toHaveBeenCalled(); expect(f.selectLayer).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before);
  });
  for (const withId of [false, true]) it('[change] refuses a denied lock ' + withId + ' and releases only its returned ID', async () => {
    const f = fixture(); f.acquire.mockResolvedValueOnce({ acquired: false, reason: 'Busy', ...(withId ? { lockId: 'denied-owned' } : {}) }); f.run(f.event()); await flush();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.release).toHaveBeenCalledTimes(finalSubject && withId ? 1 : 0); expect(f.selectLayer).not.toHaveBeenCalled(); expect(f.state.document).toEqual(f.document);
  });
  it('[change] consumes an owned repeat without starting deletion', async () => {
    const f = fixture(), e = f.event(); e.repeat = true; f.run(e); await flush(); expect(e.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('[change] retains one pending command when another Delete arrives', async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId: string }>(); f.acquire.mockReturnValueOnce(lock.promise); f.run(f.event()); f.run(f.event('Backspace'));
    expect(f.acquire).toHaveBeenCalledTimes(finalSubject ? 1 : 0); lock.resolve({ acquired: true, lockId: 'owned' }); await flush(); expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.pendingRef.current).toBeUndefined();
  });
  it('[change] Escape retires a deletion waiting for its lock', async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId: string }>(); f.acquire.mockReturnValueOnce(lock.promise); f.run(f.event()); const escape = f.event('Escape'); f.run(escape); lock.resolve({ acquired: true, lockId: 'late-owned' }); await flush();
    expect(escape.preventDefault).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.selectLayer).not.toHaveBeenCalled(); expect(f.state.document).toEqual(f.document);
  });
  it('[change] preserves a later scoped choice after a committed deletion', async () => {
    const f = fixture(); f.apply.mockImplementationOnce(async (_label, operations, revision) => { const result = f.commit(operations, revision); f.state.owner = { ...f.state.owner!, layerId: f.other.id }; return result; });
    f.run(f.event()); await flush(); expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.selectLayer).not.toHaveBeenCalled();
    expect(f.liveMap().layers[f.other.id]).toEqual(f.other); if (finalSubject) expect(f.state.owner?.layerId).toBe(f.other.id);
  });
  for (const failure of ['revision conflict', 'false reply', 'exception'] as const) it('[change] preserves the object on ' + failure, async () => {
    const f = fixture();
    f.apply.mockImplementationOnce(async (_label, operations, revision) => { if (failure === 'false reply') return false; if (failure === 'exception') throw new Error('Transport failed'); f.state.document = { ...f.document, revision: f.document.revision + 1 }; return f.commit(operations, revision); });
    f.run(f.event()); await flush(); expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.release).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.selectLayer).not.toHaveBeenCalled(); expect(f.liveMap().layers[f.layer.id].objects).toEqual(f.layer.objects);
    expect(f.notify).toHaveBeenCalledTimes(finalSubject && failure !== 'false reply' ? 1 : 0);
  });
  it('[change] supports one unambiguous legacy bare object selection', async () => {
    const f = fixture(); f.context.selectedMapObjectOwner = f.state.owner = undefined; f.other.objects = []; f.run(f.event()); await flush();
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); if (finalSubject) expect(f.liveMap().layers[f.layer.id].objects).toEqual([f.layer.objects![1]]);
  });
  it('[change] scopes an object whose ID equals its containing layer ID', async () => {
    const f = fixture('rectangle', 'orthogonal', true); f.run(f.event()); await flush(); expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 1 : 0); if (finalSubject) expect(f.liveMap().layers[f.layer.id].objects).toEqual([f.layer.objects![1]]); expect(f.liveMap().layers[f.other.id]).toEqual(f.other);
  });
  it('[change] refuses ambiguous legacy IDs across layers', async () => {
    const f = fixture(); f.context.selectedMapObjectOwner = f.state.owner = undefined; f.run(f.event()); await flush(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledTimes(finalSubject ? 1 : 0); expect(f.state.document).toEqual(f.document);
  });
  it('keeps an explicit layer choice when its ID equals an object ID', async () => {
    const f = fixture('rectangle', 'orthogonal', true); f.context.selectedMapObjectOwner = f.state.owner = undefined; const e = f.event(); f.run(e); await flush();
    expect(e.preventDefault).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled();
  });
});
