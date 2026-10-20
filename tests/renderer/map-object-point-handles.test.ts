import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasOperationSchema, createId, createPixelDocument, createPixelSprite, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CollisionShape, type MapObject, type PixelDocument, type PixelTilemap, type TilemapLayer } from '@aidraw/core';
import { deleteMapObjectPoint, insertMapObjectPoint, mapObjectAtPoint, mapObjectBounds, moveMapObjectPoint, nearestMapObjectSegment, transformMapObject } from '../../src/common/map-objects';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { changeMapObjectType, mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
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
import { drawMapObjectOverlay } from '../../src/common/map-object-render';
import { isometricObjectMatrix } from '../../src/common/isometric-projection';
import { orthogonalObjectMatrix } from '../../src/common/orthogonal-projection';
const orientations = ['orthogonal', 'isometric'] as const;
function transaction(document: PixelDocument, operations: CanvasOperation[], revision = document.revision, label = 'Map gesture fixture transaction') {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, expectedDocumentRevision: revision });
}
function fixture(kind: MapObject['type'] = 'polygon', mode: Mode = 'point', orientation: PixelTilemap['orientation'] = 'orthogonal', delta = { x: 0, y: 0 }, zeroSize = false) {
  const initial = createPixelDocument('tilemap'), initialMap = initial.pixelAssets[initial.activeAssetId] as PixelTilemap, draft = structuredClone(initialMap), ground = draft.layers[draft.layerIds[0]];
  draft.orientation = orientation;
  const sprite = createPixelSprite('Source', 16, 16), tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1);
  initial.assetIds.push(sprite.id, tileset.id); initial.pixelAssets[sprite.id] = sprite; initial.pixelAssets[tileset.id] = tileset; draft.tilesetIds = [tileset.id];
  const base = { id: 'shared-object', x: -2.5, y: 7.25, properties: { exact: '入口', flag: false, number: 0 } };
  const object: MapObject = kind === 'tile' ? { ...base, type: kind, gid: 0xa0000001, width: 16, height: 24, rotation: 17, name: 'Tile', className: 'Marker' }
    : kind === 'rectangle' || kind === 'ellipse' ? { ...base, type: kind, width: zeroSize ? 0 : 80, height: zeroSize ? 0 : 60, points: [{ x: 40, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 50 }, { x: 40, y: 50 }] }
    : { ...base, type: kind, width: 80, height: 60, points: [{ x: 40, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 50 }, { x: 40, y: 50 }] };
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


