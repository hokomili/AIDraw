import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, CanvasOperationSchema, createId, createPixelDocument, createPixelSprite, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CollisionShape, type MapObject, type PixelDocument, type PixelTilemap, type TilemapLayer } from '@aidraw/core';
import { deleteMapObjectPoint, insertMapObjectPoint, mapObjectAtPoint, mapObjectBounds, moveMapObjectPoint, nearestMapObjectSegment, transformMapObject } from '../../src/common/map-objects';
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
import { drawMapObjectOverlay } from '../../src/common/map-object-render';
import { isometricObjectMatrix } from '../../src/common/isometric-projection';
import { orthogonalObjectMatrix } from '../../src/common/orthogonal-projection';
const orientations = ['orthogonal', 'isometric'] as const;
function transaction(document: PixelDocument, operations: CanvasOperation[], revision = document.revision, label = 'Map gesture fixture transaction') {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, expectedDocumentRevision: revision });
}
function fixture(kind: MapObject['type'] = 'polygon', mode: Mode = 'point', orientation: PixelTilemap['orientation'] = 'orthogonal', delta = { x: 0, y: 0 }, dimensions = { width: 80, height: 60 }) {
  const initial = createPixelDocument('tilemap'), initialMap = initial.pixelAssets[initial.activeAssetId] as PixelTilemap, draft = structuredClone(initialMap), ground = draft.layers[draft.layerIds[0]];
  draft.orientation = orientation; draft.tileWidth = 16; draft.tileHeight = 16;
  const sprite = createPixelSprite('Source', 16, 16), tileset = createPixelTileset('Tiles', sprite.id, 16, 16, 1, 1);
  initial.assetIds.push(sprite.id, tileset.id); initial.pixelAssets[sprite.id] = sprite; initial.pixelAssets[tileset.id] = tileset; draft.tilesetIds = [tileset.id];
  const base = { id: 'shared-object', x: -2.5, y: 7.25, properties: { exact: '入口', flag: false, number: 0 } };
  const object: MapObject = kind === 'tile' ? { ...base, type: kind, gid: 0xa0000001, width: 16, height: 24, rotation: 17, name: 'Tile', className: 'Marker' }
    : kind === 'rectangle' || kind === 'ellipse' ? { ...base, type: kind, width: dimensions.width, height: dimensions.height, points: [{ x: 40, y: 30 }, { x: 70, y: 30 }, { x: 70, y: 50 }, { x: 40, y: 50 }] }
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


type Kind = 'rectangle' | 'ellipse';
type ModeObservation = 'move' | 'resize' | null;
interface Scenario { name: string; kind: Kind; width: number; height: number; selected: boolean; scale: number; offsetX: number; offsetY: number; parentMode: ModeObservation; finalMode: ModeObservation; changed: boolean }
function pointerFixture(row: Scenario, orientation: PixelTilemap['orientation'], stationary: boolean) {
  const selected = row.selected;
  const f = fixture(row.kind, 'resize', orientation, { x: 0, y: 0 }, { width: row.width, height: row.height }), shape = f.object as CollisionShape;
  const mapPoint = { x: shape.x + row.width + row.offsetX, y: shape.y + row.height + row.offsetY };
  const live = { owner: selected ? f.owner : undefined, entityId: selected ? shape.id : f.layer.id };
  const capture = vi.fn(), acquire = vi.fn(async () => ({ acquired: true, lockId: 'owned' })), cursor = vi.fn(), selection = vi.fn();
  const context = f.context;
  context.useEditorStore = { getState: () => ({ snapshot: { activeDocument: f.state.document }, selectedEntityId: live.entityId, selectedMapObjectOwner: live.owner, selectedTool: 'select' }) };
  context.selectedEntityId = live.entityId; context.selectedMapObjectOwner = live.owner;
  context.selectedMapObject = selected ? { layerId: f.layer.id, object: shape } : undefined;
  context.selectionRef = { current: [] }; context.mapTileGesturePlanRef = { current: undefined }; context.wangTerrainGesturePlanRef = { current: undefined };
  context.canvasRef = { current: undefined }; context.toPixel = () => ({ x: 1, y: 1 }); context.toLayerMapObjectPoint = () => mapPoint; context.toLayerRasterPoint = () => mapPoint;
  context.visibleMapLayers = [{ layer: f.layer }]; context.view = { scale: row.scale }; context.isometricObjectMatrix = isometricObjectMatrix; context.orthogonalObjectMatrix = orthogonalObjectMatrix;
  context.mapObjectAtPoint = mapObjectAtPoint; context.mapObjectBounds = mapObjectBounds; context.deleteMapObjectPoint = deleteMapObjectPoint; context.insertMapObjectPoint = insertMapObjectPoint; context.nearestMapObjectSegment = nearestMapObjectSegment;
  context.selectionCombination = { current: 'replace' }; context.lassoDraftRef = { current: undefined }; context.setStart = vi.fn(); context.setSelectionOffset = vi.fn(); context.setLassoPath = vi.fn(); context.setPreview = vi.fn();
  context.cancelGesture = vi.fn(() => { f.mapObjectGestureRef.current = undefined; });
  context.setMapObjectGesture = vi.fn((gesture: any) => { f.mapObjectGestureRef.current = gesture; });
  context.setSelectedMapObject = vi.fn((owner: typeof f.owner) => { live.owner = owner; live.entityId = owner.objectId; });
  context.acquireGestureLock = acquire; context.setSelection = selection; context.setCursor = cursor;
  context.editMapPoint = vi.fn((layerId: string, next: CollisionShape, label: string) => {
    const map = f.liveMap(), objects = map.layers[layerId].objects!.map(object => object.id === next.id ? next : object);
    return f.apply(label, [mapObjectReplacementOperation(map, layerId, objects)], f.state.document.revision);
  });
  context.onPointerMove = vi.fn(() => { const gesture = f.mapObjectGestureRef.current; if (gesture) gesture.current = { x: gesture.start.x + (stationary ? 0 : 3), y: gesture.start.y + (stationary ? 0 : -2) }; });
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

const scenarios: Scenario[] = [
  {
    "name": "ellipse visible corner",
    "kind": "ellipse",
    "width": 80,
    "height": 60,
    "selected": true,
    "scale": 16,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": null,
    "finalMode": "resize",
    "changed": true
  },
  {
    "name": "ellipse visible corner at high scale",
    "kind": "ellipse",
    "width": 80,
    "height": 60,
    "selected": true,
    "scale": 1600,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": null,
    "finalMode": "resize",
    "changed": true
  },
  {
    "name": "rectangle outer handle pixels",
    "kind": "rectangle",
    "width": 80,
    "height": 60,
    "selected": true,
    "scale": 16,
    "offsetX": 1,
    "offsetY": 1,
    "parentMode": null,
    "finalMode": "resize",
    "changed": true
  },
  {
    "name": "rectangle exact ordinary corner",
    "kind": "rectangle",
    "width": 80,
    "height": 60,
    "selected": true,
    "scale": 1600,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": "resize",
    "finalMode": "resize",
    "changed": false
  },
  {
    "name": "zero rectangle at high scale",
    "kind": "rectangle",
    "width": 0,
    "height": 0,
    "selected": true,
    "scale": 1600,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": "move",
    "finalMode": "resize",
    "changed": true
  },
  {
    "name": "zero ellipse at high scale",
    "kind": "ellipse",
    "width": 0,
    "height": 0,
    "selected": true,
    "scale": 1600,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": null,
    "finalMode": "resize",
    "changed": true
  },
  {
    "name": "fractional rectangle at high scale",
    "kind": "rectangle",
    "width": 0.25,
    "height": 0.5,
    "selected": true,
    "scale": 1600,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": "move",
    "finalMode": "resize",
    "changed": true
  },
  {
    "name": "fractional ellipse at high scale",
    "kind": "ellipse",
    "width": 0.25,
    "height": 0.5,
    "selected": true,
    "scale": 1600,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": "move",
    "finalMode": "resize",
    "changed": true
  },
  {
    "name": "outside rectangle handle tolerance",
    "kind": "rectangle",
    "width": 80,
    "height": 60,
    "selected": true,
    "scale": 16,
    "offsetX": 20,
    "offsetY": 20,
    "parentMode": null,
    "finalMode": null,
    "changed": false
  },
  {
    "name": "unselected ellipse corner",
    "kind": "ellipse",
    "width": 80,
    "height": 60,
    "selected": false,
    "scale": 16,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": null,
    "finalMode": null,
    "changed": false
  },
  {
    "name": "unselected rectangle body corner",
    "kind": "rectangle",
    "width": 80,
    "height": 60,
    "selected": false,
    "scale": 16,
    "offsetX": 0,
    "offsetY": 0,
    "parentMode": "move",
    "finalMode": "move",
    "changed": false
  },
  {
    "name": "unselected rectangle outer pixels",
    "kind": "rectangle",
    "width": 80,
    "height": 60,
    "selected": false,
    "scale": 16,
    "offsetX": 1,
    "offsetY": 1,
    "parentMode": null,
    "finalMode": null,
    "changed": false
  },
  {
    "name": "selected rectangle interior",
    "kind": "rectangle",
    "width": 80,
    "height": 60,
    "selected": true,
    "scale": 16,
    "offsetX": -40,
    "offsetY": -30,
    "parentMode": "move",
    "finalMode": "move",
    "changed": false
  },
  {
    "name": "selected ellipse interior",
    "kind": "ellipse",
    "width": 80,
    "height": 60,
    "selected": true,
    "scale": 16,
    "offsetX": -40,
    "offsetY": -30,
    "parentMode": "move",
    "finalMode": "move",
    "changed": false
  }
];
const subject = process.env.AIDRAW_MAP_OBJECT_RESIZE_HANDLES_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted map-object resize-handle subject is required.');
const finalSubject = subject === 'final';
describe('map-object visible resize-handle admission', () => {
  for (const row of scenarios) for (const orientation of orientations) for (const stationary of [true, false])
    it((row.changed ? '[change] ' : '') + row.name + ' ' + orientation + ' stationary=' + stationary, async () => {
      const f = pointerFixture(row, orientation, stationary), original = structuredClone(f.shape), before = structuredClone(f.document), context = new RecordingContext();
      drawMapObjectOverlay(context, f.shape, { selected: row.selected, unitScale: row.scale / 16 });
      const handles = context.calls.filter(call => call[0] === 'fillRect'); expect(handles).toHaveLength(row.selected ? 1 : 0);
      if (row.selected) {
        const handle = handles[0]; expect(Number(handle[1]) + Number(handle[3]) / 2).toBeCloseTo(original.x + row.width, 12);
        expect(Number(handle[2]) + Number(handle[4]) / 2).toBeCloseTo(original.y + row.height, 12);
      }
      await f.runPointer('none'); expect(f.capture).toHaveBeenCalledOnce();
      const mode = finalSubject ? row.finalMode : row.parentMode;
      if (!mode) {
        expect(f.mapObjectGestureRef.current).toBeUndefined(); expect(f.acquire).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled();
        expect(f.context.setStart).toHaveBeenCalledOnce(); expect(f.state.document).toEqual(before); expect(f.shape).toEqual(original); return;
      }
      const gesture = f.mapObjectGestureRef.current!; expect(gesture.mode).toBe(mode); expect(gesture.pointIndex).toBeUndefined();
      expect(gesture.original).toEqual(original); expect(f.acquire).toHaveBeenCalledOnce(); expect(f.context.setStart).not.toHaveBeenCalled();
      await f.runFinish(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); expect(f.releaseCapture).toHaveBeenCalledOnce(); expect(f.mapObjectGestureRef.current).toBeUndefined();
      if (stationary) { expect(f.apply).not.toHaveBeenCalled(); expect(f.state.document).toEqual(before); return; }
      const expected = mode === 'resize' ? { ...original, width: Math.max(1, row.width + 3), height: Math.max(1, row.height - 2) } : { ...original, x: original.x + 3, y: original.y - 2 };
      expect(f.apply).toHaveBeenCalledOnce(); expect(f.liveMap().layers[f.layer.id].objects![0]).toEqual(expected); expect(f.state.document.revision).toBe(before.revision + 1);
      const [label, operations, revision] = f.apply.mock.calls[0]; expect(label).toBe(mode === 'resize' ? 'Resize map object' : 'Move map object'); expect(revision).toBe(before.revision); expect(CanvasOperationSchema.safeParse(operations[0]).success).toBe(true);
      expect(f.liveMap().layers[f.other.id]).toEqual(f.other); expect(f.liveMap().layers[f.group.id]).toEqual(f.group); expect(f.liveMap().layers[f.layer.id].objects![1]).toEqual(f.layer.objects![1]);
      const undone = f.undo(); expect(((undone.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects).toEqual(f.layer.objects);
      const redone = applyTransaction(undone.document, undone.inverse); expect(((redone.document as PixelDocument).pixelAssets[f.map.id] as PixelTilemap).layers[f.layer.id].objects![0]).toEqual(expected);
      expect(f.object).toEqual(original); expect(f.liveMap().layers[f.layer.id].objects![0].properties).toEqual(original.properties);
    });
});
