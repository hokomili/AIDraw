
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CollisionShape, type MapObject, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { deleteMapObjectPoint, insertMapObjectPoint, moveMapObjectPoint, transformMapObject } from '../../src/common/map-objects';
import { pixelGestureContextMatches, runCurrentPixelLockAction } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { isMapCanvasTool } from '../../src/renderer/map-tool-availability';
import { requireWritableTileObject } from '../../src/common/tile-object-authoring';
import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';
import { DocumentService } from '../../src/main/document-service';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const expressions = new Map<string, string>();
function visit(node: ts.Node) { if (ts.isVariableDeclaration(node) && node.initializer) expressions.set(node.name.getText(parsed), node.initializer.getText(parsed)); if (ts.isFunctionDeclaration(node) && node.name?.text === 'previewMapObject') expressions.set(node.name.text, node.getText(parsed)); ts.forEachChild(node, visit); } visit(parsed);
const frameOwnerPredicate = expressions.get('frameActions')!.slice(expressions.get('frameActions')!.indexOf('createSpriteFrameActionGuard(') + 'createSpriteFrameActionGuard('.length, expressions.get('frameActions')!.indexOf(', (retire)'));
function evaluate(name: string, context: Record<string, unknown>): (...args: any[]) => Promise<void> {
  const expression = expressions.get(name); if (!expression) throw new Error('Missing callback ' + name);
  const value = name === 'previewMapObject' ? `${expression}; const callback = previewMapObject;` : `const callback = (${expression});`;
  return runInNewContext(`(() => { ${ts.transpileModule(value, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context);
}
type Action = 'shape move' | 'shape resize' | 'tile move' | 'tile resize' | 'point move' | 'point insert' | 'point delete';
function fixture(action: Action, large = false, nested = false) {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const tileLayer = map.layers[map.layerIds[0]];
  const shape: CollisionShape = { id: 'target', type: action.startsWith('point') ? 'polygon' : 'rectangle', x: 2, y: 4, width: 8, height: 10, properties: { name: '入口', flag: false, n: 0 }, ...(action.startsWith('point') ? { points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 10 }, { x: 0, y: 10 }] } : {}) };
  const object: MapObject = action.startsWith('tile') ? { id: shape.id, type: 'tile', gid: 0xa0000001, x: 2, y: 4, width: 16, height: 16, rotation: 17, name: 'Tile', className: 'Marker', properties: shape.properties } : shape;
  const sibling = { ...structuredClone(shape), id: 'sibling', type: 'ellipse' as const }; delete sibling.points;
  const layer = { ...structuredClone(tileLayer), id: 'objects', type: 'object' as const, objects: [object, sibling] }; delete layer.chunks; map.layers[layer.id] = layer; map.layerIds.push(layer.id);
  if (nested) { const group = { ...structuredClone(tileLayer), id: 'group', type: 'group' as const, childIds: [layer.id] }; delete group.chunks; layer.parentId = group.id; map.layers[group.id] = group; map.layerIds = [tileLayer.id, group.id]; }
  const sprite = createPixelSprite('Source', 16, 16); const tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1); document.assetIds.push(sprite.id, tileset.id); document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset; map.tilesetIds = [tileset.id];
  if (large) { map.width = map.height = 704; const bytes = Buffer.alloc(4096); for (let i = 0; i < 1024; i++) bytes.writeUInt32LE(1, i * 4); const data = bytes.toString('base64'); for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) tileLayer.chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  const gesture = { layerId: layer.id, objectId: object.id, mode: action.endsWith('resize') ? 'resize' : action === 'point move' ? 'point' : 'move', pointIndex: 1, original: object, start: { x: 0, y: 0 }, current: { x: 3, y: 5 }, lockPromise: Promise.resolve({ acquired: true, lockId: 'owned' }) };
  const current = { context: { documentId: document.id, documentRevision: document.revision, activeAssetId: map.id, assetId: map.id, entityId: object.id, tool: 'select' }, selection: [] as { x: number; y: number }[], epoch: 1 }; const captured = { current: { ...current.context } as typeof current.context | undefined }; const epoch = { current: 1 };
  const mountedRef = { current: true }; let live = document; const apply = vi.fn<(label: string, operations: CanvasOperation[], revision: number) => Promise<boolean>>(async () => true); const release = vi.fn(async () => undefined); const notify = vi.fn(); const setMapObjectGesture = vi.fn();
  const context: Record<string, any> = { document, tilemap: map, sprite: undefined, mountedRef, tool: 'select', isMapCanvasTool, onPointerMove: vi.fn(), cancelGesture: vi.fn(), panGestureRef: {}, gestureContextRef: captured, startRef: {}, mapObjectGestureRef: { current: gesture }, selectionOffsetRef: {}, lockPromiseRef: {}, previewRef: { current: [] }, bulkPreviewRef: {}, stampPreviewRef: {}, tileStampPreviewRef: {}, gestureEpochRef: epoch,
    pixelGestureContextMatches, readGestureContext: () => current.context, setMapObjectGesture, mapObjectLayerWriteError, requireWritableTileObject, mapObjectReplacementOperation, applyGuarded: apply, notify, structuredClone,
    window: { aidraw: { acquireHumanLock: async () => ({ acquired: true, lockId: 'owned' }), releaseHumanLock: release } }, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) },
    beginSelectionAction: () => ({ context: { ...current.context }, selection: current.selection, epoch: current.epoch }), selectionActionCurrent: (action: any) => pixelSelectionActionMatches(action, current), runCurrentPixelLockAction,
  };
  const frameActions = createSpriteFrameActionGuard(runInNewContext(ts.transpileModule(`const callback = (${frameOwnerPredicate});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '; callback', context)); frameActions.attach(); context.frameActions = frameActions;
  context.previewMapObject = evaluate('previewMapObject', { transformMapObject, moveMapObjectPoint });
  const finish = evaluate('finish', context); const editPoint = evaluate('editMapPoint', context);
  const run = () => action === 'point insert' ? editPoint(layer.id, insertMapObjectPoint(shape, 0, { x: 6, y: 4 }), 'Insert map object point') : action === 'point delete' ? editPoint(layer.id, deleteMapObjectPoint(shape, 1), 'Delete map object point') : finish({ pointerId: 1, currentTarget: { hasPointerCapture: () => true, releasePointerCapture: vi.fn() } });
  return { document, map, layer, object, shape, sibling, mountedRef, frameActions, gesture, current, captured, epoch, context, apply, release, notify, run, setLive: (next: PixelDocument) => { live = next; } };
}