const kinds = ['rectangle', 'ellipse', 'polygon', 'polyline'] as const;
type Kind = typeof kinds[number];
const subject = process.env.AIDRAW_MAP_OBJECT_POINT_HANDLES_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted map-object point-handle subject is required.');
const finalSubject = subject === 'final';
function pointerFixture(kind: Kind, orientation: PixelTilemap['orientation'], selected: boolean, pointIndex = 0) {
  const f = fixture(kind, 'point', orientation), shape = f.object as CollisionShape, point = shape.points![pointIndex];
  const mapPoint = { x: shape.x + point.x, y: shape.y + point.y };
  const live = { owner: selected ? f.owner : undefined, entityId: selected ? shape.id : f.layer.id };
  const capture = vi.fn(), acquire = vi.fn(async () => ({ acquired: true, lockId: 'owned' })), cursor = vi.fn(), selection = vi.fn();
  const context = f.context;
  context.useEditorStore = { getState: () => ({ snapshot: { activeDocument: f.state.document }, selectedEntityId: live.entityId, selectedMapObjectOwner: live.owner, selectedTool: 'select' }) };
  context.selectedEntityId = live.entityId; context.selectedMapObjectOwner = live.owner;
  context.selectedMapObject = selected ? { layerId: f.layer.id, object: shape } : undefined;
  context.selectionRef = { current: [] }; context.mapTileGesturePlanRef = { current: undefined }; context.wangTerrainGesturePlanRef = { current: undefined };
  context.canvasRef = { current: undefined }; context.toPixel = () => ({ x: 1, y: 1 }); context.toLayerMapObjectPoint = () => mapPoint; context.toLayerRasterPoint = () => mapPoint;
  context.visibleMapLayers = [{ layer: f.layer }]; context.view = { scale: 16 }; context.isometricObjectMatrix = isometricObjectMatrix; context.orthogonalObjectMatrix = orthogonalObjectMatrix;
  context.mapObjectAtPoint = mapObjectAtPoint; context.mapObjectBounds = mapObjectBounds; context.deleteMapObjectPoint = deleteMapObjectPoint; context.insertMapObjectPoint = insertMapObjectPoint; context.nearestMapObjectSegment = nearestMapObjectSegment;
  context.cancelGesture = vi.fn(() => { f.mapObjectGestureRef.current = undefined; });
  context.setMapObjectGesture = vi.fn((gesture: any) => { f.mapObjectGestureRef.current = gesture; });
  context.setSelectedMapObject = vi.fn((owner: typeof f.owner) => { live.owner = owner; live.entityId = owner.objectId; });
  context.acquireGestureLock = acquire; context.setSelection = selection; context.setCursor = cursor;
  context.editMapPoint = vi.fn((layerId: string, next: CollisionShape, label: string) => {
    const map = f.liveMap(), objects = map.layers[layerId].objects!.map(object => object.id === next.id ? next : object);
    return f.apply(label, [mapObjectReplacementOperation(map, layerId, objects)], f.state.document.revision);
  });
  context.onPointerMove = vi.fn(() => { const gesture = f.mapObjectGestureRef.current; if (gesture) gesture.current = { x: gesture.start.x + 3, y: gesture.start.y - 2 }; });
  const pointer = evaluate('onPointerDown', context);
  const runPointer = (modifier: 'none' | 'ctrl' | 'alt') => pointer({ button: 0, pointerId: 7, ctrlKey: modifier === 'ctrl', altKey: modifier === 'alt', currentTarget: { setPointerCapture: capture, isConnected: true } });
  const finish = evaluate('finish', context);
  const runFinish = () => finish({ pointerId: 7, currentTarget: { hasPointerCapture: () => true, releasePointerCapture: f.releaseCapture } });
  return { ...f, shape, mapPoint, live, capture, acquire, cursor, selection, runPointer, runFinish };
}
class RecordingContext {
  fillStyle: unknown; strokeStyle: unknown; lineWidth = 0; miterLimit = 10; calls: Array<[string, ...unknown[]]> = [];
  beginPath() { this.calls.push(['beginPath']); } closePath() { this.calls.push(['closePath']); }
  rect(...values: number[]) { this.calls.push(['rect', ...values]); } ellipse(...values: number[]) { this.calls.push(['ellipse', ...values]); }
  moveTo(...values: number[]) { this.calls.push(['moveTo', ...values]); } lineTo(...values: number[]) { this.calls.push(['lineTo', ...values]); } arc(...values: number[]) { this.calls.push(['arc', ...values]); }
  fill() { this.calls.push(['fill']); } stroke() { this.calls.push(['stroke']); } fillRect(...values: number[]) { this.calls.push(['fillRect', ...values]); } strokeRect(...values: number[]) { this.calls.push(['strokeRect', ...values]); }
  setLineDash(values: number[]) { this.calls.push(['setLineDash', ...values]); }
}
describe('map-object handles follow the current shape type', () => {
  for (const kind of kinds) for (const selected of [false, true]) for (const orientation of orientations) for (const modifier of ['none', 'ctrl', 'alt'] as const)
    it((selected && (kind === 'rectangle' || kind === 'ellipse') ? '[change] ' : '') + kind + ' ' + orientation + ' selected=' + selected + ' modifier=' + modifier, async () => {
      const f = pointerFixture(kind, orientation, selected), before = structuredClone(f.document), shape = structuredClone(f.shape);
      const bounded = kind === 'rectangle' || kind === 'ellipse', invalidParent = !finalSubject && selected && bounded;
      if (invalidParent && modifier === 'ctrl') {
        await expect(f.runPointer(modifier)).rejects.toThrow('does not exist');
        expect(f.context.editMapPoint).not.toHaveBeenCalled(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before); return;
      }
      await f.runPointer(modifier);
      if (selected && !bounded && modifier === 'ctrl') {
        expect(f.context.editMapPoint).toHaveBeenCalledOnce(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.mapObjectGestureRef.current).toBeUndefined();
        expect(f.liveMap().layers[f.layer.id].objects![0]).toEqual({ ...shape, points: shape.points!.slice(1) });
      } else {
        const gesture = f.mapObjectGestureRef.current!;
        expect(gesture.mode).toBe(selected && (!bounded || !finalSubject) ? 'point' : 'move'); expect(gesture.pointIndex).toBe(selected && (!bounded || !finalSubject) ? 0 : undefined);
        expect(gesture.original).toEqual(shape); expect(gesture.original).not.toBe(f.object); expect(f.acquire).toHaveBeenCalledOnce();
        if (invalidParent) {
          await expect(f.runFinish()).rejects.toThrow('editable points'); expect(f.apply).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); return;
        }
        await f.runFinish();
        const expected = gesture.mode === 'move' ? { ...shape, x: shape.x + 3, y: shape.y - 2 } : { ...shape, points: [{ x: 43, y: 28 }, ...shape.points!.slice(1)] };
        expect(f.liveMap().layers[f.layer.id].objects![0]).toEqual(expected); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
        expect(f.context.editMapPoint).not.toHaveBeenCalled();
      }
      expect(f.apply).toHaveBeenCalledOnce(); expect(f.state.document.revision).toBe(before.revision + 1); expect(f.liveMap().layers[f.other.id]).toEqual(f.other);
      expect(f.liveMap().layers[f.layer.id].objects![1]).toEqual(f.layer.objects![1]); expect(f.liveMap().layers[f.group.id]).toEqual(f.group);
      const [label, operations, revision] = f.apply.mock.calls[0]; expect(label).toContain('map object'); expect(revision).toBe(before.revision); expect(CanvasOperationSchema.safeParse(operations[0]).success).toBe(true);
      const undone = f.undo(), undoneMap = (undone.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
      expect(undoneMap.layers[f.layer.id].objects).toEqual(f.layer.objects);
      const redone = applyTransaction(undone.document, undone.inverse), redoneMap = (redone.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
      expect(redoneMap.layers[f.layer.id].objects).toEqual(f.liveMap().layers[f.layer.id].objects); expect(f.object).toEqual(shape);
    });
  for (const kind of kinds) for (const selected of [false, true])
    it((selected && (kind === 'rectangle' || kind === 'ellipse') ? '[change] ' : '') + 'overlay ' + kind + ' selected=' + selected, () => {
      const f = fixture(kind), shape = f.object as CollisionShape, before = structuredClone(shape), context = new RecordingContext();
      drawMapObjectOverlay(context, shape, { selected, unitScale: 2 });
      const pointHandles = selected && ((kind === 'polygon' || kind === 'polyline') || !finalSubject) ? shape.points!.length : 0;
      expect(context.calls.filter(call => call[0] === 'arc')).toHaveLength(pointHandles);
      expect(context.calls.filter(call => call[0] === 'fillRect')).toHaveLength(selected && (kind === 'rectangle' || kind === 'ellipse') ? 1 : 0);
      expect(shape).toEqual(before); expect(shape.points).toEqual(before.points);
      expect(context.calls.some(call => call[0] === (kind === 'rectangle' ? 'rect' : kind === 'ellipse' ? 'ellipse' : 'moveTo'))).toBe(true);
    });
  for (const from of ['polygon', 'polyline'] as const) for (const to of ['rectangle', 'ellipse'] as const)
    it('preserves authored geometry through canonical ' + from + ' to ' + to + ' round trip', () => {
      const f = fixture(from), original = f.object as CollisionShape, converted = changeMapObjectType(original, to);
      expect(converted).toEqual({ ...original, type: to }); expect(converted.points).toBe(original.points);
      const replaced = transaction(f.document, [mapObjectReplacementOperation(f.map, f.layer.id, [converted, f.layer.objects![1]])]);
      const map = (replaced.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap;
      const restored = changeMapObjectType(map.layers[f.layer.id].objects![0] as CollisionShape, from);
      expect(restored).toEqual(original);
      const result = transaction(replaced.document as PixelDocument, [mapObjectReplacementOperation(map, f.layer.id, [restored, f.layer.objects![1]])]);
      expect(((result.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects).toEqual(f.layer.objects);
      const undone = applyTransaction(replaced.document, replaced.inverse);
      expect(((undone.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects).toEqual(f.layer.objects);
    });
  for (const kind of ['polygon', 'polyline'] as const) for (const orientation of orientations)
    it('keeps Alt midpoint insertion for ' + kind + ' ' + orientation, async () => {
      const f = pointerFixture(kind, orientation, true);
      f.mapPoint.x += 15;
      await f.runPointer('alt');
      expect(f.context.editMapPoint).toHaveBeenCalledOnce(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledOnce();
      expect(f.liveMap().layers[f.layer.id].objects![0]).toEqual({ ...f.shape, points: [f.shape.points![0], { x: 55, y: 30 }, ...f.shape.points!.slice(1)] });
      expect(f.liveMap().layers[f.other.id]).toEqual(f.other);
      expect(((f.undo().document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects).toEqual(f.layer.objects);
    });
});
