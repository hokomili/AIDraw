import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasOperationSchema, createId, createPixelDocument, createPixelSprite, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CollisionShape, type MapObject, type PixelDocument, type PixelTilemap, type TilemapLayer } from '@aidraw/core';
import { moveMapObjectPoint, transformMapObject } from '../../src/common/map-objects';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { isMapCanvasTool } from '../../src/renderer/map-tool-availability';
import { requireWritableTileObject } from '../../src/common/tile-object-authoring';
import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>();
function locate(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) expressions.set(node.name.text, node.initializer.getText(tree));
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'previewMapObject') expressions.set('previewMapObject', node.getText(tree));
  ts.forEachChild(node, locate);
}
locate(tree);
function evaluate(name: string, context: Record<string, any>): any {
  const expression = expressions.get(name); if (!expression) throw new Error('Missing actual canvas callback ' + name);
  const text = name === 'previewMapObject' ? expression + ';const actual = previewMapObject;' : 'const actual = (' + expression + ');';
  const code = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;
  return runInNewContext('(() => {' + code + ';return actual;})()', context);
}
type Mode = 'move' | 'resize' | 'point';
const routes: { kind: MapObject['type']; mode: Mode }[] = [
  { kind: 'rectangle', mode: 'move' }, { kind: 'rectangle', mode: 'resize' },
  { kind: 'ellipse', mode: 'move' }, { kind: 'ellipse', mode: 'resize' },
  { kind: 'polygon', mode: 'move' }, { kind: 'polygon', mode: 'point' },
  { kind: 'polyline', mode: 'move' }, { kind: 'polyline', mode: 'point' },
  { kind: 'tile', mode: 'move' }, { kind: 'tile', mode: 'resize' },
];
const orientations = ['orthogonal', 'isometric'] as const;
function transaction(document: PixelDocument, operations: CanvasOperation[], revision = document.revision, label = 'Map gesture fixture transaction') {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, expectedDocumentRevision: revision });
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function fixture(kind: MapObject['type'] = 'polygon', mode: Mode = 'point', orientation: PixelTilemap['orientation'] = 'orthogonal', delta = { x: 0, y: 0 }, zeroSize = false) {
  const initial = createPixelDocument('tilemap'), initialMap = initial.pixelAssets[initial.activeAssetId] as PixelTilemap, draft = structuredClone(initialMap), ground = draft.layers[draft.layerIds[0]];
  draft.orientation = orientation;
  const sprite = createPixelSprite('Source', 16, 16), tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1);
  initial.assetIds.push(sprite.id, tileset.id); initial.pixelAssets[sprite.id] = sprite; initial.pixelAssets[tileset.id] = tileset; draft.tilesetIds = [tileset.id];
  const base = { id: 'shared-object', x: -2.5, y: 7.25, properties: { exact: '入口', flag: false, number: 0 } };
  const object: MapObject = kind === 'tile' ? { ...base, type: kind, gid: 0xa0000001, width: 16, height: 24, rotation: 17, name: 'Tile', className: 'Marker' }
    : kind === 'rectangle' || kind === 'ellipse' ? { ...base, type: kind, width: zeroSize ? 0 : 8.5, height: zeroSize ? 0 : 10.5 }
    : { ...base, type: kind, points: [{ x: 0.5, y: -2.25 }, { x: 8, y: 0 }, { x: 8, y: 10 }, { x: 0, y: 10 }] };
  const sibling: MapObject = { id: 'sibling', type: 'rectangle', x: 20, y: -6, width: 8, height: 9, properties: { untouched: true } };
  const layer: TilemapLayer = { ...structuredClone(ground), id: 'objects', name: 'Objects', type: 'object', objects: [object, sibling], parentId: 'group', offsetX: 7, offsetY: -5 }; delete layer.chunks;
  const group: TilemapLayer = { ...structuredClone(ground), id: 'group', name: 'Group', type: 'group', childIds: [layer.id], offsetX: 11, offsetY: -7 }; delete group.chunks;
  const other: TilemapLayer = { ...structuredClone(layer), id: 'other-objects', name: 'Other objects' }; delete other.parentId;
  draft.layers[layer.id] = layer; draft.layers[group.id] = group; draft.layers[other.id] = other; draft.layerIds.push(group.id, other.id);
  const seed: CanvasOperation = { kind: 'pixel.asset.replace', asset: draft, expectedRevision: initialMap.revision };
  expect(CanvasOperationSchema.safeParse(seed).success).toBe(true);
  const document = transaction(initial, [seed]).document as PixelDocument, map = document.pixelAssets[draft.id] as PixelTilemap, target = map.layers[layer.id].objects![0];
  const owner = { documentId: document.id, mapId: map.id, layerId: layer.id, objectId: target.id };
  const state = { document };
  const mountedRef = { current: true }, epoch = { current: 1 };
  const gesture = { layerId: layer.id, objectId: target.id, mode, pointIndex: 0, original: structuredClone(target), start: { x: 4, y: 6 }, current: { x: 4 + delta.x, y: 6 + delta.y }, lockPromise: Promise.resolve({ acquired: true, lockId: 'owned' }) as Promise<{ acquired: boolean; lockId?: string }> };
  const captured = { current: undefined as any }, mapObjectGestureRef = { current: gesture as typeof gesture | undefined };
  const release = vi.fn(async () => undefined), notify = vi.fn(), releaseCapture = vi.fn(), onPointerMove = vi.fn(), setMapObjectGesture = vi.fn(() => { mapObjectGestureRef.current = undefined; });
  let applied: ReturnType<typeof applyTransaction> | undefined;
  const apply = vi.fn(async (label: string, operations: CanvasOperation[], revision: number): Promise<boolean> => {
    applied = transaction(state.document, operations, revision, label); state.document = applied.document as PixelDocument; return true;
  });
  const context: Record<string, any> = { document, tilemap: map, sprite: undefined, activeFrameId: undefined, mountedRef, tool: 'select', isMapCanvasTool, onPointerMove, cancelGesture: vi.fn(), panGestureRef: { current: undefined }, gestureContextRef: captured,
    startRef: { current: undefined }, mapObjectGestureRef, selectionOffsetRef: { current: undefined }, lockPromiseRef: { current: undefined }, previewRef: { current: [] }, bulkPreviewRef: { current: [] }, stampPreviewRef: { current: [] }, tileStampPreviewRef: { current: [] }, gestureEpochRef: epoch,
    pixelGestureContextMatches, setMapObjectGesture, mapObjectLayerWriteError, requireWritableTileObject, mapObjectReplacementOperation, applyGuarded: apply, notify, structuredClone,
    window: { aidraw: { releaseHumanLock: release } },
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: state.document }, selectedEntityId: target.id, selectedMapObjectOwner: owner, selectedTool: 'select' }) } };
  context.readGestureContext = evaluate('readGestureContext', context); captured.current = context.readGestureContext();
  const preview = evaluate('previewMapObject', { transformMapObject, moveMapObjectPoint }); context.previewMapObject = preview;
  const finish = evaluate('finish', context), run = () => finish({ pointerId: 7, currentTarget: { hasPointerCapture: () => true, releasePointerCapture: releaseCapture } });
  const liveMap = () => state.document.pixelAssets[map.id] as PixelTilemap, undo = () => applyTransaction(state.document, applied!.inverse);
  return { document, map, object: target, layer: map.layers[layer.id], group: map.layers[group.id], other: map.layers[other.id], ground: map.layers[ground.id], state, owner, epoch, captured, gesture, context, apply, release, notify, releaseCapture, onPointerMove, setMapObjectGesture, mapObjectGestureRef, preview, run, liveMap, undo };
}