describe('production canvas map-object callback capacity', () => {
  it.each(['epoch', 'selection', 'tool', 'document identity', 'map revision', 'locked layer', 'locked group'])('retires a waiting gesture after changed %s and releases its lock', async (condition) => {
    const f = fixture('shape move', false, true); let grant!: (value: { acquired: boolean; lockId: string }) => void; f.gesture.lockPromise = new Promise((resolve) => { grant = resolve; }); const pending = f.run();
    if (condition === 'epoch') f.epoch.current++;
    if (condition === 'selection') f.current.context.entityId = 'sibling';
    if (condition === 'tool') f.current.context.tool = 'pencil';
    if (condition === 'document identity') f.setLive({ ...f.document, id: 'other' });
    if (condition === 'map revision') { const next = structuredClone(f.document); next.pixelAssets[f.map.id].revision++; f.setLive(next); }
    if (condition === 'locked layer') f.layer.locked = true;
    if (condition === 'locked group') f.map.layers.group.locked = true;
    grant({ acquired: true, lockId: 'owned' }); await pending; expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
  });
  it.each(['epoch', 'selection', 'tool'])('retires a waiting explicit point edit after changed %s', async (condition) => {
    const f = fixture('point insert'); let grant!: (value: { acquired: boolean; lockId: string }) => void; f.context.window.aidraw.acquireHumanLock = () => new Promise((resolve) => { grant = resolve; }); const pending = f.run();
    if (condition === 'epoch') f.current.epoch++;
    if (condition === 'selection') f.current.context.entityId = 'sibling';
    if (condition === 'tool') f.current.context.tool = 'pencil';
    grant({ acquired: true, lockId: 'owned' }); await pending; expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
  });
  it.each(['shape move', 'point insert'] as const)('releases the %s lock after an uncertain commit without replay', async (action) => {
    const f = fixture(action); f.apply.mockRejectedValue(new Error('Lost reply')); if (action === 'shape move') await expect(f.run()).rejects.toThrow('Lost reply'); else { await f.run(); expect(f.notify).toHaveBeenCalledOnce(); } expect(f.apply).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
  });
  it('consumes a duplicate pointer completion while its first commit is pending', async () => {
    const f = fixture('tile resize'); let finish!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise((resolve) => { finish = resolve; })); const first = f.run(); await Promise.resolve(); await f.run(); expect(f.apply).toHaveBeenCalledOnce(); finish(true); await first; expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
  });
  it('retains the complete-map request and existing refusal for unsupported prior fields', async () => {
    const f = fixture('shape move', true); (f.object as any).legacy = { exact: true }; await f.run(); const [label, operations, expectedDocumentRevision] = f.apply.mock.calls[0]; expect(operations[0].kind).toBe('pixel.asset.replace');
    const root = await mkdtemp(join(tmpdir(), 'aidraw-map-canvas-legacy-')); const service = new DocumentService(new RecoveryJournal(root), 'test'); service.addDocument(f.document);
    try { const before = service.getDocument(f.document.id); const request = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, operations, expectedDocumentRevision, createdAt: nowIso() }; const reply = await service.apply(request); expect(reply, JSON.stringify(reply)).toMatchObject({ status: 'conflict', message: expect.stringContaining('Invalid input') }); expect(service.getDocument(f.document.id)).toEqual(before); expect(service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); }
    finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
  for (const large of [true, false]) for (const nested of [false, true]) it.each<Action>(['shape move', 'shape resize', 'tile move', 'tile resize', 'point move', 'point insert', 'point delete'])(`${large ? 'large capacity' : 'small control'} / ${nested ? 'group' : 'root'} / %s retains exact canonical history`, async (action) => {
    const f = fixture(action, large, nested); await f.run(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); const [label, operations, expectedDocumentRevision] = f.apply.mock.calls[0];
    const root = await mkdtemp(join(tmpdir(), 'aidraw-map-canvas-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); service.addDocument(f.document);
    try {
      const reply = await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, operations, expectedDocumentRevision, createdAt: nowIso() }); expect(reply, JSON.stringify({ reply, bytes: Buffer.byteLength(JSON.stringify(operations)) })).toMatchObject({ status: 'committed' });
      const observed = () => { const pixel = service.getDocument(f.document.id)!; if (pixel.kind !== 'pixel') throw new Error('Expected pixel'); return pixel.pixelAssets[f.map.id] as PixelTilemap; }; const changed = observed(); const next = changed.layers[f.layer.id].objects![0];
      const expected = action.endsWith('move') && action !== 'point move' ? { ...f.object, x: 5, y: 9 } : action.endsWith('resize') ? { ...f.object, width: f.object.width! + 3, height: f.object.height! + 5 } : action === 'point move' ? { ...f.shape, points: [{ x: 0, y: 0 }, { x: 11, y: 5 }, { x: 8, y: 10 }, { x: 0, y: 10 }] } : action === 'point insert' ? { ...f.shape, points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 10 }, { x: 0, y: 10 }] } : { ...f.shape, points: [{ x: 0, y: 0 }, { x: 8, y: 10 }, { x: 0, y: 10 }] };
      expect(next).toEqual(expected); expect(changed.layers).toEqual({ ...f.map.layers, [f.layer.id]: { ...f.layer, objects: [next, f.sibling] } }); expect(f.map.layers[f.layer.id].objects).toEqual([f.object, f.sibling]);
      expect((await service.undo(f.document.id)).status).toBe('committed'); expect(observed().layers).toEqual(f.map.layers); expect((await service.redo(f.document.id)).status).toBe('committed'); expect(observed().layers).toEqual(changed.layers);
      const trace = await traces.list(f.document.id); expect(trace).toHaveLength(3); if (large) expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});

const pointActions = ['point insert', 'point delete'] as const;
const pointRetirements = ['unmounted', 'detached', 'other-document', 'other-asset'] as const;
type PointFixture = ReturnType<typeof fixture>;
function pointDeferred<T>() { let resolve!: (value: T) => void, reject!: (reason: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
function retirePoint(f: PointFixture, reason: typeof pointRetirements[number]) {
  if (reason === 'unmounted') f.mountedRef.current = false;
  else if (reason === 'detached') f.frameActions.detach();
  else if (reason === 'other-document') f.setLive(createPixelDocument('sprite'));
  else f.setLive({ ...f.document, activeAssetId: f.document.assetIds.find(id => f.document.pixelAssets[id].type === 'sprite')! });
}
async function waitingPointFailure(f: PointFixture, phase: 'acquire' | 'commit' | 'release') {
  const lock = pointDeferred<{ acquired: boolean; lockId: string }>(), completion = pointDeferred<boolean>(), dispatched = pointDeferred<void>();
  f.context.window.aidraw.acquireHumanLock = () => lock.promise;
  f.apply.mockImplementation(() => { dispatched.resolve(); return completion.promise; });
  const pending = f.run();
  if (phase !== 'acquire') { lock.resolve({ acquired: true, lockId: 'owned' }); await dispatched.promise; }
  const fail = () => {
    if (phase === 'acquire') lock.reject(new Error('Lost acquisition reply'));
    else if (phase === 'commit') completion.reject(new Error('Lost commit reply'));
    else { f.release.mockRejectedValueOnce(new Error('Lost release reply')); completion.resolve(false); }
  };
  return { pending, fail };
}
function commitPoint(f: PointFixture) {
  let applied: ReturnType<typeof applyTransaction> | undefined;
  f.apply.mockImplementation(async (label, operations, expectedDocumentRevision) => {
    applied = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, operations, expectedDocumentRevision, createdAt: nowIso() });
    f.setLive(applied.document as PixelDocument); f.current.context.documentRevision = applied.document.revision; return true;
  });
  return () => { if (!applied) throw new Error('Missing point commit'); return applied; };
}
function expectedPointObjects(f: PointFixture, action: typeof pointActions[number]) {
  const points = action === 'point insert' ? [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 10 }, { x: 0, y: 10 }] : [{ x: 0, y: 0 }, { x: 8, y: 10 }, { x: 0, y: 10 }];
  return [{ ...f.shape, points }, f.sibling];
}
describe('map point failure source ownership', () => {
  it.each(pointActions.flatMap(action => pointRetirements.flatMap(reason => (['acquire', 'commit', 'release'] as const).map(phase => ({ action, reason, phase })))))('keeps retired $action $phase uncertainty quiet after $reason', async ({ action, reason, phase }) => {
    const f = fixture(action), before = structuredClone(f.document), waiting = await waitingPointFailure(f, phase); retirePoint(f, reason); expect(f.frameActions.isCurrent()).toBe(false); waiting.fail(); await waiting.pending;
    expect(f.notify).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledTimes(phase === 'acquire' ? 0 : 1); expect(f.release).toHaveBeenCalledTimes(phase === 'acquire' ? 0 : 1);
    if (phase !== 'acquire') expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
    expect(f.document).toEqual(before); expect(f.context.cancelGesture).not.toHaveBeenCalled();
  });
  it.each(pointActions.flatMap(action => (['acquire', 'commit', 'release'] as const).map(phase => ({ action, phase }))))('retains current $action $phase uncertainty without replay', async ({ action, phase }) => {
    const f = fixture(action), before = structuredClone(f.document), waiting = await waitingPointFailure(f, phase); waiting.fail(); await waiting.pending;
    expect(f.frameActions.isCurrent()).toBe(true); expect(f.notify).toHaveBeenCalledExactlyOnceWith('Could not confirm the map-point update. Check the object before trying again.', 'warning');
    expect(f.apply).toHaveBeenCalledTimes(phase === 'acquire' ? 0 : 1); expect(f.release).toHaveBeenCalledTimes(phase === 'acquire' ? 0 : 1); expect(f.document).toEqual(before);
  });
  it.each(pointActions.flatMap(action => (['current-choice', 'new-choice'] as const).map(choice => ({ action, choice }))))('retains $action $choice uncertainty after a canonical commit loses its release reply', async ({ action, choice }) => {
    const f = fixture(action), committed = commitPoint(f); f.release.mockImplementation(async () => {
      if (choice === 'new-choice') { f.current.context.tool = 'eraser'; f.current.context.entityId = 'sibling'; f.current.epoch++; f.frameActions.supersede(); }
      throw new Error('Lost release reply');
    }); await f.run();
    const applied = committed(), document = applied.document as PixelDocument, map = document.pixelAssets[f.map.id] as PixelTilemap;
    expect(f.frameActions.isCurrent()).toBe(true); expect(f.notify).toHaveBeenCalledExactlyOnceWith('Could not confirm the map-point update. Check the object before trying again.', 'warning'); expect(f.apply).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
    expect(map.layers[f.layer.id].objects).toEqual(expectedPointObjects(f, action)); expect(document.revision).toBe(f.document.revision + 1); expect(f.current.context.entityId).toBe(choice === 'new-choice' ? 'sibling' : 'target'); expect(f.current.context.tool).toBe(choice === 'new-choice' ? 'eraser' : 'select');
  });
  it.each(pointActions)('retains a confirmed %s canonical edit and exact Undo', async (action) => {
    const f = fixture(action), committed = commitPoint(f); await f.run(); const applied = committed(), map = (applied.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
    expect(f.notify).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); expect(map.layers[f.layer.id].objects).toEqual(expectedPointObjects(f, action)); expect(applied.document.revision).toBe(f.document.revision + 1);
    const restored = (applyTransaction(applied.document, applied.inverse).document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap; expect(restored.layers[f.layer.id].objects).toEqual(f.layer.objects);
  });
});