const subject = process.env.AIDRAW_MAP_OBJECT_STATIONARY_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted stationary map-object gesture subject is required.');
const finalSubject = subject === 'final';
describe('stationary map-object gesture completion', () => {
  for (const still of [true, false]) for (const orientation of orientations) for (const route of routes)
    it((still ? '[change] stationary ' : 'ordinary drag ') + orientation + ' ' + route.kind + ' ' + route.mode, async () => {
      const f = fixture(route.kind, route.mode, orientation, still ? { x: 0, y: 0 } : { x: 3, y: -2 }), before = structuredClone(f.document), original = structuredClone(f.object);
      const preview = f.preview(f.gesture);
      if (still && route.mode === 'point' && original.type !== 'tile') {
        expect(preview.points[0]).toEqual(finalSubject ? original.points![0] : { x: 1, y: -2 });
        expect(preview).not.toBe(f.gesture.original); expect(preview.points).not.toBe((f.gesture.original as CollisionShape).points);
      }
      await f.run();
      const commits = !still || !finalSubject;
      expect(f.apply).toHaveBeenCalledTimes(commits ? 1 : 0);
      expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); expect(f.releaseCapture).toHaveBeenCalledOnce(); expect(f.onPointerMove).toHaveBeenCalledOnce();
      expect(f.setMapObjectGesture).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.captured.current).toBeUndefined(); expect(f.mapObjectGestureRef.current).toBeUndefined(); expect(f.notify).not.toHaveBeenCalled();
      expect(f.document).toEqual(before); expect(f.gesture.original).toEqual(original);
      if (commits) {
        let expected: MapObject = structuredClone(original);
        if (!still && route.mode === 'move') expected = { ...original, x: original.x + 3, y: original.y - 2 };
        else if (!still && route.mode === 'resize') {
          if (original.type !== 'rectangle' && original.type !== 'ellipse' && original.type !== 'tile') throw new Error('Expected a resizable object');
          expected = { ...original, width: original.width! + 3, height: original.height! - 2 };
        } else if (route.mode === 'point') {
          if (original.type === 'tile') throw new Error('Expected shape points');
          expected = { ...original, points: [still ? { x: 1, y: -2 } : { x: 4, y: -4 }, ...original.points!.slice(1)] };
        }
        expect(f.liveMap().layers[f.layer.id].objects).toEqual([expected, f.layer.objects![1]]);
        expect(f.liveMap().layers[f.other.id]).toEqual(f.other); expect(f.liveMap().layers[f.group.id]).toEqual(f.group); expect(f.liveMap().layers[f.ground.id]).toEqual(f.ground);
        expect(f.state.document.revision).toBe(before.revision + 1);
        const [label, operations, revision] = f.apply.mock.calls[0];
        expect(label).toBe(route.mode === 'point' ? 'Move map object point' : route.mode === 'resize' ? 'Resize map object' : 'Move map object');
        expect(revision).toBe(before.revision); expect(operations).toHaveLength(1); expect(CanvasOperationSchema.safeParse(operations[0]).success).toBe(true);
        expect(operations[0]).toMatchObject({ kind: 'pixel.tilemap.objects.replace', mapId: f.map.id, layerId: f.layer.id, expectedRevision: f.map.revision });
        const undone = f.undo(); expect((undone.document as PixelDocument).pixelAssets[f.map.id]).toMatchObject({ layers: f.map.layers });
        const redone = applyTransaction(undone.document, undone.inverse).document as PixelDocument; expect((redone.pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects).toEqual([expected, f.layer.objects![1]]);
      } else {
        expect(f.state.document).toEqual(before); expect(f.state.document.revision).toBe(before.revision);
      }
    });
  for (const orientation of orientations) for (const kind of ['rectangle', 'ellipse'] as const)
    it('[change] stationary ' + orientation + ' zero-size ' + kind + ' resize preserves canonical zero dimensions', async () => {
      const f = fixture(kind, 'resize', orientation, { x: 0, y: 0 }, true), before = structuredClone(f.document);
      await f.run(); expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
      expect(f.liveMap().layers[f.layer.id].objects![0]).toMatchObject({ width: finalSubject ? 0 : 1, height: finalSubject ? 0 : 1 });
      if (finalSubject) expect(f.state.document).toEqual(before);
    });
  it('[change] stationary delayed grant releases its owned lock without a new edit', async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId?: string }>(); f.gesture.lockPromise = lock.promise;
    const pending = f.run(); expect(f.apply).not.toHaveBeenCalled(); lock.resolve({ acquired: true, lockId: 'late-owned' }); await pending;
    expect(f.apply).toHaveBeenCalledTimes(finalSubject ? 0 : 1); expect(f.release).toHaveBeenCalledExactlyOnceWith('late-owned');
    if (finalSubject) expect(f.state.document).toEqual(f.document);
  });
  it('retains denied-lock release on a stationary completion', async () => {
    const f = fixture(); f.gesture.lockPromise = Promise.resolve({ acquired: false, lockId: 'denied-owned' }); await f.run();
    expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('denied-owned'); expect(f.state.document).toEqual(f.document);
  });
  it('retires a stationary completion while awaiting its lock', async () => {
    const f = fixture(), lock = deferred<{ acquired: boolean; lockId?: string }>(); f.gesture.lockPromise = lock.promise; const pending = f.run(); f.epoch.current++;
    lock.resolve({ acquired: true, lockId: 'retired-owned' }); await pending;
    expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('retired-owned'); expect(f.state.document).toEqual(f.document);
  });
  it('keeps unsupported tile-point refusal and releases the lock even with zero displacement', async () => {
    const f = fixture('tile', 'point'); await expect(f.run()).rejects.toThrow('Tile objects do not expose polygon-point editing.');
    expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); expect(f.state.document).toEqual(f.document);
  });
  for (const kind of ['polygon', 'polyline'] as const) for (const index of [-1, 4])
    it('keeps invalid ' + kind + ' point index ' + index + ' refusal on zero displacement', () => {
      const f = fixture(kind), before = structuredClone(f.object);
      expect(() => moveMapObjectPoint(f.object as CollisionShape, index, { x: 0, y: 0 })).toThrow('does not exist');
      expect(f.object).toEqual(before); expect(f.apply).not.toHaveBeenCalled();
    });
  it('keeps direct canonical identical-array replacement revision and inverse semantics', () => {
    const f = fixture(), operation = mapObjectReplacementOperation(f.map, f.layer.id, structuredClone(f.layer.objects!));
    const result = transaction(f.document, [operation]); expect(result.document.revision).toBe(f.document.revision + 1);
    expect((result.document as PixelDocument).pixelAssets[f.map.id]).toMatchObject({ layers: f.map.layers });
    expect((applyTransaction(result.document, result.inverse).document as PixelDocument).pixelAssets[f.map.id]).toMatchObject({ layers: f.map.layers });
  });
});
