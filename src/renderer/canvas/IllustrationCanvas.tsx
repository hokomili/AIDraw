import { animationTimeLabel } from '../../common/animation-time-label';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  HUMAN_ACTOR,
  IDENTITY_TRANSFORM,
  BUILT_IN_RASTER_BRUSH_PRESETS,
  MAX_ILLUSTRATION_TEXT_LENGTH,
  createId,
  generatedEntityName,
  illustrationKeyframesForObject,
  inspectEditableSvgPathData,
  nowIso,
  rasterBrushDynamics,
  replaceStyledText,
  resolveRasterBrushPreset,
  type IllustrationDocument,
  type IllustrationObject,
  type CanvasOperation,
  type PaintStyle,
  type PathObject,
  type PointSample,
  type RasterStroke,
  type ShapeObject,
  type StrokeStyle,
  type TextObject,
  type VectorStrokeObject,
  type VectorLayer,
} from '@aidraw/core';
import { useEditorStore } from '../store';
import { collectReplayMasks } from '../replay';
import { EntryDialog } from '../components/EditorDialog';
import { PlaybackLanes } from '../components/PlaybackLanes';
import { canvasPaint } from '../../common/canvas-paint';
import { applyCanvasStrokeStyle } from '../../common/canvas-stroke';
import { paintTileCachePlan } from '../../common/paint-tile-cache';
import { renderRasterStroke } from '../../common/raster-brush';
import { renderStyledText } from '../../common/text-layout';
import { snapObjectTransform } from '../../common/snapping';
import { combineSelection, type SelectionCombination } from '../../common/lasso';
import { approximateLocalObjectBounds, illustrationGroupRequiresIsolation, illustrationObjectHasTransform } from '../../common/illustration-geometry';
import { cropImageObject, normalizedDisplayCrop } from '../../common/image-crop';
import {
  hitSelectionHandle,
  rotateSelection,
  scaleSelection,
  selectionHandlePoints,
  selectionWorldBounds,
  type ScaleHandle,
  type WorldBounds,
} from '../../common/selection-transform';
import { convertPathNode, deletePathNode, inspectPathNodes, insertPathNode, movePathPoint, nearestPathLocation, setPathClosed, type PathPointKind } from '../../common/path-nodes';
import { outlinePath, pressureOutline } from './geometry';
import { createIllustrationObjectWorldFrames, hitTestAll, localObjectPath, objectMatrix, worldToLocal } from './illustration-hit-test';
import { createGroupedIllustrationTransformPlan, groupedIllustrationSelectionBounds, illustrationSelectionUsesGroups, illustrationSelectionOwnsObject, transformGroupedIllustrationSelection, type GroupedTransformPlan, type GroupedTransformResult } from './illustration-group-transform';
import { illustrationTextEditorStyle, illustrationTextObjectIsEditable } from './illustration-text-editor';
import { usePointerState } from './use-pointer-state';
import { useCanvasWheel } from './use-canvas-wheel';
import { resolveIllustrationPaintLayer } from './illustration-paint-target';
import { resolveIllustrationVectorLayer } from './illustration-vector-target';
import { planIllustrationSelectionNudge } from '../../common/illustration-selection-nudge';
import { applyIllustrationSelectionEdit, useIllustrationSelectionEdit, type IllustrationSelectionLifetime } from '../illustration-selection-edit';
import { parseIllustrationShapeCoordinates, type IllustrationShapeTool } from '../../common/illustration-shape-placement';
import { parseIllustrationPathCoordinates } from '../../common/illustration-path-placement';
import { createIllustrationSelectionEligibility } from '../../common/illustration-selection-eligibility';
import { parseIllustrationLassoCoordinates } from '../../common/illustration-lasso-coordinates';
import { pixelSelectionNudgeOffset as illustrationSelectionNudgeOffset } from '../shortcuts';

const loadIllustrationLassoGeometry = () => import('../../common/illustration-lasso');

interface IllustrationShapePlacementOpening {
  id: string;
  document: IllustrationDocument;
  selection: string[];
  tool: IllustrationShapeTool | 'bezier';
  color: string;
  brushSize: number;
  opacity: number;
  layerId: string;
  layerRevision: number;
  layerName: string;
  retired: boolean;
  pending: boolean;
  lifetime: IllustrationSelectionLifetime;
  unsubscribe?: () => void;
}

interface IllustrationLassoPlacementOpening {
  id: string;
  document: IllustrationDocument;
  selection: string[];
  retired: boolean;
  pending: boolean;
  unsubscribe?: () => void;
}

interface ViewTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface IllustrationNodeEditSource {
  documentId: string;
  documentRevision: number;
  selection: string[];
  pathId: string;
  pathRevision: number;
  animation?: ReturnType<typeof useEditorStore.getState>['canvasAnimation'];
  animationTimeMs?: number;
}

interface IllustrationTransformEditSource {
  tool: 'select' | 'gradient' | 'crop';
  documentId: string;
  documentRevision: number;
  selection: string[];
  canvas: HTMLCanvasElement;
  targets: Array<{ id: string; revision: number }>;
  animation?: ReturnType<typeof useEditorStore.getState>['canvasAnimation'];
  animationTimeMs?: number;
  retired: boolean;
  unsubscribe?: () => void;
}

interface Gesture {
  kind: 'stroke' | 'shape' | 'move' | 'scale' | 'rotate' | 'pan' | 'lasso' | 'gradient' | 'crop' | 'node' | 'guide';
  start: PointSample;
  points: PointSample[];
  end: PointSample;
  object?: IllustrationObject;
  originalObjects?: IllustrationObject[];
  selectionBounds?: WorldBounds;
  scaleHandle?: ScaleHandle;
  constrain?: boolean;
  lockPromise?: Promise<{ acquired: boolean; lockId?: string }>;
  panOrigin?: { x: number; y: number };
  panClientStart?: { x: number; y: number };
  panPointerId?: number;
  panSource?: HTMLCanvasElement;
  arrow?: boolean;
  radial?: boolean;
  pathObject?: PathObject;
  pathNodeIndex?: number;
  pathPointKind?: PathPointKind;
  nodeEditSource?: IllustrationNodeEditSource;
  transformEditSource?: IllustrationTransformEditSource;
  groupedTransformPlan?: GroupedTransformPlan;
  guideId?: string;
  selectionCombination?: SelectionCombination;
  containment?: boolean;
  paintTarget?: { layerId: string; layerRevision: number; documentRevision: number };
  vectorTarget?: IllustrationVectorDrawingTarget;
}

interface IllustrationVectorDrawingTarget {
  layerId: string;
  layerRevision: number;
  documentRevision: number;
  selection: string[];
}

interface IllustrationTransformPreview {
  objects: IllustrationDocument['objects'];
  only: ReadonlySet<string>;
  layers: ReadonlySet<string>;
}

interface TextEditSession {
  id: string;
  object: TextObject;
  draft: string;
}

const noPaint: PaintStyle = { kind: 'none' };

function solid(color: string): PaintStyle {
  return { kind: 'solid', color };
}

function strokeStyle(color: string, width: number, opacity: number): StrokeStyle {
  return { paint: solid(color), width, opacity, lineCap: 'round', lineJoin: 'round', dash: [] };
}

function objectBase(layerId: string, name: string) {
  const timestamp = nowIso();
  return {
    id: createId('object'),
    revision: 0,
    name,
    createdAt: timestamp,
    updatedAt: timestamp,
    createdBy: HUMAN_ACTOR.id,
    layerId,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'normal' as const,
    transform: structuredClone(IDENTITY_TRANSFORM),
  };
}

function paintValue(style: PaintStyle, context: CanvasRenderingContext2D): string | CanvasGradient | undefined {
  return canvasPaint(context, style);
}

function applyObjectTransform(context: CanvasRenderingContext2D, object: IllustrationObject): void {
  const transform = object.transform;
  context.translate(transform.x, transform.y);
  context.rotate((transform.rotation * Math.PI) / 180);
  context.transform(transform.scaleX, Math.tan((transform.skewY * Math.PI) / 180), Math.tan((transform.skewX * Math.PI) / 180), transform.scaleY, 0, 0);
  context.globalAlpha *= object.opacity;
  context.globalCompositeOperation = object.blendMode === 'normal' ? 'source-over' : object.blendMode;
  if (object.shadow) { context.shadowColor = object.shadow.color; context.shadowBlur = object.shadow.blur; context.shadowOffsetX = object.shadow.offsetX; context.shadowOffsetY = object.shadow.offsetY; }
}

function transformedObjectPath(object: IllustrationObject): Path2D | undefined {
  const local = localObjectPath(object); if (!local) return undefined; const value = objectMatrix(object); const world = new Path2D(); world.addPath(local, new DOMMatrix([value.a!, value.b!, value.c!, value.d!, value.e!, value.f!])); return world;
}

function adjustmentFilter(filters: IllustrationObject['filters']): string {
  return (filters ?? []).map((filter) => filter.type === 'brightness' ? `brightness(${Math.max(0, 1 + filter.value)})` : filter.type === 'contrast' ? `contrast(${Math.max(0, 1 + filter.value)})` : filter.type === 'saturation' ? `saturate(${Math.max(0, 1 + filter.value)})` : filter.type === 'hue' ? `hue-rotate(${filter.value}deg)` : `blur(${Math.max(0, filter.value)}px)`).join(' ');
}

function objectFilter(object: IllustrationObject): string {
  const filters: string[] = [];
  if ((object.blur ?? 0) > 0) filters.push(`blur(${Math.max(0, object.blur ?? 0)}px)`);
  const adjustments = adjustmentFilter(object.filters); if (adjustments) filters.push(adjustments);
  return filters.join(' ') || 'none';
}

function drawShape(context: CanvasRenderingContext2D, object: ShapeObject): void {
  const path = new Path2D();
  if (object.shape === 'rectangle') path.roundRect(0, 0, object.width, object.height, object.cornerRadius ?? 0);
  else if (object.shape === 'ellipse') path.ellipse(object.width / 2, object.height / 2, Math.abs(object.width / 2), Math.abs(object.height / 2), 0, 0, Math.PI * 2);
  else if (object.shape === 'line' || object.shape === 'arrow') {
    path.moveTo(0, 0); path.lineTo(object.width, object.height);
    if (object.shape === 'arrow') {
      const angle = Math.atan2(object.height, object.width);
      const head = Math.max(10, object.stroke.width * 4);
      path.moveTo(object.width, object.height);
      path.lineTo(object.width - Math.cos(angle - 0.5) * head, object.height - Math.sin(angle - 0.5) * head);
      path.moveTo(object.width, object.height);
      path.lineTo(object.width - Math.cos(angle + 0.5) * head, object.height - Math.sin(angle + 0.5) * head);
    }
  } else {
    const sides = object.shape === 'star' ? Math.max(3, object.sides ?? 5) * 2 : Math.max(3, object.sides ?? 6);
    const cx = object.width / 2;
    const cy = object.height / 2;
    const radius = Math.min(Math.abs(object.width), Math.abs(object.height)) / 2;
    for (let index = 0; index < sides; index += 1) {
      const pointRadius = object.shape === 'star' && index % 2 ? radius * (object.innerRadius ?? 0.45) : radius;
      const angle = -Math.PI / 2 + (index / sides) * Math.PI * 2;
      const x = cx + Math.cos(angle) * pointRadius;
      const y = cy + Math.sin(angle) * pointRadius;
      if (index === 0) path.moveTo(x, y); else path.lineTo(x, y);
    }
    path.closePath();
  }
  const fill = paintValue(object.fill, context);
  if (fill) { context.fillStyle = fill; context.fill(path, 'nonzero'); }
  const stroke = paintValue(object.stroke.paint, context);
  if (stroke && object.stroke.width > 0) {
    context.strokeStyle = stroke;
    applyCanvasStrokeStyle(context, object.stroke);
    context.stroke(path);
  }
}

function drawObject(context: CanvasRenderingContext2D, object: IllustrationObject, selected: boolean, imageCache?: Map<string, HTMLImageElement>): void {
  if (!object.visible) return;
  context.save();
  applyObjectTransform(context, object);
  context.filter = objectFilter(object);
  if (object.type === 'vector-stroke') {
    context.fillStyle = object.brush.color;
    context.fill(outlinePath(pressureOutline(object.points, object.brush)));
  } else if (object.type === 'shape') drawShape(context, object);
  else if (object.type === 'path') {
    const path = new Path2D(object.pathData);
    const fill = paintValue(object.fill, context);
    if (fill) { context.fillStyle = fill; context.fill(path, object.fillRule); }
    const stroke = paintValue(object.stroke.paint, context);
    if (stroke && object.stroke.width > 0) { context.strokeStyle = stroke; applyCanvasStrokeStyle(context, object.stroke); context.stroke(path); }
  } else if (object.type === 'text') {
    renderStyledText(context, object);
  } else if (object.type === 'image') {
    const image = imageCache?.get(object.assetId);
    if (image?.complete && object.crop) context.drawImage(image, object.crop.x, object.crop.y, object.crop.width, object.crop.height, 0, 0, object.width, object.height);
    else if (image?.complete) context.drawImage(image, 0, 0, object.width, object.height);
    else {
      context.fillStyle = '#ded8e8';
      context.fillRect(0, 0, object.width, object.height);
      context.strokeStyle = '#8c83a1';
      context.strokeRect(0, 0, object.width, object.height);
      context.beginPath(); context.moveTo(0, 0); context.lineTo(object.width, object.height); context.moveTo(object.width, 0); context.lineTo(0, object.height); context.stroke();
    }
  }
  if (selected) {
    context.filter = 'none';
    const bounds = approximateBounds(object);
    context.globalAlpha = 1;
    context.setLineDash([6, 4]);
    context.lineWidth = 1.5;
    context.strokeStyle = '#7454d8';
    context.strokeRect(bounds.x - 5, bounds.y - 5, bounds.width + 10, bounds.height + 10);
    context.setLineDash([]);
  }
  context.restore();
}

function approximateBounds(object: IllustrationObject): { x: number; y: number; width: number; height: number } {
  return approximateLocalObjectBounds(object);
}

function hitTest(document: IllustrationDocument, point: PointSample, context?: CanvasRenderingContext2D, viewScale = 1, timeMs?: number): IllustrationObject | undefined { return hitTestAll(document, point, context, viewScale, timeMs)[0]; }

function groupedGestureResult(gesture: Gesture): GroupedTransformResult | undefined {
  if (!gesture.groupedTransformPlan || gesture.kind !== 'move' && gesture.kind !== 'scale' && gesture.kind !== 'rotate') return undefined;
  return transformGroupedIllustrationSelection(gesture.groupedTransformPlan, { kind: gesture.kind, start: gesture.start, end: gesture.end, scaleHandle: gesture.scaleHandle, constrain: gesture.constrain });
}

function transformedGestureObjects(gesture: Gesture, document: IllustrationDocument): IllustrationObject[] {
  if (!gesture.originalObjects?.length) return [];
  if (gesture.groupedTransformPlan) return groupedGestureResult(gesture)?.objects ?? [];
  if (gesture.kind === 'scale' && gesture.selectionBounds && gesture.scaleHandle) {
    return scaleSelection(gesture.originalObjects, gesture.selectionBounds, gesture.scaleHandle, gesture.end, Boolean(gesture.constrain));
  }
  if (gesture.kind === 'rotate' && gesture.selectionBounds) {
    return rotateSelection(gesture.originalObjects, gesture.selectionBounds, gesture.start, gesture.end, gesture.constrain ? 15 : undefined);
  }
  if (gesture.kind !== 'move') return gesture.originalObjects.map((object) => structuredClone(object));
  const deltaX = gesture.end.x - gesture.start.x;
  const deltaY = gesture.end.y - gesture.start.y;
  return gesture.originalObjects.map((source) => {
    const object = structuredClone(source);
    const raw = { ...source.transform, x: source.transform.x + deltaX, y: source.transform.y + deltaY };
    object.transform = gesture.originalObjects?.length === 1 ? snapObjectTransform(document, source, raw).transform : raw;
    return object;
  });
}

function drawSelectionControls(context: CanvasRenderingContext2D, bounds: WorldBounds, viewScale: number): void {
  const lineWidth = 1.5 / viewScale;
  const handleSize = 10 / viewScale;
  const handles = selectionHandlePoints(bounds, viewScale);
  context.save();
  context.globalAlpha = 1;
  context.filter = 'none';
  context.strokeStyle = '#7454d8';
  context.fillStyle = '#fff';
  context.lineWidth = lineWidth;
  context.setLineDash([6 / viewScale, 4 / viewScale]);
  context.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
  context.setLineDash([]);
  context.beginPath();
  context.moveTo(bounds.x + bounds.width / 2, bounds.y);
  context.lineTo(handles.rotate.x, handles.rotate.y);
  context.stroke();
  for (const handle of ['north-west', 'north-east', 'south-east', 'south-west'] as const) {
    const point = handles[handle];
    context.fillRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
    context.strokeRect(point.x - handleSize / 2, point.y - handleSize / 2, handleSize, handleSize);
  }
  context.beginPath();
  context.arc(handles.rotate.x, handles.rotate.y, handleSize / 2, 0, Math.PI * 2);
  context.fill();
  context.stroke();
  context.restore();
}

function cubicPath(points: PointSample[]): string {
  const clean = points.filter((point, index) => !index || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > .1); if (clean.length < 2) return '';
  let path = `M ${clean[0].x} ${clean[0].y}`;
  for (let index = 0; index < clean.length - 1; index += 1) { const p0 = clean[Math.max(0, index - 1)]; const p1 = clean[index]; const p2 = clean[index + 1]; const p3 = clean[Math.min(clean.length - 1, index + 2)]; const c1x = p1.x + (p2.x - p0.x) / 6; const c1y = p1.y + (p2.y - p0.y) / 6; const c2x = p2.x - (p3.x - p1.x) / 6; const c2y = p2.y - (p3.y - p1.y) / 6; path += ` C ${c1x} ${c1y} ${c2x} ${c2y} ${p2.x} ${p2.y}`; }
  return path;
}

function illustrationTextPointAtViewCenter(size: { width: number; height: number }, view: ViewTransform): PointSample | undefined {
  if (![size.width, size.height, view.scale, view.offsetX, view.offsetY].every(Number.isFinite) || size.width <= 0 || size.height <= 0 || view.scale <= 0) return undefined;
  const x = (size.width / 2 - view.offsetX) / view.scale, y = (size.height / 2 - view.offsetY) / view.scale;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1_000_000 || Math.abs(y) > 1_000_000) return undefined;
  return { x, y, pressure: 0.5, time: 0 };
}

function safePathNodes(pathData: string) { try { return inspectPathNodes(pathData); } catch { return []; } }

function drawPathControls(context: CanvasRenderingContext2D, pathData: string, scale: number): void {
  context.save();
  context.fillStyle = '#fff'; context.strokeStyle = '#7454d8'; context.lineWidth = 1.5 / scale;
  for (const node of safePathNodes(pathData)) {
    for (const handle of [{ present: node.hasHandleIn, point: node.handleIn }, { present: node.hasHandleOut, point: node.handleOut }]) {
      if (!handle.present) continue;
      context.beginPath(); context.moveTo(node.anchor.x, node.anchor.y); context.lineTo(handle.point.x, handle.point.y); context.stroke();
      context.beginPath(); context.arc(handle.point.x, handle.point.y, 3.5 / scale, 0, Math.PI * 2); context.fill(); context.stroke();
    }
    const size = 8 / scale;
    context.fillRect(node.anchor.x - size / 2, node.anchor.y - size / 2, size, size);
    context.strokeRect(node.anchor.x - size / 2, node.anchor.y - size / 2, size, size);
  }
  context.restore();
}

export function IllustrationCanvas({ document }: { document: IllustrationDocument }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageCacheRef = useRef(new Map<string, HTMLImageElement>());
  const [imageRevision, setImageRevision] = useState(0);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [gesture, setGesture, gestureRef] = usePointerState<Gesture | undefined>(undefined);
  const mountedRef = useRef(true);
  const selectionNudgePendingRef = useRef<object | undefined>(undefined);
  const [shapePlacementOpen, setShapePlacementOpen, shapePlacementOpeningRef] = usePointerState<IllustrationShapePlacementOpening | undefined>(undefined);
  const shapePlacementPendingRef = useRef<object | undefined>(undefined);
  const [shapePlacementSubmitting, setShapePlacementSubmitting] = useState(false);
  const shapePlacementButtonRef = useRef<HTMLButtonElement>(null);
  const shapePlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const shapePlacementSourceLease = {};
  const bindShapePlacementSource = (source: HTMLButtonElement | null) => {
    if (source) { shapePlacementSourceRef.current = { source, lease: shapePlacementSourceLease }; shapePlacementButtonRef.current = source; }
    else if (shapePlacementSourceRef.current?.lease === shapePlacementSourceLease) { shapePlacementSourceRef.current = undefined; shapePlacementButtonRef.current = null; }
  };
  useLayoutEffect(() => {
    setShapePlacementOpen(undefined);
    return () => {
      const opening = shapePlacementOpeningRef.current;
      if (opening) { opening.retired = true; opening.lifetime.mounted = false; opening.lifetime.retire?.(); opening.unsubscribe?.(); }
      shapePlacementOpeningRef.current = undefined;
    };
  }, [document.id, setShapePlacementOpen, shapePlacementOpeningRef]);

  const [pathPoints, setPathPoints, pathPointsRef] = usePointerState<PointSample[]>([]);
  const pathCommitPendingRef = useRef(false);
  const [pathCommitting, setPathCommitting] = useState(false);
  const pathTargetRef = useRef<IllustrationVectorDrawingTarget | undefined>(undefined);
  const vectorLayerPendingRef = useRef(false);
  const [vectorLayerCreating, setVectorLayerCreating] = useState(false);
  const pointerFinishRef = useRef<Promise<void>>(Promise.resolve());
  const transformEditSourceRef = useRef<IllustrationTransformEditSource | undefined>(undefined);
  const [textDialogPoint, setTextDialogPoint, textDialogPointRef] = usePointerState<PointSample | undefined>(undefined);
  const textPlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const textPlacementSourceLease = {};
  const bindTextPlacementSource = (source: HTMLButtonElement | null) => {
    if (source) textPlacementSourceRef.current = { source, lease: textPlacementSourceLease };
    else if (textPlacementSourceRef.current?.lease === textPlacementSourceLease) textPlacementSourceRef.current = undefined;
  };
  const [lassoPlacementOpen, setLassoPlacementOpen, lassoPlacementOpeningRef] = usePointerState<IllustrationLassoPlacementOpening | undefined>(undefined);
  const lassoPlacementSourceRef = useRef<{ source: HTMLButtonElement; lease: object } | undefined>(undefined);
  const lassoPlacementSourceLease = {};
  const bindLassoPlacementSource = (source: HTMLButtonElement | null) => {
    if (source) lassoPlacementSourceRef.current = { source, lease: lassoPlacementSourceLease };
    else if (lassoPlacementSourceRef.current?.lease === lassoPlacementSourceLease) lassoPlacementSourceRef.current = undefined;
  };
  useLayoutEffect(() => () => {
    const opening = lassoPlacementOpeningRef.current;
    if (opening) { opening.retired = true; opening.unsubscribe?.(); }
  }, [lassoPlacementOpeningRef]);

  const [textEdit, setTextEdit, textEditRef] = usePointerState<TextEditSession | undefined>(undefined);
  const [textEditPending, setTextEditPending] = useState(false);
  const textEditObject = textEdit?.object;
  const textEditOpeningId = textEdit?.id;
  const textEditorRef = useRef<HTMLTextAreaElement>(null);
  const textEditClosingRef = useRef(false);
  const tool = useEditorStore((state) => state.selectedTool);
  const nodeRenderTimeMs = useEditorStore((state) => state.canvasAnimation?.illustrationTimeMs);
  const color = useEditorStore((state) => state.primaryColor);
  const brushSize = useEditorStore((state) => state.brushSize);
  const brushPreset = useEditorStore((state) => state.brushPreset);
  const opacity = useEditorStore((state) => state.opacity);
  const zoom = useEditorStore((state) => state.zoom);
  const setZoom = useEditorStore((state) => state.setZoom);
  const applyToActiveDocument = useEditorStore((state) => state.apply);
  const apply = useCallback((label: string, operations: CanvasOperation[], expectedDocumentRevision?: number) => mountedRef.current ? applyToActiveDocument(label, operations, document.id, expectedDocumentRevision) : Promise.resolve(false), [applyToActiveDocument, document.id]);
  const selectedIds = useEditorStore((state) => state.selectedEntityIds);
  const nudgeSelection = useIllustrationSelectionEdit(document, selectedIds);
  const setSelectedId = useEditorStore((state) => state.setSelectedEntity);
  const setSelectedIds = useEditorStore((state) => state.setSelectedEntities);
  const toggleSelectedId = useEditorStore((state) => state.toggleSelectedEntity);
  const setCanvasViewport = useEditorStore((state) => state.setCanvasViewport);
  const publishedViewport = useRef<Parameters<typeof setCanvasViewport>[0]>(undefined);
  const revealRequest = useEditorStore((state) => state.revealRequest);
  const handledRevealRef = useRef<string | undefined>(undefined);
  const playbackMap = useEditorStore((state) => state.playbacks);
  const playbacks = Object.values(playbackMap).filter((entry) => entry.documentId === document.id);

  useEffect(() => {
    const pendingGesture = gestureRef;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const transformSource = transformEditSourceRef.current;
      if (transformSource) { transformSource.retired = true; transformSource.unsubscribe?.(); transformSource.unsubscribe = undefined; transformEditSourceRef.current = undefined; }
      if (publishedViewport.current && useEditorStore.getState().canvasViewport === publishedViewport.current) setCanvasViewport(undefined);
      publishedViewport.current = undefined;
      const pendingLock = pendingGesture.current?.lockPromise;
      if (pendingLock) void pendingLock.then((lock) => lock.lockId ? window.aidraw.releaseHumanLock(lock.lockId) : undefined).catch(() => undefined);
    };
  }, [gestureRef, setCanvasViewport]);

  useEffect(() => {
    if (tool !== 'bezier') { setPathPoints([]); pathTargetRef.current = undefined; }
  }, [tool, setPathPoints]);

  useEffect(() => {
    if (!textEditOpeningId) return;
    const editor = textEditorRef.current;
    editor?.focus({ preventScroll: true });
    editor?.setSelectionRange(0, editor.value.length);
  }, [textEditOpeningId]);

  const view = useMemo<ViewTransform>(() => {
    const fit = Math.min((size.width - 128) / document.artboard.width, (size.height - 112) / document.artboard.height);
    const scale = Math.max(0.01, fit * zoom);
    return {
      scale,
      offsetX: (size.width - document.artboard.width * scale) / 2 + pan.x,
      offsetY: (size.height - document.artboard.height * scale) / 2 + pan.y,
    };
  }, [document.artboard.height, document.artboard.width, pan.x, pan.y, size.height, size.width, zoom]);
  const textEditStyle = useMemo(
    () => textEditObject ? illustrationTextEditorStyle(document, textEditObject, view) : undefined,
    [document, textEditObject, view],
  );

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: Math.max(1, entry.contentRect.width), height: Math.max(1, entry.contentRect.height) }));
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const current = useEditorStore.getState().snapshot?.activeDocument;
    if (!mountedRef.current || current?.kind !== 'illustration' || current.id !== document.id) return;
    const next = { x: -view.offsetX / view.scale, y: -view.offsetY / view.scale, width: size.width / view.scale, height: size.height / view.scale };
    publishedViewport.current = next; setCanvasViewport(next);
  }, [document.id, setCanvasViewport, size.height, size.width, view.offsetX, view.offsetY, view.scale]);

  useEffect(() => {
    if (!revealRequest || revealRequest.documentId !== document.id || handledRevealRef.current === revealRequest.id) return;
    const object = document.objects[revealRequest.objectId];
    if (!object) return;
    handledRevealRef.current = revealRequest.id;
    const bounds = approximateLocalObjectBounds(object);
    const matrix = createIllustrationObjectWorldFrames(document, undefined, { allowSingularBounds: true, purpose: 'reveal' })(object)?.matrix ?? objectMatrix(object), localX = bounds.x + bounds.width / 2, localY = bounds.y + bounds.height / 2;
    const centerX = matrix.a! * localX + matrix.c! * localY + matrix.e!;
    const centerY = matrix.b! * localX + matrix.d! * localY + matrix.f!;
    setPan({
      x: (document.artboard.width / 2 - centerX) * view.scale,
      y: (document.artboard.height / 2 - centerY) * view.scale,
    });
  }, [document, revealRequest, view.scale]);

  useEffect(() => {
    for (const asset of Object.values(document.assets)) {
      if (!asset.data || !asset.mimeType.startsWith('image/') || imageCacheRef.current.has(asset.id)) continue;
      const image = new Image();
      image.onload = () => setImageRevision((value) => value + 1);
      image.src = `data:${asset.mimeType};base64,${asset.data}`;
      imageCacheRef.current.set(asset.id, image);
    }
  }, [document.assets]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    context.save();
    context.translate(view.offsetX, view.offsetY);
    context.scale(view.scale, view.scale);
    context.shadowColor = 'rgba(53, 43, 68, .16)';
    context.shadowBlur = 28 / view.scale;
    context.shadowOffsetY = 9 / view.scale;
    context.fillStyle = document.artboard.background ?? '#ffffff00';
    context.fillRect(0, 0, document.artboard.width, document.artboard.height);
    context.shadowColor = 'transparent';
    context.save();
    context.beginPath();
    context.rect(0, 0, document.artboard.width, document.artboard.height);
    context.clip();
    const replayMasks = collectReplayMasks(playbacks);
    const paintPreviews = new Map<string, RasterStroke[]>();
    for (const playback of playbacks) for (const operation of playback.operations) {
      if (operation.kind !== 'illustration.paint.stroke') continue;
      try {
        const points = Array.isArray(operation.stroke.points) ? operation.stroke.points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y)) : [];
        if (!points.length) continue;
        const previews = paintPreviews.get(operation.layerId) ?? [];
        previews.push({ ...operation.stroke, points });
        paintPreviews.set(operation.layerId, previews);
      } catch { /* Malformed transient playback must not take down the editor. */ }
    }
    if (gesture?.kind === 'stroke' && tool !== 'pen' && tool !== 'pencil') {
      const layer = gesture.paintTarget && document.revision === gesture.paintTarget.documentRevision
        ? resolveIllustrationPaintLayer(document, [gesture.paintTarget.layerId]) : undefined;
      if (layer) {
        const presetId = tool === 'eraser' ? 'eraser' : brushPreset;
        const preset = resolveRasterBrushPreset(presetId, document.brushPresets ?? []);
        const builtIn = presetId in BUILT_IN_RASTER_BRUSH_PRESETS;
        const previews = paintPreviews.get(layer.id) ?? [];
        previews.push({
          id: 'gesture-preview', actorId: HUMAN_ACTOR.id, points: gesture.points, color, size: brushSize, opacity,
          hardness: preset.hardness, flow: preset.flow, mode: tool === 'eraser' ? 'erase' : 'paint',
          preset: tool === 'eraser' ? 'eraser' : builtIn ? presetId as RasterStroke['preset'] : 'custom',
          brushPresetId: preset.id, dynamics: rasterBrushDynamics(preset, 0),
        });
        paintPreviews.set(layer.id, previews);
      }
    }
    const nodeFrames = tool === 'node' ? createIllustrationObjectWorldFrames(document) : undefined;
    const shapePreview = gesture?.kind === 'shape' && gesture.vectorTarget?.documentRevision === document.revision ? gestureToShape(gesture, tool, document, color, brushSize, opacity, selectedIds) : undefined;
    const objectChildren = new Set(Object.values(document.objects).flatMap((object) => object.type === 'group' ? object.childIds : []));
    const surface = () => { const value = window.document.createElement('canvas'); value.width = document.artboard.width; value.height = document.artboard.height; return value; };
    const drawObjectEntry = (target: CanvasRenderingContext2D, objectId: string, visiting = new Set<string>(), preview?: IllustrationTransformPreview) => {
      if (visiting.has(objectId) || replayMasks.objectIds.has(objectId) || preview && !preview.only.has(objectId)) return;
      const object = (preview?.objects ?? document.objects)[objectId]; if (!object?.visible) return;
      if (object.type !== 'group') {
        target.save(); const mask = object.maskObjectId ? (preview?.objects ?? document.objects)[object.maskObjectId] : undefined; const maskPath = mask ? transformedObjectPath(mask) : undefined; if (maskPath) target.clip(maskPath); drawObject(target, object, tool !== 'select' && selectedIds.includes(object.id), imageCacheRef.current); target.restore(); return;
      }
      const nextVisiting = new Set(visiting); nextVisiting.add(objectId);
      const transformed = illustrationObjectHasTransform(object); const isolate = illustrationGroupRequiresIsolation(object);
      if (!isolate) {
        target.save();
        try { if (transformed) applyObjectTransform(target, object); for (const childId of object.childIds) drawObjectEntry(target, childId, nextVisiting, preview); }
        finally { target.restore(); }
        return;
      }
      const buffer = surface(); const bufferContext = buffer.getContext('2d'); if (!bufferContext) return;
      for (const childId of object.childIds) drawObjectEntry(bufferContext, childId, nextVisiting, preview);
      target.save(); const mask = object.maskObjectId ? (preview?.objects ?? document.objects)[object.maskObjectId] : undefined; const maskPath = mask ? transformedObjectPath(mask) : undefined; if (maskPath) target.clip(maskPath); applyObjectTransform(target, object); target.filter = objectFilter(object); target.drawImage(buffer, 0, 0); target.restore();
    };

    const drawLayer = (layerId: string, target = context, preview?: IllustrationTransformPreview) => {
      const layer = document.layers[layerId];
      if (!layer?.visible || preview && !preview.layers.has(layerId)) return;
      const drawContents = (output: CanvasRenderingContext2D) => {
        if (layer.type === 'paint') {
          const plan = paintTileCachePlan(layer, document.assets);
          const masksCachedStroke = plan ? layer.strokes.slice(0, plan.strokeCount).some((stroke) => replayMasks.strokeIds.has(stroke.id)) : false;
          const loadedTiles = !masksCachedStroke && plan ? plan.entries.map((entry) => ({ ...entry, image: imageCacheRef.current.get(entry.assetId) })).filter((entry) => entry.image?.complete && entry.image.naturalWidth === layer.tileSize && entry.image.naturalHeight === layer.tileSize) : [];
          const useCache = Boolean(plan && !masksCachedStroke && loadedTiles.length === plan.entries.length);
          if (useCache) for (const entry of loadedTiles) output.drawImage(entry.image!, entry.tileX * layer.tileSize, entry.tileY * layer.tileSize);
          for (const stroke of layer.strokes.slice(useCache ? plan!.strokeCount : 0)) {
            if (replayMasks.strokeIds.has(stroke.id)) continue;
            renderRasterStroke(output, stroke);
          }
          for (const stroke of paintPreviews.get(layer.id) ?? []) {
            try { renderRasterStroke(output, stroke); }
            catch { /* A malformed transient stroke must not take down the editor. */ }
          }
        } else if (layer.type === 'vector') {
          for (const objectId of layer.objectIds) if (!objectChildren.has(objectId)) drawObjectEntry(output, objectId, new Set<string>(), preview);
          if (!preview && shapePreview?.layerId === layer.id) drawObject(output, shapePreview, false);
        } else for (const childId of layer.childIds) drawLayer(childId, output, preview);
      };
      const erasesPaint = layer.type === 'paint' && (layer.strokes.some((stroke) => stroke.mode === 'erase') || paintPreviews.get(layer.id)?.some((stroke) => stroke.mode === 'erase'));
      const isolated = erasesPaint || layer.opacity !== 1 || layer.blendMode !== 'normal' || Boolean(layer.filters?.length);
      target.save();
      const maskLayer = layer.maskLayerId ? document.layers[layer.maskLayerId] : undefined;
      if (maskLayer?.type === 'vector') { const maskPath = new Path2D(); for (const objectId of maskLayer.objectIds) { const path = (preview?.objects ?? document.objects)[objectId] ? transformedObjectPath((preview?.objects ?? document.objects)[objectId]) : undefined; if (path) maskPath.addPath(path); } target.clip(maskPath); }
      if (isolated) {
        const buffer = erasesPaint ? window.document.createElement('canvas') : surface();
        // Erasure belongs to this layer. Match the receiving bitmap and transform
        // so a normal viewport draw does not allocate a whole-artboard surface.
        if (erasesPaint) { buffer.width = target.canvas.width; buffer.height = target.canvas.height; }
        const bufferContext = buffer.getContext('2d');
        if (bufferContext) {
          if (erasesPaint) bufferContext.setTransform(target.getTransform());
          drawContents(bufferContext);
          target.globalAlpha *= layer.opacity; target.globalCompositeOperation = layer.blendMode === 'normal' ? 'source-over' : layer.blendMode; target.filter = adjustmentFilter(layer.filters);
          if (erasesPaint) target.resetTransform();
          target.drawImage(buffer, 0, 0);
        }
      } else drawContents(target);
      target.restore();
    };
    for (const layerId of document.layerIds) drawLayer(layerId);

    context.save(); context.globalAlpha = 0.9; context.lineWidth = 1 / view.scale; context.setLineDash([4 / view.scale, 3 / view.scale]);
    for (const guide of document.guides ?? []) { const position = gesture?.kind === 'guide' && gesture.guideId === guide.id ? (guide.orientation === 'vertical' ? gesture.end.x : gesture.end.y) : guide.position; context.strokeStyle = guide.color; context.beginPath(); if (guide.orientation === 'vertical') { context.moveTo(position, 0); context.lineTo(position, document.artboard.height); } else { context.moveTo(0, position); context.lineTo(document.artboard.width, position); } context.stroke(); }
    context.setLineDash([]); context.restore();

    for (const playback of playbacks) {
      context.save();
      for (const operation of playback.operations) {
        try {
          if (operation.kind === 'illustration.object.add' || operation.kind === 'illustration.object.replace') {
            drawObject(context, operation.object, false, imageCacheRef.current);
          }
        } catch {
          // A malformed transient playback must never take down the editor.
        }
      }
      context.restore();
    }

    let groupedTransformPreview: GroupedTransformResult | undefined;
    let nodePreview: PathObject | undefined;
    if (gesture) {
      context.save();
      if (gesture.kind === 'stroke') {
        if (tool === 'pen' || tool === 'pencil') {
          context.fillStyle = color;
          context.globalAlpha = opacity;
          context.fill(outlinePath(pressureOutline(gesture.points, { size: brushSize, thinning: tool === 'pen' ? 0.62 : 0.12, smoothing: tool === 'pen' ? 0.65 : 0.25, streamline: 0.35, simulatePressure: false })));
        }
      } else if (gesture.kind === 'move' || gesture.kind === 'scale' || gesture.kind === 'rotate') {
        if (gesture.transformEditSource && currentTransformEditDocument(gesture.transformEditSource)) {
        groupedTransformPreview = gesture.groupedTransformPlan ? groupedGestureResult(gesture) : undefined;
        const previews = gesture.groupedTransformPlan ? groupedTransformPreview?.objects ?? [] : transformedGestureObjects(gesture, document);
        context.globalAlpha = 0.72;
        if (gesture.groupedTransformPlan && groupedTransformPreview) {
          const objects = { ...document.objects, ...Object.fromEntries(previews.map((object) => [object.id, object])) };
          const layers = new Set<string>();
          for (const object of previews) {
            let layer = document.layers[object.layerId];
            while (layer && !layers.has(layer.id)) { layers.add(layer.id); if (!layer.parentId) break; layer = document.layers[layer.parentId]; }
          }
          const preview: IllustrationTransformPreview = { objects, only: gesture.groupedTransformPlan.previewIds, layers };
          for (const layerId of document.layerIds) drawLayer(layerId, context, preview);
        } else if (!gesture.groupedTransformPlan) for (const preview of previews) drawObject(context, preview, false, imageCacheRef.current);
        if (gesture.kind === 'move' && previews.length === 1 && gesture.originalObjects?.[0]) {
          const snapped = gesture.groupedTransformPlan ? groupedTransformPreview! : snapObjectTransform(document, gesture.originalObjects[0], previews[0].transform);
          context.globalAlpha = 1; context.strokeStyle = '#ef6387'; context.lineWidth = 1 / view.scale; context.setLineDash([5 / view.scale, 4 / view.scale]);
          if (snapped.guideX !== undefined) { context.beginPath(); context.moveTo(snapped.guideX, 0); context.lineTo(snapped.guideX, document.artboard.height); context.stroke(); }
          if (snapped.guideY !== undefined) { context.beginPath(); context.moveTo(0, snapped.guideY); context.lineTo(document.artboard.width, snapped.guideY); context.stroke(); }
          context.setLineDash([]);
        }
      }
      } else if (gesture.kind === 'lasso') {
        const polygon = [...gesture.points, gesture.end]; context.fillStyle = 'rgba(130, 104, 221, .08)'; context.strokeStyle = '#7454d8'; context.lineWidth = 1.5 / view.scale; context.setLineDash([6 / view.scale, 4 / view.scale]); context.beginPath(); polygon.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y)); if (polygon.length > 2) context.closePath(); context.fill(); context.stroke(); context.setLineDash([]);
      } else if (gesture.kind === 'gradient') {
        if (gesture.transformEditSource && currentTransformEditDocument(gesture.transformEditSource)) {
        context.strokeStyle = '#8268dd'; context.lineWidth = 2 / view.scale; context.beginPath(); context.moveTo(gesture.start.x, gesture.start.y); context.lineTo(gesture.end.x, gesture.end.y); context.stroke(); context.fillStyle = '#fff';
        for (const point of [gesture.start, gesture.end]) { context.beginPath(); context.arc(point.x, point.y, 5 / view.scale, 0, Math.PI * 2); context.fill(); context.stroke(); }
      }
      } else if (gesture.kind === 'crop') {
        const source = gesture.transformEditSource;
        const active = source && currentTransformEditDocument(source);
        const captured = source?.targets[0], object = active && captured ? active.objects[captured.id] : undefined;
        if (source && active && object?.type === 'image') {
          const useWorldFrame = source.animationTimeMs === undefined;
          const frame = useWorldFrame ? createIllustrationObjectWorldFrames(active)(object) : undefined;
          const start = useWorldFrame ? frame?.toLocal(gesture.start) : worldToLocal(object, gesture.start);
          const end = useWorldFrame ? frame?.toLocal(gesture.end) : worldToLocal(object, gesture.end);
          if (start && end) {
            const rect = normalizedDisplayCrop(object, start, end, gesture.constrain ? object.width / object.height : undefined);
            const matrix = frame?.matrix ?? objectMatrix(object);
          context.save(); context.transform(matrix.a!, matrix.b!, matrix.c!, matrix.d!, matrix.e!, matrix.f!); const shade = new Path2D(); shade.rect(0, 0, object.width, object.height); shade.rect(rect.x, rect.y, rect.width, rect.height); context.fillStyle = 'rgba(0,0,0,.32)'; context.fill(shade, 'evenodd'); context.strokeStyle = '#fff'; context.lineWidth = 1.5 / view.scale; context.setLineDash([6 / view.scale, 4 / view.scale]); context.strokeRect(rect.x, rect.y, rect.width, rect.height); context.setLineDash([]); for (const point of [{ x: rect.x, y: rect.y }, { x: rect.x + rect.width, y: rect.y }, { x: rect.x + rect.width, y: rect.y + rect.height }, { x: rect.x, y: rect.y + rect.height }]) { context.fillStyle = '#fff'; context.fillRect(point.x - 4 / view.scale, point.y - 4 / view.scale, 8 / view.scale, 8 / view.scale); context.strokeStyle = '#7454d8'; context.strokeRect(point.x - 4 / view.scale, point.y - 4 / view.scale, 8 / view.scale, 8 / view.scale); } context.restore();
          }
        }
      } else if (gesture.kind === 'node' && gesture.pathObject && gesture.pathNodeIndex !== undefined && gesture.pathPointKind) {
        const nodeSource = gesture.nodeEditSource, displayed = document.objects[gesture.pathObject.id];
        const frame = nodeSource && currentNodeEditDocument(nodeSource) && displayed?.type === 'path' ? nodeFrames?.(displayed) : undefined;
        const local = frame?.toLocal(gesture.end);
        if (frame && local && displayed?.type === 'path') {
          const preview = { ...displayed, pathData: movePathPoint(gesture.pathObject.pathData, gesture.pathNodeIndex, gesture.pathPointKind, local.x, local.y, Boolean(gesture.constrain) && gesture.pathPointKind !== 'anchor') };
          nodePreview = preview;
          const matrix = frame.parentMatrix;
          context.save();
          try { context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f); drawObject(context, preview, true, imageCacheRef.current); }
          finally { context.restore(); }
        }
      }
      context.restore();
    }

    if (pathPoints.length) {
      context.save(); context.strokeStyle = '#8268dd'; context.lineWidth = 2 / view.scale;
      const preview = cubicPath(pathPoints);
      if (preview) { context.stroke(new Path2D(preview)); drawPathControls(context, preview, view.scale); }
      else { const point = pathPoints[0]; context.fillStyle = '#fff'; context.fillRect(point.x - 4 / view.scale, point.y - 4 / view.scale, 8 / view.scale, 8 / view.scale); context.strokeRect(point.x - 4 / view.scale, point.y - 4 / view.scale, 8 / view.scale, 8 / view.scale); }
      context.restore();
    }
    if (tool === 'node') for (const id of selectedIds) {
      const object = document.objects[id]; if (object?.type !== 'path') continue; const frame = nodeFrames?.(object); if (!frame) continue;
      const matrix = frame.matrix;
      context.save(); context.transform(matrix.a!, matrix.b!, matrix.c!, matrix.d!, matrix.e!, matrix.f!);
      drawPathControls(context, nodePreview?.id === object.id ? nodePreview.pathData : object.pathData, view.scale);
      context.restore();
    }
    if (tool === 'crop' && !gesture) {
      const frames = nodeRenderTimeMs === undefined ? createIllustrationObjectWorldFrames(document) : undefined;
      for (const id of selectedIds) {
        const object = document.objects[id]; if (object?.type !== 'image') continue; const matrix = frames ? frames(object)?.matrix : objectMatrix(object); if (!matrix) continue; context.save(); context.transform(matrix.a!, matrix.b!, matrix.c!, matrix.d!, matrix.e!, matrix.f!); context.strokeStyle = '#7454d8'; context.lineWidth = 1.5 / view.scale; context.setLineDash([7 / view.scale, 4 / view.scale]); context.strokeRect(0, 0, object.width, object.height); context.setLineDash([]); for (const point of [{ x: 0, y: 0 }, { x: object.width, y: 0 }, { x: object.width, y: object.height }, { x: 0, y: object.height }]) { context.fillStyle = '#fff'; context.fillRect(point.x - 4 / view.scale, point.y - 4 / view.scale, 8 / view.scale, 8 / view.scale); context.strokeStyle = '#7454d8'; context.strokeRect(point.x - 4 / view.scale, point.y - 4 / view.scale, 8 / view.scale, 8 / view.scale); } context.restore();
      }
    }
    if (tool === 'select') {
      const selectedObjects = selectedIds.map((id) => document.objects[id]).filter((object): object is IllustrationObject => Boolean(object?.visible));
      const displayedObjects = gesture && (gesture.kind === 'move' || gesture.kind === 'scale' || gesture.kind === 'rotate') && gesture.transformEditSource && currentTransformEditDocument(gesture.transformEditSource) ? transformedGestureObjects(gesture, document) : selectedObjects;
      const bounds = gesture?.groupedTransformPlan ? groupedTransformPreview?.bounds : illustrationSelectionUsesGroups(document, selectedObjects) ? groupedIllustrationSelectionBounds(document, selectedObjects, nodeRenderTimeMs) : selectionWorldBounds(displayedObjects);
      if (bounds) drawSelectionControls(context, bounds, view.scale);
    }

    context.restore();
    context.lineWidth = 1 / view.scale;
    context.strokeStyle = 'rgba(67, 52, 86, .25)';
    context.strokeRect(0, 0, document.artboard.width, document.artboard.height);
    context.restore();
  }, [brushPreset, brushSize, color, document, gesture, imageRevision, nodeRenderTimeMs, opacity, pathPoints, playbacks, selectedIds, size, tool, view.offsetX, view.offsetY, view.scale]);

  const toWorld = useCallback((event: ReactPointerEvent<HTMLCanvasElement> | ReactMouseEvent<HTMLCanvasElement>): PointSample => ({
    x: (event.nativeEvent.offsetX - view.offsetX) / view.scale,
    y: (event.nativeEvent.offsetY - view.offsetY) / view.scale,
    pressure: ('pressure' in event && event.pressure) || 0.5,
    time: event.timeStamp,
  }), [view]);

  const beginTextEdit = (object: TextObject) => {
    const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
    if (!mountedRef.current || currentDocument?.kind !== 'illustration' || currentDocument.id !== document.id) return;
    const currentObject = currentDocument.objects[object.id];
    if (!illustrationTextObjectIsEditable(currentDocument, currentObject)) return;
    textEditClosingRef.current = false;
    setTextEditPending(false);
    void cancelGesture().catch(() => {
      const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
      if (mountedRef.current && currentDocument?.kind === 'illustration' && currentDocument.id === document.id) {
        useEditorStore.getState().notify('Could not confirm the drawing action. Check the canvas before trying again.', 'warning');
      }
    });
    setSelectedId(currentObject.id);
    setTextEdit({ id: createId('text-edit'), object: structuredClone(currentObject), draft: currentObject.text });
  };

  const cancelTextEdit = () => {
    textEditClosingRef.current = true;
    setTextEditPending(false);
    setTextEdit(undefined);
    canvasRef.current?.focus({ preventScroll: true });
  };

  const updateTextDraft = (draft: string) => {
    const session = textEditRef.current;
    if (session && !textEditClosingRef.current) setTextEdit({ ...session, draft });
  };

  const commitTextEdit = async (restoreCanvasFocus = false) => {
    const session = textEditRef.current;
    if (!session || textEditClosingRef.current || !mountedRef.current) return;
    const ownsOpening = () => mountedRef.current && textEditRef.current === session;
    textEditClosingRef.current = true;
    setTextEditPending(true);
    if (restoreCanvasFocus) canvasRef.current?.focus({ preventScroll: true });
    const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
    const currentObject = currentDocument?.kind === 'illustration' ? currentDocument.objects[session.object.id] : undefined;
    let committed = false;
    try {
      if (currentDocument?.id !== document.id || currentDocument.kind !== 'illustration' || !illustrationTextObjectIsEditable(currentDocument, currentObject)) {
        useEditorStore.getState().notify('The text is no longer visible and unlocked in this document. Your draft is still open.', 'warning');
      } else {
        committed = session.draft === session.object.text || await apply('Edit text on canvas', [{
          kind: 'illustration.object.replace',
          object: replaceStyledText(session.object, session.draft),
          expectedRevision: session.object.revision,
        }], currentDocument.revision);
      }
    } catch {
      if (ownsOpening()) useEditorStore.getState().notify('Text edit completion could not be confirmed. Your draft is still open; check the document before trying again.', 'warning');
    }
    if (!ownsOpening()) return;
    textEditClosingRef.current = false;
    setTextEditPending(false);
    if (committed) { setTextEdit(undefined); return; }
    window.requestAnimationFrame(() => {
      if (ownsOpening() && useEditorStore.getState().snapshot?.activeDocument?.id === document.id) textEditorRef.current?.focus({ preventScroll: true });
    });
  };

  const onTextEditorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.currentTarget?.isConnected === false) return;
    if (!textEdit || textEditRef.current?.id !== textEdit.id) return;
    const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
    if (!mountedRef.current || currentDocument?.kind !== 'illustration' || currentDocument.id !== document.id) return;
    if (event.key === 'Escape' && (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) return;
    if (event.key === 'Enter' && (event.altKey || event.ctrlKey === event.metaKey || event.shiftKey)) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelTextEdit(); }
    else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.stopPropagation(); void commitTextEdit(true); }
  };

  const openTextPlacementInView = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (event.defaultPrevented) return;
    const source = event.currentTarget;
    const ownsSource = () => mountedRef.current && source.isConnected && textPlacementSourceRef.current?.source === source && textPlacementSourceRef.current?.lease === textPlacementSourceLease
      && !textDialogPointRef.current && !textEditRef.current && !shapePlacementOpeningRef.current && !shapePlacementPendingRef.current
      && !selectionNudgePendingRef.current && !gestureRef.current && !pathCommitPendingRef.current && !pathPointsRef.current.length;
    const ownsOpening = () => {
      if (!ownsSource()) return false;
      const current = useEditorStore.getState(), active = current.snapshot?.activeDocument;
      return tool === 'text' && current.selectedTool === tool && active?.kind === 'illustration' && active.id === document.id && active.revision === document.revision
        && current.selectedEntityIds === selectedIds && current.primaryColor === color && current.brushSize === brushSize && current.opacity === opacity && ownsSource();
    };
    if (!ownsOpening()) return;
    const current = useEditorStore.getState(), active = current.snapshot?.activeDocument;
    if (active?.kind !== 'illustration' || !resolveIllustrationVectorLayer(active)) {
      if (ownsOpening()) current.notify('Create or unlock a visible vector layer before adding text.', 'warning');
      return;
    }
    const point = illustrationTextPointAtViewCenter(size, view);
    if (!point) {
      if (ownsOpening()) current.notify('Move the view closer to the artboard before adding text at its center.', 'warning');
      return;
    }
    if (!ownsOpening()) return;
    setTextDialogPoint(point);
  };
  const lassoPlacementDocument = (opening: IllustrationLassoPlacementOpening): IllustrationDocument | undefined => {
    const ownsOpening = () => mountedRef.current && !opening.retired && lassoPlacementOpeningRef.current === opening
      && !textDialogPointRef.current && !textEditRef.current && !shapePlacementOpeningRef.current && !shapePlacementPendingRef.current
      && !selectionNudgePendingRef.current && !gestureRef.current && !pathCommitPendingRef.current && !pathPointsRef.current.length;
    if (!ownsOpening()) return undefined;
    const current = useEditorStore.getState(), active = current.snapshot?.activeDocument;
    return active?.kind === 'illustration' && active.id === opening.document.id && active.revision === opening.document.revision
      && current.selectedTool === 'lasso' && current.selectedEntityIds === opening.selection && ownsOpening() ? active : undefined;
  };
  const closeLassoPlacement = (opening: IllustrationLassoPlacementOpening) => {
    if (lassoPlacementOpeningRef.current !== opening) return;
    opening.retired = true; opening.unsubscribe?.(); opening.unsubscribe = undefined; setLassoPlacementOpen(undefined);
  };
  const openLassoPlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (event.defaultPrevented) return;
    const source = event.currentTarget;
    const ownsSource = () => mountedRef.current && source.isConnected && lassoPlacementSourceRef.current?.source === source && lassoPlacementSourceRef.current?.lease === lassoPlacementSourceLease
      && !lassoPlacementOpeningRef.current && !textDialogPointRef.current && !textEditRef.current && !shapePlacementOpeningRef.current && !shapePlacementPendingRef.current
      && !selectionNudgePendingRef.current && !gestureRef.current && !pathCommitPendingRef.current && !pathPointsRef.current.length;
    const activationDocument = () => {
      if (!ownsSource()) return undefined;
      const current = useEditorStore.getState(), active = current.snapshot?.activeDocument;
      return tool === 'lasso' && current.selectedTool === tool && active?.kind === 'illustration' && active.id === document.id
        && active.revision === document.revision && current.selectedEntityIds === selectedIds && ownsSource() ? active : undefined;
    };
    const active = activationDocument(); if (!active) return;
    const opening: IllustrationLassoPlacementOpening = { id: createId('lasso-placement'), document: active, selection: selectedIds, retired: false, pending: false };
    if (activationDocument() !== active) return;
    setLassoPlacementOpen(opening);
    const unsubscribe = useEditorStore.subscribe(() => { if (!lassoPlacementDocument(opening)) opening.retired = true; });
    opening.unsubscribe = unsubscribe;
    if (!lassoPlacementDocument(opening)) opening.retired = true;
    if (lassoPlacementOpeningRef.current !== opening) { opening.retired = true; unsubscribe(); opening.unsubscribe = undefined; }
  };
  const lassoPlacementError = (opening: IllustrationLassoPlacementOpening, value: string): string | undefined => {
    if (!lassoPlacementDocument(opening)) return 'The document, tool or selection changed. Reopen Select polygon at coordinates.';
    try { parseIllustrationLassoCoordinates(value); }
    catch (error) { return error instanceof Error ? error.message : 'The lasso vertices could not be read.'; }
  };
  const previewLassoPlacement = (value: string) => {
    try {
      const points = parseIllustrationLassoCoordinates(value), left = Math.min(...points.map(point => point.x)), top = Math.min(...points.map(point => point.y));
      const width = Math.max(1, Math.max(...points.map(point => point.x)) - left), height = Math.max(1, Math.max(...points.map(point => point.y)) - top);
      return <><span>{points.length} polygon vertices · artboard coordinates</span><svg role="img" aria-label="Illustration lasso polygon outline preview" viewBox={left + ' ' + top + ' ' + width + ' ' + height} width="240" height="160"><polygon points={points.map(point => point.x + ',' + point.y).join(' ')} fill="none" stroke="#55aaff" strokeWidth={Math.max(width, height) / 120} /></svg><small>Outline preview. Select replaces the current object selection using intersecting visible geometry. Artwork stays unchanged.</small></>;
    } catch { return <span>Enter 3–32 decimal X, Y vertices separated by semicolons to preview the closed polygon.</span>; }
  };
  const confirmLassoPlacement = async (opening: IllustrationLassoPlacementOpening, value: string) => {
    if (opening.pending) return;
    const error = lassoPlacementError(opening, value); if (error) throw new Error(error);
    const points = parseIllustrationLassoCoordinates(value); opening.pending = true;
    try {
      const { lassoSelectsIllustrationObjects } = await loadIllustrationLassoGeometry();
      const active = lassoPlacementDocument(opening);
      if (!active) throw new Error('The document, tool or selection changed. Reopen Select polygon at coordinates.');
      const selectable = createIllustrationSelectionEligibility(active);
      const ids = lassoSelectsIllustrationObjects(points, Object.values(active.objects)).filter((id) => Object.hasOwn(active.objects, id) && selectable(active.objects[id]));
      if (!lassoPlacementDocument(opening)) throw new Error('The document, tool or selection changed. Reopen Select polygon at coordinates.');
      setSelectedIds(ids); closeLassoPlacement(opening);
    } finally { opening.pending = false; }
  };

  const retireTransformEditSource = (source = transformEditSourceRef.current, releaseGesture = true) => {
    if (!source) return;
    source.retired = true; source.unsubscribe?.(); source.unsubscribe = undefined;
    if (transformEditSourceRef.current === source) transformEditSourceRef.current = undefined;
    const pending = gestureRef.current;
    if (releaseGesture && pending?.transformEditSource === source) {
      setGesture(undefined);
      void pending.lockPromise?.then((lock) => lock?.lockId ? window.aidraw.releaseHumanLock(lock.lockId) : undefined).catch(() => {
        const active = useEditorStore.getState().snapshot?.activeDocument;
        if (mountedRef.current && active?.kind === 'illustration' && active.id === source.documentId) useEditorStore.getState().notify('Could not confirm the drawing action. Check the canvas before trying again.', 'warning');
      });
    }
  };
  const currentTransformEditDocument = (source: IllustrationTransformEditSource, requireOwner = true): IllustrationDocument | undefined => {
    if (source.retired || !mountedRef.current || requireOwner && transformEditSourceRef.current !== source
      || canvasRef.current !== source.canvas || source.canvas.isConnected === false) return undefined;
    const current = useEditorStore.getState(), active = current.snapshot?.activeDocument;
    if (active?.kind !== 'illustration' || active.id !== source.documentId || active.revision !== source.documentRevision
      || current.selectedTool !== source.tool || current.selectedEntityIds !== source.selection
      || current.canvasAnimation !== source.animation || current.canvasAnimation?.illustrationTimeMs !== source.animationTimeMs) return undefined;
    const eligible = createIllustrationSelectionEligibility(active);
    return source.targets.every((target) => {
      const object = Object.hasOwn(active.objects, target.id) ? active.objects[target.id] : undefined;
      return Boolean(object && object.revision === target.revision && eligible(object));
    }) ? active : undefined;
  };
  const captureTransformEditSource = (document: IllustrationDocument, selection: string[], objects: IllustrationObject[], canvas: HTMLCanvasElement, tool: IllustrationTransformEditSource['tool'] = 'select'): IllustrationTransformEditSource | undefined => {
    const animation = useEditorStore.getState().canvasAnimation;
    if (!objects.length || new Set(objects.map((object) => object.id)).size !== objects.length
      || objects.some((object) => !Object.hasOwn(document.objects, object.id) || document.objects[object.id] !== object)
      || animation?.illustrationTimeMs !== nodeRenderTimeMs || nodeRenderTimeMs !== undefined && !Number.isFinite(nodeRenderTimeMs)) return undefined;
    const source: IllustrationTransformEditSource = { tool, documentId: document.id, documentRevision: document.revision, selection, canvas,
      targets: objects.map((object) => ({ id: object.id, revision: object.revision })), animation, animationTimeMs: nodeRenderTimeMs, retired: false };
    if (!currentTransformEditDocument(source, false)) return undefined;
    retireTransformEditSource(); transformEditSourceRef.current = source;
    source.unsubscribe = useEditorStore.subscribe(() => { if (!currentTransformEditDocument(source)) retireTransformEditSource(source); });
    return source;
  };

  const currentNodeEditDocument = (source: IllustrationNodeEditSource): IllustrationDocument | undefined => {
    if (!mountedRef.current) return undefined;
    const current = useEditorStore.getState(), active = current.snapshot?.activeDocument;
    if (active?.kind !== 'illustration' || active.id !== source.documentId || active.revision !== source.documentRevision
      || current.selectedTool !== 'node' || current.selectedEntityIds !== source.selection
      || current.canvasAnimation !== source.animation || current.canvasAnimation?.illustrationTimeMs !== source.animationTimeMs) return undefined;
    const path = Object.hasOwn(active.objects, source.pathId) ? active.objects[source.pathId] : undefined;
    return path?.type === 'path' && path.revision === source.pathRevision && createIllustrationSelectionEligibility(active)(path) ? active : undefined;
  };
  const captureNodeEditSource = (document: IllustrationDocument, selection: string[], path: PathObject): IllustrationNodeEditSource | undefined => {
    const animation = useEditorStore.getState().canvasAnimation;
    if (animation?.illustrationTimeMs !== nodeRenderTimeMs || (nodeRenderTimeMs !== undefined && !Number.isFinite(nodeRenderTimeMs))) return undefined;
    const source: IllustrationNodeEditSource = { documentId: document.id, documentRevision: document.revision, selection, pathId: path.id, pathRevision: path.revision, animation, animationTimeMs: nodeRenderTimeMs };
    return currentNodeEditDocument(source) ? source : undefined;
  };

  const captureVectorDrawingTarget = (active: IllustrationDocument): IllustrationVectorDrawingTarget | undefined => {
    const selection = useEditorStore.getState().selectedEntityIds;
    const layer = resolveIllustrationVectorLayer(active, selection);
    if (!layer) {
      useEditorStore.getState().notify('Select a visible, unlocked vector layer in Layers, or use Add vector layer above the canvas.', 'warning');
      return undefined;
    }
    return { layerId: layer.id, layerRevision: layer.revision, documentRevision: active.revision, selection };
  };
  const currentVectorDrawingLayer = (active: IllustrationDocument, target: IllustrationVectorDrawingTarget | undefined) => {
    if (!target || active.revision !== target.documentRevision || useEditorStore.getState().selectedEntityIds !== target.selection) return undefined;
    const layer = resolveIllustrationVectorLayer(active, target.selection);
    return layer?.id === target.layerId && layer.revision === target.layerRevision ? layer : undefined;
  };
  const selectCreatedObject = (objectId: string, selection: string[], nextTool: 'select' | 'node') => {
    const state = useEditorStore.getState();
    if (!mountedRef.current || state.snapshot?.activeDocument?.id !== document.id || state.selectedTool !== tool || state.selectedEntityIds !== selection) return;
    setSelectedId(objectId); state.setTool(nextTool);
    canvasRef.current?.focus({ preventScroll: true });
  };
  const finishPath = async (closed = false) => {
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument, points = pathPointsRef.current;
    if (!mountedRef.current || canvasRef.current?.isConnected === false || state.selectedTool !== 'bezier'
      || active?.kind !== 'illustration' || active.id !== document.id || pathCommitPendingRef.current) return;
    const pathData = cubicPath(points), target = pathTargetRef.current, layer = currentVectorDrawingLayer(active, target);
    if (!pathData) { state.notify('Place at least two curve anchors before finishing.', 'warning'); return; }
    if (!layer || !target) { state.notify('The curve target changed. Cancel this draft, then choose a visible, unlocked vector layer.', 'warning'); return; }
    const object: PathObject = {
      ...objectBase(layer.id, 'Bézier path'), type: 'path', pathData: closed ? setPathClosed(pathData, true) : pathData, closed, fillRule: 'nonzero',
      fill: closed ? solid(color + '44') : noPaint, stroke: strokeStyle(color, Math.max(1, Math.min(brushSize, 24)), opacity),
    };
    pathCommitPendingRef.current = true; setPathCommitting(true);
    try {
      if (await apply('Add Bézier path', [{ kind: 'illustration.object.add', object }], target.documentRevision)
        && mountedRef.current && pathPointsRef.current === points && useEditorStore.getState().snapshot?.activeDocument?.id === document.id) {
        setPathPoints([]); pathTargetRef.current = undefined;
        selectCreatedObject(object.id, target.selection, 'node');
      }
    } catch {
      if (mountedRef.current) useEditorStore.getState().notify('The curve could not be confirmed. Check the canvas before trying again.', 'warning');
    } finally { pathCommitPendingRef.current = false; if (mountedRef.current) setPathCommitting(false); }
  };
  const addVectorDrawingLayer = async () => {
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument, selection = state.selectedEntityIds;
    if (!mountedRef.current || active?.kind !== 'illustration' || active.id !== document.id || active.revision !== document.revision
      || vectorLayerPendingRef.current || gestureRef.current || pathPointsRef.current.length || pathCommitPendingRef.current || shapePlacementOpeningRef.current || textDialogPointRef.current) return;
    const timestamp = nowIso();
    const layer: VectorLayer = {
      id: createId('layer'), revision: 0, name: 'Vector ' + (Object.keys(active.layers).length + 1),
      createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id,
      visible: true, locked: false, opacity: 1, blendMode: 'normal', type: 'vector', objectIds: [],
    };
    vectorLayerPendingRef.current = true; setVectorLayerCreating(true);
    try {
      if (await apply('Add vector drawing layer', [{ kind: 'illustration.layer.add', layer }], active.revision)) {
        const current = useEditorStore.getState();
        if (mountedRef.current && current.snapshot?.activeDocument?.id === document.id && current.selectedEntityIds === selection) {
          setSelectedId(layer.id); canvasRef.current?.focus({ preventScroll: true });
        }
      }
    } catch { if (mountedRef.current) useEditorStore.getState().notify('The vector layer could not be confirmed. Check Layers before trying again.', 'warning'); }
    finally { vectorLayerPendingRef.current = false; if (mountedRef.current) setVectorLayerCreating(false); }
  };
  const editSelectionOnCanvas = (mode: 'select' | 'node') => {
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    if (!mountedRef.current || active?.kind !== 'illustration' || active.id !== document.id || active.revision !== document.revision
      || state.selectedEntityIds !== selectedIds || gestureRef.current || pathPointsRef.current.length || pathCommitPendingRef.current) return;
    const objects = selectedIds.map((id) => active.objects[id]), eligible = createIllustrationSelectionEligibility(active);
    if (!objects.length || objects.some((object) => !object || !eligible(object))
      || mode === 'node' && (objects.length !== 1 || objects[0].type !== 'path' || !safePathNodes(objects[0].pathData).length)) return;
    state.setTool(mode); canvasRef.current?.focus({ preventScroll: true });
  };

  const shapePlacementDocument = (opening: IllustrationShapePlacementOpening, ownPublication = false): IllustrationDocument | undefined => {
    if (!mountedRef.current || !opening.lifetime.mounted || opening.retired || shapePlacementOpeningRef.current !== opening) return undefined;
    const current = useEditorStore.getState(), active = current.snapshot?.activeDocument;
    if (active?.kind !== 'illustration' || active.id !== opening.document.id || current.selectedTool !== opening.tool || current.selectedEntityIds !== opening.selection
      || current.primaryColor !== opening.color || current.brushSize !== opening.brushSize || current.opacity !== opening.opacity
      || active.revision !== opening.document.revision && !(ownPublication && active.revision === opening.document.revision + 1)) return undefined;
    const layer = resolveIllustrationVectorLayer(active, opening.selection);
    if (!layer || layer.id !== opening.layerId || layer.revision !== opening.layerRevision && !(ownPublication && layer.revision === opening.layerRevision + 1)) return undefined;
    return active;
  };
  const closeShapePlacement = (opening: IllustrationShapePlacementOpening) => {
    if (shapePlacementOpeningRef.current !== opening) return;
    opening.retired = true; opening.lifetime.mounted = false; opening.lifetime.retire?.(); opening.unsubscribe?.(); setShapePlacementOpen(undefined);
  };
  const openShapePlacement = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const source = event.currentTarget;
    if (event.defaultPrevented || !source.isConnected || shapePlacementSourceRef.current?.source !== source || shapePlacementSourceRef.current?.lease !== shapePlacementSourceLease
      || !mountedRef.current || shapePlacementOpeningRef.current || shapePlacementPendingRef.current || selectionNudgePendingRef.current || gestureRef.current || textEditRef.current || textDialogPoint || pathCommitPendingRef.current || pathPointsRef.current.length
      || tool !== 'line' && tool !== 'rectangle' && tool !== 'ellipse' && tool !== 'polygon' && tool !== 'star' && tool !== 'bezier') return;
    const current = useEditorStore.getState(), active = current.snapshot?.activeDocument;
    if (active?.kind !== 'illustration' || active.id !== document.id || active.revision !== document.revision || current.selectedTool !== tool || current.selectedEntityIds !== selectedIds
      || current.primaryColor !== color || current.brushSize !== brushSize || current.opacity !== opacity) return;
    const layer = resolveIllustrationVectorLayer(active, current.selectedEntityIds);
    if (!layer) { current.notify(tool === 'bezier' ? 'Create or unlock a visible vector layer before drawing a path.' : 'Create or unlock a visible vector layer before drawing a shape.', 'warning'); return; }
    const opening: IllustrationShapePlacementOpening = {
      id: createId('shape-placement'), document: active, selection: selectedIds, tool, color, brushSize, opacity,
      layerId: layer.id, layerRevision: layer.revision, layerName: layer.name,
      retired: false, pending: false, lifetime: { mounted: true, pending: false },
    };
    setShapePlacementOpen(opening);
    opening.unsubscribe = useEditorStore.subscribe(() => { if (!shapePlacementDocument(opening, opening.pending)) opening.retired = true; });
  };
  const shapePlacementError = (opening: IllustrationShapePlacementOpening, value: string): string | undefined => {
    if (!shapePlacementDocument(opening, opening.pending)) return 'The document, vector layer or drawing settings changed. Reopen this coordinate dialog.';
    try {
      if (opening.tool === 'bezier') {
        const inspection = inspectEditableSvgPathData(cubicPath(parseIllustrationPathCoordinates(value)));
        if (inspection.closed) return 'Use an open path for this coordinate action.';
      } else parseIllustrationShapeCoordinates(value, opening.tool);
      return undefined;
    }
    catch (error) { return error instanceof Error ? error.message : 'Enter valid artboard coordinates.'; }
  };
  const previewShapePlacement = (opening: IllustrationShapePlacementOpening, value: string) => {
    if (opening.tool === 'bezier') {
      try {
        const points = parseIllustrationPathCoordinates(value), inspection = inspectEditableSvgPathData(cubicPath(points));
        if (inspection.closed) throw new Error('Expected an open path.');
        const start = points[0], end = points[points.length - 1];
        return <><strong>Open Bézier path geometry</strong><span>{points.length} points along an open curve · from {start.x}, {start.y} to {end.x}, {end.y}</span><small>Vector layer: {opening.layerName} · No fill · stroke {opening.color} · width {Math.max(1, Math.min(opening.brushSize, 24))} · opacity {Math.round(opening.opacity * 100)}%</small></>;
      } catch { return <span>Enter 2–32 decimal X, Y points separated by semicolons to check the open curve.</span>; }
    }
    let coordinates: ReturnType<typeof parseIllustrationShapeCoordinates>;
    try { coordinates = parseIllustrationShapeCoordinates(value, opening.tool); }
    catch { return <span>Enter start X, Y; end X, Y to check the geometry.</span>; }
    return <><strong>{opening.tool[0].toUpperCase() + opening.tool.slice(1)} geometry</strong><span>From {coordinates.start.x}, {coordinates.start.y} to {coordinates.end.x}, {coordinates.end.y} · {coordinates.width} × {coordinates.height} artboard units</span><small>Vector layer: {opening.layerName} · {opening.tool === 'line' ? 'No fill' : 'Fill ' + opening.color} · stroke {Math.max(1, Math.min(opening.brushSize, 24))} · opacity {Math.round(opening.opacity * 100)}%</small></>;
  };
  const createShapePlacement = async (opening: IllustrationShapePlacementOpening, value: string) => {
    if (opening.pending || shapePlacementPendingRef.current) return;
    const active = shapePlacementDocument(opening);
    if (!active) throw new Error('The document, vector layer or drawing settings changed. Reopen this coordinate dialog.');
    let preparedObject: PathObject | ShapeObject | undefined;
    if (opening.tool === 'bezier') {
      const pathData = cubicPath(parseIllustrationPathCoordinates(value)), inspection = inspectEditableSvgPathData(pathData);
      if (inspection.closed) throw new Error('Use an open path for this coordinate action.');
      preparedObject = { ...objectBase(opening.layerId, 'Bézier path'), type: 'path', pathData, closed: false, fillRule: 'nonzero', fill: noPaint, stroke: strokeStyle(opening.color, Math.max(1, Math.min(opening.brushSize, 24)), opening.opacity) };
    } else {
      const coordinates = parseIllustrationShapeCoordinates(value, opening.tool);
      preparedObject = gestureToShape({ kind: 'shape', start: coordinates.start, end: coordinates.end, points: [coordinates.start, coordinates.end] }, opening.tool, active, opening.color, opening.brushSize, opening.opacity, opening.selection);
    }
    const object = preparedObject;
    if (!object || object.layerId !== opening.layerId) throw new Error(opening.tool === 'bezier' ? 'The path target is unavailable. Reopen this coordinate dialog.' : 'The shape target is unavailable. Reopen this coordinate dialog.');
    const token = {}; opening.pending = true; shapePlacementPendingRef.current = token; setShapePlacementSubmitting(true);
    try {
      const accepted = await applyIllustrationSelectionEdit(useEditorStore, opening.lifetime, opening.document, opening.selection, opening.tool === 'bezier' ? 'Draw open Bézier path at coordinates' : 'Draw ' + opening.tool + ' at coordinates', [{ kind: 'illustration.object.add', object }], () => {
        if (shapePlacementDocument(opening, true)) { closeShapePlacement(opening); selectCreatedObject(object.id, opening.selection, object.type === 'path' ? 'node' : 'select'); }
      });
      if (accepted && mountedRef.current && shapePlacementOpeningRef.current === opening && useEditorStore.getState().snapshot?.activeDocument?.id === opening.document.id) closeShapePlacement(opening);
      else if (!accepted && mountedRef.current && shapePlacementOpeningRef.current === opening) throw new Error(opening.tool === 'bezier' ? 'The path could not be confirmed. Check the document before trying again.' : 'The shape could not be confirmed. Check the document before trying again.');
    } finally {
      opening.pending = false;
      if (shapePlacementPendingRef.current === token) { shapePlacementPendingRef.current = undefined; if (mountedRef.current) setShapePlacementSubmitting(false); }
    }
  };

  const onCanvasNudgeKeyDownCapture = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    if (!mountedRef.current || event.defaultPrevented || event.nativeEvent.isComposing || event.target !== canvas || canvas !== canvasRef.current || canvas?.isConnected === false) return;
    const state = useEditorStore.getState(), active = state.snapshot?.activeDocument;
    if (active?.kind !== 'illustration' || active.id !== document.id || active.revision !== document.revision || state.selectedTool !== 'select' || state.selectedEntityIds !== selectedIds) return;
    const offset = illustrationSelectionNudgeOffset(event.nativeEvent);
    if (!offset) {
      if (selectionNudgePendingRef.current && (event.key === 'Enter' || event.key === 'Escape') && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault(); event.stopPropagation();
      }
      return;
    }
    if (!selectedIds.length || !selectedIds.some(id => Object.hasOwn(active.objects, id))) return;
    event.preventDefault(); event.stopPropagation();
    if (selectionNudgePendingRef.current || gestureRef.current || textEditRef.current || pathCommitPendingRef.current || state.canvasAnimation?.playing) return;
    const current = useEditorStore.getState();
    if (!mountedRef.current || canvas !== canvasRef.current || !canvas.isConnected || current.snapshot?.activeDocument !== active || current.selectedTool !== 'select' || current.selectedEntityIds !== selectedIds || current.canvasAnimation !== state.canvasAnimation) return;
    let plan: ReturnType<typeof planIllustrationSelectionNudge>;
    try { plan = planIllustrationSelectionNudge(active, selectedIds, offset, state.canvasAnimation?.illustrationTimeMs); }
    catch (error) {
      current.notify(error instanceof Error ? error.message : 'The selected illustration objects cannot be moved.', 'warning');
      return;
    }
    retireTransformEditSource();
    const token = {};
    selectionNudgePendingRef.current = token;
    void nudgeSelection(plan.label, plan.operations, () => undefined)
      .catch(() => {
        const latest = useEditorStore.getState().snapshot?.activeDocument;
        if (mountedRef.current && selectionNudgePendingRef.current === token && latest?.kind === 'illustration' && latest.id === document.id) current.notify('The move could not be confirmed. Check the document before trying again.', 'warning');
      })
      .finally(() => { if (selectionNudgePendingRef.current === token) selectionNudgePendingRef.current = undefined; });
  };

  const onCanvasNudgePointerCapture = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    if (!selectionNudgePendingRef.current || !mountedRef.current || event.defaultPrevented || event.target !== canvas || canvas !== canvasRef.current || canvas?.isConnected === false) return;
    const active = useEditorStore.getState().snapshot?.activeDocument;
    if (active?.kind !== 'illustration' || active.id !== document.id) return;
    event.preventDefault(); event.stopPropagation();
  };

  const onCanvasKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.target !== event.currentTarget || event.currentTarget?.isConnected === false) return;
    const current = useEditorStore.getState();
    const currentDocument = current.snapshot?.activeDocument;
    if (!mountedRef.current || currentDocument?.kind !== 'illustration' || currentDocument.id !== document.id) return;
    if (event.key === 'Escape' && (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) return;
    if (event.key === 'Enter' && (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)) return;
    if (event.key === 'Escape' && pathPointsRef.current.length) {
      event.preventDefault();
      event.stopPropagation();
      setPathPoints([]); pathTargetRef.current = undefined;
      return;
    }
    if (event.key === 'Enter' && current.selectedTool === 'bezier' && pathPointsRef.current.length) {
      event.preventDefault(); event.stopPropagation(); void finishPath();
      return;
    }
    if (event.key === 'Enter' && current.selectedTool === 'select' && current.selectedEntityIds.length === 1) {
      const object = currentDocument.objects[current.selectedEntityIds[0]];
      if (illustrationTextObjectIsEditable(currentDocument, object)) {
        event.preventDefault();
        beginTextEdit(object);
      }
    }
  };

  // Pointer down/up detail is zero; multi-click actions belong to dblclick.
  const onDoubleClick = async (event: ReactMouseEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const ownsSource = () => {
      const current = useEditorStore.getState();
      const currentDocument = current.snapshot?.activeDocument;
      return mountedRef.current && canvas === canvasRef.current && canvas?.isConnected !== false
        && current.selectedTool === tool && currentDocument?.kind === 'illustration'
        && currentDocument.id === document.id;
    };
    if (event.button !== 0 || event.defaultPrevented || !ownsSource()) return;
    const point = toWorld(event);
    if (tool === 'bezier') {
      if (!ownsSource()) return;
      await finishPath(event.altKey);
      return;
    }
    if (tool === 'node') {
      if (!ownsSource()) return;
      const current = useEditorStore.getState();
      const document = current.snapshot?.activeDocument;
      if (document?.kind !== 'illustration') return;
      const selectedIds = current.selectedEntityIds;
      const selectedPath = selectedIds.map((id) => document.objects[id]).find((entry): entry is PathObject => entry?.type === 'path');
      if (!selectedPath) return;
      const nodeSource = captureNodeEditSource(document, selectedIds, selectedPath);
      if (!nodeSource) return;
      const local = worldToLocal(selectedPath, point, document, nodeSource.animationTimeMs);
      if (!local) return;
      const nearest = safePathNodes(selectedPath.pathData)
        .map((node) => ({ node, distance: Math.hypot(node.anchor.x - local.x, node.anchor.y - local.y) }))
        .filter(({ distance }) => distance < 12 / view.scale)
        .sort((a, b) => a.distance - b.distance)[0];
      if (!nearest || event.ctrlKey || event.metaKey) return;
      // The preceding pointer-up must release its gesture lock before conversion.
      await pointerFinishRef.current;
      if (!ownsSource() || !currentNodeEditDocument(nodeSource)) return;
      const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [selectedPath.id] });
      if (!lock.acquired) return;
      try {
        if (!ownsSource() || !currentNodeEditDocument(nodeSource)) return;
        const nodeKind = nearest.node.kind === 'smooth' ? 'corner' : 'smooth';
        const object = { ...selectedPath, pathData: convertPathNode(selectedPath.pathData, nearest.node.index, nodeKind) };
        await apply(`Convert to ${nodeKind} node`, [{ kind: 'illustration.object.replace', object, expectedRevision: selectedPath.revision }], nodeSource.documentRevision);
      } catch { /* Invalid endpoint conversions remain unchanged. */ }
      finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      return;
    }
    if (tool === 'select') {
      if (!ownsSource()) return;
      await pointerFinishRef.current;
      if (!ownsSource()) return;
      const document = useEditorStore.getState().snapshot?.activeDocument;
      if (document?.kind !== 'illustration') return;
      const object = hitTest(document, point, canvasRef.current?.getContext('2d') ?? undefined, view.scale);
      if (illustrationTextObjectIsEditable(document, object)) beginTextEdit(object);
      else if (object?.type === 'path') {
        setSelectedId(object.id);
        if (safePathNodes(object.pathData).length) { useEditorStore.getState().setTool('node'); canvas.focus({ preventScroll: true }); }
        else useEditorStore.getState().notify('Convert this path to editable curves in the inspector before editing its anchors.', 'warning');
      }
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const ownsSource = () => {
      const current = useEditorStore.getState(); const currentDocument = current.snapshot?.activeDocument;
      return mountedRef.current && canvas === canvasRef.current && canvas?.isConnected !== false
        && current.selectedTool === tool && currentDocument?.kind === 'illustration'
        && currentDocument.id === document.id;
    };
    if (event.defaultPrevented || !ownsSource()) return;
    if ((tool === 'zoom' || tool === 'hand' || event.button === 1 || event.buttons === 4) && !canvas.isConnected) return;
    const animationPreview = useEditorStore.getState().canvasAnimation;
    if (animationPreview?.illustrationTimeMs !== undefined && animationPreview.playing) useEditorStore.getState().setCanvasAnimation({ ...animationPreview, playing: false });
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toWorld(event);
    if (tool === 'zoom') { if (!ownsSource()) return; setZoom(useEditorStore.getState().zoom * (event.shiftKey ? 0.8 : 1.25)); return; }
    if (tool === 'hand' || event.button === 1 || event.buttons === 4) {
      if (!ownsSource()) return;
      setGesture({ kind: 'pan', start: point, end: point, points: [point], panOrigin: pan, panClientStart: { x: event.clientX, y: event.clientY }, panPointerId: event.pointerId, panSource: event.currentTarget });
      return;
    }
    if (tool === 'bezier') {
      if (!ownsSource()) return;
      if (pathCommitPendingRef.current) return;
      const active = useEditorStore.getState().snapshot?.activeDocument;
      if (active?.kind !== 'illustration') return;
      if (!pathPointsRef.current.length) pathTargetRef.current = captureVectorDrawingTarget(active);
      if (!currentVectorDrawingLayer(active, pathTargetRef.current)) {
        if (pathPointsRef.current.length) useEditorStore.getState().notify('The curve target changed. Cancel this draft before starting another.', 'warning');
        return;
      }
      setPathPoints([...pathPointsRef.current, point]);
      return;
    }
    if (tool === 'node') {
      if (!ownsSource()) return;
      const current = useEditorStore.getState();
      const document = current.snapshot?.activeDocument;
      if (document?.kind !== 'illustration') return;
      const selectedIds = current.selectedEntityIds;
      const reportNodeActionFailure = () => { if (ownsSource()) useEditorStore.getState().notify('Could not confirm the drawing action. Check the canvas before trying again.', 'warning'); };
      const selectedPath = selectedIds.map((id) => document.objects[id]).find((entry): entry is PathObject => entry?.type === 'path');
      if (selectedPath) {
        const nodeSource = captureNodeEditSource(document, selectedIds, selectedPath);
        if (!nodeSource) return;
        const local = worldToLocal(selectedPath, point, document, nodeSource.animationTimeMs);
      if (!local) return; const nodes = safePathNodes(selectedPath.pathData); let best: { nodeIndex: number; pointKind: PathPointKind; distance: number; nodeKind: 'corner' | 'smooth' } | undefined; const threshold = 12 / view.scale;
        for (const node of nodes) for (const candidate of [{ pointKind: 'anchor' as const, point: node.anchor, present: true }, { pointKind: 'in' as const, point: node.handleIn, present: node.hasHandleIn }, { pointKind: 'out' as const, point: node.handleOut, present: node.hasHandleOut }]) {
          if (!candidate.present) continue; const candidateDistance = Math.hypot(candidate.point.x - local.x, candidate.point.y - local.y);
          if (candidateDistance < threshold && (!best || candidateDistance < best.distance)) best = { nodeIndex: node.index, pointKind: candidate.pointKind, distance: candidateDistance, nodeKind: node.kind };
        }
        if (best) {
          if (best.pointKind === 'anchor' && (event.ctrlKey || event.metaKey)) {
            void (async () => { const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [selectedPath.id] }); if (!lock.acquired) return; try { if (!ownsSource() || !currentNodeEditDocument(nodeSource)) return; const object = { ...selectedPath, pathData: deletePathNode(selectedPath.pathData, best.nodeIndex) }; await apply('Delete path node', [{ kind: 'illustration.object.replace', object, expectedRevision: selectedPath.revision }], nodeSource.documentRevision); } catch { /* Minimum-node paths remain unchanged. */ } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); } })().catch(reportNodeActionFailure);
            return;
          }
          const lockPromise = window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [selectedPath.id] }); setGesture({ kind: 'node', start: point, end: point, points: [point], pathObject: selectedPath, pathNodeIndex: best.nodeIndex, pathPointKind: best.pointKind, lockPromise, nodeEditSource: nodeSource }); return;
        }
        if (event.altKey) {
          try {
            const location = nearestPathLocation(selectedPath.pathData, local.x, local.y);
            if (location.distance < threshold) { void (async () => { const lock = await window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [selectedPath.id] }); if (!lock.acquired) return; try { if (!ownsSource() || !currentNodeEditDocument(nodeSource)) return; const object = { ...selectedPath, pathData: insertPathNode(selectedPath.pathData, location.segmentIndex, location.time) }; await apply('Insert path node', [{ kind: 'illustration.object.replace', object, expectedRevision: selectedPath.revision }], nodeSource.documentRevision); } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); } })().catch(reportNodeActionFailure); return; }
          } catch { /* Unsupported path data falls through to object selection. */ }
        }
      }
      setSelectedId(hitTest(document, point, canvasRef.current?.getContext('2d') ?? undefined, view.scale)?.id); return;
    }
    if (tool === 'gradient') {
      if (!ownsSource()) return;
      retireTransformEditSource();
      const current = useEditorStore.getState(), document = current.snapshot?.activeDocument;
      if (document?.kind !== 'illustration' || current.canvasAnimation?.illustrationTimeMs !== nodeRenderTimeMs
        || nodeRenderTimeMs !== undefined && !Number.isFinite(nodeRenderTimeMs)) return;
      const object = hitTest(document, point, canvasRef.current?.getContext('2d') ?? undefined, view.scale, nodeRenderTimeMs);
      if (!object || object.type !== 'shape' && object.type !== 'path' || !createIllustrationObjectWorldFrames(document, nodeRenderTimeMs)(object)) return;
      setSelectedId(object.id);
      const source = captureTransformEditSource(document, useEditorStore.getState().selectedEntityIds, [object], canvas, 'gradient');
      if (!source) return;
      setGesture({ kind: 'gradient', start: point, end: point, points: [point], object, radial: event.altKey,
        lockPromise: window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [object.id] }), transformEditSource: source });
      return;
    }
    if (tool === 'crop') {
      if (!ownsSource()) return;
      retireTransformEditSource();
      const current = useEditorStore.getState(), document = current.snapshot?.activeDocument;
      if (document?.kind !== 'illustration' || current.canvasAnimation?.illustrationTimeMs !== nodeRenderTimeMs
        || nodeRenderTimeMs !== undefined && !Number.isFinite(nodeRenderTimeMs)) return;
      const object = hitTest(document, point, canvasRef.current?.getContext('2d') ?? undefined, view.scale);
      if (object?.type !== 'image') return;
      setSelectedId(object.id);
      const source = captureTransformEditSource(document, useEditorStore.getState().selectedEntityIds, [object], canvas, 'crop');
      if (!source) return;
      setGesture({ kind: 'crop', start: point, end: point, points: [point], object,
        lockPromise: window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: [object.id] }), transformEditSource: source });
      return;
    }
    if (tool === 'lasso') {
      if (!ownsSource()) return;
      const selectionCombination: SelectionCombination = event.shiftKey && event.altKey ? 'intersect' : event.shiftKey ? 'add' : event.altKey ? 'subtract' : 'replace'; setGesture({ kind: 'lasso', start: point, end: point, points: [point], selectionCombination, containment: event.ctrlKey || event.metaKey }); return; }
    if (tool === 'select') {
      if (!ownsSource()) return;
      let sampledHits: IllustrationObject[] | undefined;
      if (nodeRenderTimeMs !== undefined && Number.isFinite(nodeRenderTimeMs) && !Number.isInteger(nodeRenderTimeMs)) {
        const sampledState = useEditorStore.getState(), sampledDocument = sampledState.snapshot?.activeDocument;
        if (sampledDocument?.kind === 'illustration' && sampledState.canvasAnimation?.illustrationTimeMs === nodeRenderTimeMs) {
          const guide = (sampledDocument.guides ?? []).find((entry) => !entry.locked && Math.abs((entry.orientation === 'vertical' ? point.x : point.y) - entry.position) <= 5 / view.scale);
          if (!guide) {
            const selected = sampledState.selectedEntityIds.map((id) => sampledDocument.objects[id]).filter((object): object is IllustrationObject => Boolean(object?.visible && !object.locked));
            const grouped = illustrationSelectionUsesGroups(sampledDocument, selected);
            const bounds = grouped ? groupedIllustrationSelectionBounds(sampledDocument, selected, nodeRenderTimeMs) : selectionWorldBounds(selected);
            const handle = bounds ? hitSelectionHandle(point, bounds, view.scale) : undefined;
            sampledHits = hitTestAll(sampledDocument, point, canvasRef.current?.getContext('2d') ?? undefined, view.scale, nodeRenderTimeMs);
            const hit = sampledHits[0], ownsHit = hit && illustrationSelectionOwnsObject(sampledDocument, selected, hit.id);
            const moving = hit ? ownsHit && selected.length ? selected : [hit] : [];
            if (handle ? grouped : !event.altKey && !event.shiftKey && illustrationSelectionUsesGroups(sampledDocument, moving)) {
              sampledState.notify('Grouped transforms require a whole-millisecond timeline position.', 'warning');
              return;
            }
          }
        }
      }
      retireTransformEditSource();
      const current = useEditorStore.getState();
      const document = current.snapshot?.activeDocument;
      if (document?.kind !== 'illustration') return;
      if (current.canvasAnimation?.illustrationTimeMs !== nodeRenderTimeMs || nodeRenderTimeMs !== undefined && !Number.isFinite(nodeRenderTimeMs)) return;
      const selectedIds = current.selectedEntityIds;
      const guide = (document.guides ?? []).find((entry) => !entry.locked && Math.abs((entry.orientation === 'vertical' ? point.x : point.y) - entry.position) <= 5 / view.scale);
      if (guide) { setGesture({ kind: 'guide', start: point, end: point, points: [point], guideId: guide.id }); return; }
      const hits = sampledHits ?? hitTestAll(document, point, canvasRef.current?.getContext('2d') ?? undefined, view.scale, nodeRenderTimeMs);
      const object = hits[0];
      const selectedObjects = selectedIds
        .map((id) => document.objects[id])
        .filter((object): object is IllustrationObject => Boolean(object?.visible && !object.locked));
      const groupedSelected = illustrationSelectionUsesGroups(document, selectedObjects);
      const selectedPlan = groupedSelected ? createGroupedIllustrationTransformPlan(document, selectedObjects, nodeRenderTimeMs) : undefined;
      const selectedTargets = selectedPlan ? selectedPlan.targets.map((target) => document.objects[target.source.id]) : selectedObjects;
      const selectedSource = groupedSelected && !selectedPlan ? undefined : captureTransformEditSource(document, selectedIds, selectedTargets, canvas);
      const selectedBounds = selectedSource ? selectedPlan?.bounds ?? selectionWorldBounds(selectedObjects) : undefined;
      const handle = selectedBounds ? hitSelectionHandle(point, selectedBounds, view.scale) : undefined;
      if (handle) {
        if (!selectedSource || !currentTransformEditDocument(selectedSource)) return;
        const lockPromise = window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: selectedTargets.map((object) => object.id) });
        setGesture({
          kind: handle === 'rotate' ? 'rotate' : 'scale',
          start: point,
          end: point,
          points: [point],
          originalObjects: selectedTargets.map((object) => structuredClone(object)),
          selectionBounds: selectedBounds,
          scaleHandle: handle === 'rotate' ? undefined : handle,
          constrain: event.shiftKey,
          lockPromise,
          transformEditSource: selectedSource,
          ...(selectedPlan ? { groupedTransformPlan: selectedPlan } : {}),
        });
        return;
      }
      if (event.altKey && hits.length) { const selectedIndex = hits.findIndex((entry) => selectedIds.includes(entry.id)); const next = hits[(selectedIndex + 1) % hits.length]; setSelectedId(next.id); return; }
      if (event.shiftKey && object) { toggleSelectedId(object.id); return; }
      const ownsGroupedHit = Boolean(object && groupedSelected && (selectedPlan ? selectedPlan.ownedIds.has(object.id) : illustrationSelectionOwnsObject(document, selectedObjects, object.id)));
      if (ownsGroupedHit && !selectedPlan) return;
      if (!ownsGroupedHit && (!object || selectedIds.length <= 1 || !selectedIds.includes(object.id))) setSelectedId(object?.id);
      if (object) {
        const movingObjects = (selectedIds.includes(object.id) || ownsGroupedHit) && selectedObjects.length ? selectedObjects : [object];
        const groupedMove = illustrationSelectionUsesGroups(document, movingObjects);
        const movingPlan = groupedMove ? movingObjects === selectedObjects ? selectedPlan : createGroupedIllustrationTransformPlan(document, movingObjects, nodeRenderTimeMs) : undefined;
        if (groupedMove && !movingPlan) return;
        const movingTargets = movingPlan ? movingPlan.targets.map((target) => document.objects[target.source.id]) : movingObjects;
        const source = captureTransformEditSource(document, useEditorStore.getState().selectedEntityIds, movingTargets, canvas);
        if (!source) return;
        const lockPromise = window.aidraw.acquireHumanLock({ documentId: document.id, objectIds: movingTargets.map((entry) => entry.id) });
        setGesture({ kind: 'move', start: point, end: point, points: [point], originalObjects: movingTargets.map((entry) => structuredClone(entry)), lockPromise, transformEditSource: source, ...(movingPlan ? { groupedTransformPlan: movingPlan } : {}) });
      }
      return;
    }
    if (tool === 'text') {
      if (!ownsSource()) return;
      const active = useEditorStore.getState().snapshot?.activeDocument;
      if (active?.kind !== 'illustration' || !captureVectorDrawingTarget(active)) return;
      setTextDialogPoint(point);
      return;
    }
    if (tool === 'eyedropper') {
      if (!ownsSource()) return;
      const context = canvasRef.current?.getContext('2d');
      if (context) {
        const pixel = context.getImageData(event.nativeEvent.offsetX * (window.devicePixelRatio || 1), event.nativeEvent.offsetY * (window.devicePixelRatio || 1), 1, 1).data;
        useEditorStore.getState().setColor(`#${[pixel[0], pixel[1], pixel[2]].map((value) => value.toString(16).padStart(2, '0')).join('')}`);
      }
      return;
    }
    if (!ownsSource()) return;
    const current = useEditorStore.getState();
    const currentDocument = current.snapshot?.activeDocument;
    if (currentDocument?.kind !== 'illustration') return;
    const kind = ['line', 'rectangle', 'ellipse', 'polygon', 'star'].includes(tool) ? 'shape' : 'stroke';
    const vectorTarget = kind === 'shape' || tool === 'pen' || tool === 'pencil' ? captureVectorDrawingTarget(currentDocument) : undefined;
    if ((kind === 'shape' || tool === 'pen' || tool === 'pencil') && !vectorTarget) return;
    const paintLayer = kind === 'stroke' && tool !== 'pen' && tool !== 'pencil'
      ? resolveIllustrationPaintLayer(currentDocument, current.selectedEntityIds) : undefined;
    if (kind === 'stroke' && tool !== 'pen' && tool !== 'pencil' && !paintLayer) {
      useEditorStore.getState().notify('Select a visible, unlocked paint layer with visible, unlocked parent groups before painting.', 'warning');
      return;
    }
    setGesture({ kind, start: point, end: point, points: [point], arrow: tool === 'line' && event.altKey,
      ...(vectorTarget ? { vectorTarget } : {}),
      ...(paintLayer ? { paintTarget: { layerId: paintLayer.id, layerRevision: paintLayer.revision, documentRevision: currentDocument.revision } } : {}),
    });
  };

  const ownsPanEvent = (event: ReactPointerEvent<HTMLCanvasElement>): boolean => {
    const gesture = gestureRef.current; const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
    return Boolean(gesture?.kind === 'pan' && gesture.panSource && !event.defaultPrevented
      && event.pointerId === gesture.panPointerId && event.currentTarget === gesture.panSource
      && canvasRef.current === gesture.panSource && gesture.panSource.isConnected && mountedRef.current
      && currentDocument?.kind === 'illustration' && currentDocument.id === document.id);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (gestureRef.current?.kind === 'pan' && !ownsPanEvent(event)) return;
    const gesture = gestureRef.current;
    if (!gesture) return;
    if (gesture.kind !== 'pan') {
      const current = useEditorStore.getState(); const currentDocument = current.snapshot?.activeDocument;
      if (event.defaultPrevented || event.currentTarget !== canvasRef.current || event.currentTarget?.isConnected === false
        || !mountedRef.current || current.selectedTool !== tool || currentDocument?.kind !== 'illustration'
        || currentDocument.id !== document.id) return;
    }
    const point = toWorld(event);
    if (gesture.kind === 'pan' && gesture.panOrigin && gesture.panClientStart) {
      if (gestureRef.current !== gesture || !ownsPanEvent(event)) return;
      const deltaX = event.clientX - gesture.panClientStart.x; const deltaY = event.clientY - gesture.panClientStart.y;
      setPan((current) => ({ x: current.x + deltaX, y: current.y + deltaY }));
      if (gestureRef.current === gesture) setGesture({ ...gesture, end: point, panClientStart: { x: event.clientX, y: event.clientY } });
    } else {
      const previous = gesture.points.at(-1);
      const releasing = event.type === 'pointerup';
      if (releasing && !event.pressure && previous) point.pressure = previous.pressure;
      const append = (gesture.kind === 'stroke' || gesture.kind === 'lasso')
        && (!releasing || !previous || point.x !== previous.x || point.y !== previous.y);
      setGesture({ ...gesture, end: point, constrain: event.shiftKey, points: append ? [...gesture.points, point] : gesture.points });
    }
  };

  const finishGesture = async (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (gestureRef.current?.kind === 'pan' && !ownsPanEvent(event)) return;
    const canvas = event.currentTarget;
    const ownsSource = () => {
      const current = useEditorStore.getState(); const currentDocument = current.snapshot?.activeDocument;
      return mountedRef.current && canvas === canvasRef.current && canvas?.isConnected !== false
        && current.selectedTool === tool && currentDocument?.kind === 'illustration'
        && currentDocument.id === document.id;
    };
    if (gestureRef.current?.kind !== 'pan' && (event.defaultPrevented || !ownsSource())) return;
    onPointerMove(event);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const gesture = gestureRef.current;
    if (!gesture) return;
    setGesture(undefined);
    if (gesture.kind === 'guide' && gesture.guideId) {
      if (!ownsSource()) return;
      const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
      if (currentDocument?.kind !== 'illustration') return;
      const guide = (currentDocument.guides ?? []).find((entry) => entry.id === gesture.guideId); if (!guide || guide.locked) return;
      const position = guide.orientation === 'vertical' ? gesture.end.x : gesture.end.y;
      await apply('Move guide', [{ kind: 'illustration.guides.replace', guides: currentDocument.guides.map((entry) => entry.id === guide.id ? { ...entry, position } : entry), expectedRevision: currentDocument.revision }]); return;
    }
    if ((gesture.kind === 'move' || gesture.kind === 'scale' || gesture.kind === 'rotate') && gesture.originalObjects?.length) {
      const source = gesture.transformEditSource;
      try {
      const lock = await gesture.lockPromise;
      if (lock?.acquired) {
        try {
          if (!ownsSource()) return;
          if (gesture.kind === 'move' && gesture.start.x === gesture.end.x && gesture.start.y === gesture.end.y) return;
          if (!source) return;
          const currentDocument = currentTransformEditDocument(source);
          if (!currentDocument) return;
          const objects = transformedGestureObjects(gesture, document);
          if (gesture.groupedTransformPlan && !objects.length) { useEditorStore.getState().notify('This selection cannot be transformed safely.', 'warning'); return; }
          const expectedRevisions = gesture.groupedTransformPlan ? new Map<string, number>(source.targets.map((target) => [target.id, target.revision])) : undefined;
          if (expectedRevisions && objects.some((object) => !expectedRevisions.has(object.id))) return;
          const label = gesture.kind === 'move' ? `Move ${objects.length === 1 ? 'object' : `${objects.length} objects`}` : gesture.kind === 'scale' ? `Scale ${objects.length === 1 ? 'object' : `${objects.length} objects`}` : `Rotate ${objects.length === 1 ? 'object' : `${objects.length} objects`}`;
          const animationTime = source.animationTimeMs;
          if (animationTime === undefined) await apply(label, objects.map((object, index) => ({ kind: 'illustration.object.replace' as const, object, expectedRevision: expectedRevisions ? expectedRevisions.get(object.id) : gesture.originalObjects![index].revision })), source.documentRevision);
          else {
            const timestamp = nowIso(); const timeMs = Math.round(animationTime);
            await apply(`${label} at ${timeMs} ms`, objects.map((object) => {
              const existing = illustrationKeyframesForObject(currentDocument, object.id).find((keyframe) => keyframe.timeMs === timeMs);
              return {
                kind: 'illustration.animation.keyframe.upsert' as const,
                keyframe: {
                  id: existing?.id ?? createId('keyframe'), revision: existing?.revision ?? 0, name: generatedEntityName(object.name, { suffix: ` · ${animationTimeLabel(timeMs)}` }),
                  createdAt: existing?.createdAt ?? timestamp, updatedAt: timestamp, createdBy: existing?.createdBy ?? HUMAN_ACTOR.id,
                  objectId: object.id, timeMs, transform: structuredClone(object.transform), opacity: object.opacity, visible: object.visible, easing: existing?.easing ?? 'ease-in-out' as const,
                },
                expectedRevision: existing?.revision,
              };
            }), source.documentRevision);
          }
        } finally {
          if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId);
        }
      }
      } finally { if (source) retireTransformEditSource(source); }
      return;
    }
    if (gesture.kind === 'lasso') {
      const polygon = [...gesture.points, gesture.end];
      const { lassoSelectsIllustrationObjects } = await import('../../common/illustration-lasso');
      if (!ownsSource()) return;
      const current = useEditorStore.getState();
      const document = current.snapshot?.activeDocument;
      if (document?.kind !== 'illustration') return;
      const selectedIds = current.selectedEntityIds;
      let ids = lassoSelectsIllustrationObjects(polygon, Object.values(document.objects), Boolean(gesture.containment));
      const selectable = createIllustrationSelectionEligibility(document);
      ids = ids.filter((id) => Object.hasOwn(document.objects, id) && selectable(document.objects[id]));
      setSelectedIds(combineSelection(selectedIds, ids, gesture.selectionCombination ?? 'replace')); return;
    }
    if (gesture.kind === 'gradient' && gesture.object && (gesture.object.type === 'shape' || gesture.object.type === 'path')) {
      const source = gesture.transformEditSource;
      try {
        const lock = await gesture.lockPromise; if (!lock?.acquired) return;
        try {
          if (!ownsSource() || !source) return;
          const active = currentTransformEditDocument(source);
          if (!active) return;
          const captured = source.targets[0];
          if (!captured) return;
          const target = active.objects[captured.id];
          if (!target || target.type !== 'shape' && target.type !== 'path') return;
          const frame = createIllustrationObjectWorldFrames(active, source.animationTimeMs)(target);
          const start = frame?.toLocal(gesture.start), end = frame?.toLocal(gesture.end);
          if (!start || !end) return;
          const object = { ...target, fill: { kind: gesture.radial ? 'radial-gradient' as const : 'linear-gradient' as const, x1: start.x, y1: start.y, x2: end.x, y2: end.y, stops: [{ offset: 0, color }, { offset: 1, color: useEditorStore.getState().secondaryColor }] } };
          await apply('Edit gradient', [{ kind: 'illustration.object.replace', object, expectedRevision: captured.revision }], source.documentRevision);
        } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      } finally { if (source) retireTransformEditSource(source); }
      return;
    }
    if (gesture.kind === 'crop' && gesture.object?.type === 'image') {
      const source = gesture.transformEditSource;
      try {
        const lock = await gesture.lockPromise; if (!lock?.acquired) return;
        try {
          if (!ownsSource() || !source) return;
          const active = currentTransformEditDocument(source);
          if (!active) return;
          const captured = source.targets[0], target = captured && active.objects[captured.id];
          if (!captured || target?.type !== 'image') return;
          const useWorldFrame = source.animationTimeMs === undefined;
          const frame = useWorldFrame ? createIllustrationObjectWorldFrames(active)(target) : undefined;
          const start = useWorldFrame ? frame?.toLocal(gesture.start) : worldToLocal(target, gesture.start);
          const end = useWorldFrame ? frame?.toLocal(gesture.end) : worldToLocal(target, gesture.end);
          if (!start || !end) return;
          const rect = normalizedDisplayCrop(target, start, end, gesture.constrain ? target.width / target.height : undefined);
          if (rect.width > 0 && rect.height > 0) await apply('Crop image', [{ kind: 'illustration.object.replace', object: cropImageObject(target, rect), expectedRevision: captured.revision }], source.documentRevision);
        } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      } finally { if (source) retireTransformEditSource(source); }
      return;
    }
    if (gesture.kind === 'node' && gesture.pathObject && gesture.pathNodeIndex !== undefined && gesture.pathPointKind) {
      const lock = await gesture.lockPromise;
      if (!lock?.acquired) return;
      try {
        if (!ownsSource()) return;
        if (gesture.start.x === gesture.end.x && gesture.start.y === gesture.end.y) return;
        const nodeSource = gesture.nodeEditSource;
        if (!nodeSource) return;
        const active = currentNodeEditDocument(nodeSource);
        if (!active) return;
        const local = worldToLocal(gesture.pathObject, gesture.end, active, nodeSource.animationTimeMs);
        if (!local) return;
        const object = { ...gesture.pathObject, pathData: movePathPoint(gesture.pathObject.pathData, gesture.pathNodeIndex, gesture.pathPointKind, local.x, local.y, Boolean(gesture.constrain) && gesture.pathPointKind !== 'anchor') };
        await apply(gesture.pathPointKind === 'anchor' ? 'Move path node' : 'Move path handle', [{ kind: 'illustration.object.replace', object, expectedRevision: gesture.pathObject.revision }], nodeSource.documentRevision);
      } finally { if (lock.lockId) await window.aidraw.releaseHumanLock(lock.lockId); }
      return;
    }
    if (gesture.kind === 'stroke' && gesture.points.length > 0) {
      if (tool === 'pen' || tool === 'pencil') {
        if (!ownsSource()) return;
        const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
        if (currentDocument?.kind !== 'illustration') return;
        const target = gesture.vectorTarget, layer = currentVectorDrawingLayer(currentDocument, target);
        if (!layer || !target) { useEditorStore.getState().notify('The drawing target changed. Select a visible, unlocked vector layer and draw again.', 'warning'); return; }
        const object: VectorStrokeObject = {
          ...objectBase(layer.id, tool === 'pen' ? 'Pressure stroke' : 'Pencil stroke'),
          type: 'vector-stroke', points: gesture.points,
          brush: { size: brushSize, thinning: tool === 'pen' ? 0.62 : 0.12, smoothing: tool === 'pen' ? 0.65 : 0.25, streamline: 0.35, simulatePressure: false, color },
        };
        if (await apply(object.name, [{ kind: 'illustration.object.add', object }], target.documentRevision)) selectCreatedObject(object.id, target.selection, 'select');
      } else {
        if (!ownsSource()) return;
        const target = gesture.paintTarget;
        const liveDocument = useEditorStore.getState().snapshot?.activeDocument;
        if (!target || liveDocument?.id !== document.id || liveDocument.kind !== 'illustration' || liveDocument.revision !== target.documentRevision) return;
        const layer = resolveIllustrationPaintLayer(liveDocument, [target.layerId]);
        if (!layer || layer.revision !== target.layerRevision) return;
        const presetId = tool === 'eraser' ? 'eraser' : brushPreset;
        const preset = resolveRasterBrushPreset(presetId, liveDocument.brushPresets ?? []);
        const builtIn = presetId in BUILT_IN_RASTER_BRUSH_PRESETS;
        const stroke: RasterStroke = {
          id: createId('stroke'), actorId: HUMAN_ACTOR.id, points: gesture.points, color, size: brushSize, opacity,
          hardness: preset.hardness, flow: preset.flow,
          mode: tool === 'eraser' ? 'erase' : 'paint', preset: tool === 'eraser' ? 'eraser' : builtIn ? presetId as RasterStroke['preset'] : 'custom',
          brushPresetId: preset.id, dynamics: rasterBrushDynamics(preset, Date.now() >>> 0),
        };
        await apply(tool === 'eraser' ? 'Erase paint' : 'Paint stroke', [{ kind: 'illustration.paint.stroke', layerId: layer.id, stroke, expectedRevision: target.layerRevision }], target.documentRevision);
      }
    } else if (gesture.kind === 'shape') {
      if (!ownsSource()) return;
      const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
      if (currentDocument?.kind !== 'illustration') return;
      const target = gesture.vectorTarget;
      if (!currentVectorDrawingLayer(currentDocument, target) || !target) { useEditorStore.getState().notify('The drawing target changed. Select a visible, unlocked vector layer and draw again.', 'warning'); return; }
      const shape = gestureToShape(gesture, tool, currentDocument, color, brushSize, opacity, target.selection);
      if (shape && await apply('Add ' + shape.shape, [{ kind: 'illustration.object.add', object: shape }], target.documentRevision)) selectCreatedObject(shape.id, target.selection, 'select');
    }
  };

  const onWheel = (event: WheelEvent) => {
    const current = useEditorStore.getState();
    if (event.defaultPrevented || event.target !== canvasRef.current || canvasRef.current?.isConnected === false || !mountedRef.current || current.snapshot?.activeDocument?.kind !== 'illustration' || current.snapshot?.activeDocument?.id !== document.id) return false;
    if (!Number.isFinite(event.deltaX) || !Number.isFinite(event.deltaY)) return false;
    if (event.ctrlKey) {
      if (event.deltaY === 0) return false;
      setZoom(current.zoom * (event.deltaY > 0 ? 0.9 : 1.1));
    } else {
      if (event.deltaX === 0 && event.deltaY === 0) return false;
      setPan((current) => ({ x: current.x - event.deltaX, y: current.y - event.deltaY }));
    }
    return true;
  };
  useCanvasWheel(canvasRef, onWheel);

  const addTextAtPoint = async (text: string) => {
    const point = textDialogPoint;
    const value = text.trim();
    if (!point || !value) return;
    const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
    if (!mountedRef.current || currentDocument?.kind !== 'illustration' || currentDocument.id !== document.id) return;
    const layer = resolveIllustrationVectorLayer(currentDocument, useEditorStore.getState().selectedEntityIds);
    if (layer?.type !== 'vector') return;
    const object: TextObject = {
      ...objectBase(layer.id, 'Text'), type: 'text', text: value, width: 600, height: 80, align: 'left', lineHeight: 1.2,
      ranges: [{ start: 0, end: value.length, fontFamily: 'Segoe UI', fontSize: 64, fontWeight: 700, fontStyle: 'normal', color, letterSpacing: 0 }],
    };
    object.transform.x = point.x;
    object.transform.y = point.y;
    if (await apply('Add text', [{ kind: 'illustration.object.add', object }])) setTextDialogPoint((current) => current === point ? undefined : current);
  };

  const cancelGesture = async () => {
    const pending = gestureRef.current;
    retireTransformEditSource(undefined, false);
    setGesture(undefined);
    const lock = await pending?.lockPromise;
    if (lock?.lockId) await window.aidraw.releaseHumanLock(lock.lockId);
  };

  const vectorTool = ['pen', 'pencil', 'line', 'rectangle', 'ellipse', 'polygon', 'star', 'bezier', 'text'].includes(tool);
  const drawingLayer = resolveIllustrationVectorLayer(document, selectedIds);
  const editableSelection = selectedIds.map((id) => document.objects[id]).filter((object) => object && createIllustrationSelectionEligibility(document)(object));
  const editablePath = editableSelection.length === 1 && editableSelection[0].type === 'path' ? editableSelection[0] : undefined;

  return (
    <div className="canvas-container illustration-canvas-container" ref={containerRef}>
      <canvas
        id="aidraw-canvas"
        ref={canvasRef}
        role="application"
        aria-label={`Illustration canvas for ${document.name}`}
        aria-describedby="aidraw-canvas-keyboard-help"
        tabIndex={0}
        className={`drawing-canvas tool-${tool}`}
        onPointerDownCapture={onCanvasNudgePointerCapture}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => {
          pointerFinishRef.current = Promise.allSettled([pointerFinishRef.current, finishGesture(event)]).then(([, completion]) => {
            if (completion.status !== 'rejected' || !mountedRef.current) return;
            const current = useEditorStore.getState();
            const currentDocument = current.snapshot?.activeDocument;
            if (currentDocument?.kind === 'illustration' && currentDocument.id === document.id) {
              current.notify('Could not confirm the drawing action. Check the canvas before trying again.', 'warning');
            }
          });
        }}
        onDoubleClickCapture={onCanvasNudgePointerCapture}
        onDoubleClick={(event) => void onDoubleClick(event)}
        onPointerCancel={(event) => {
          const canvas = event.currentTarget;
          const ownsSource = () => {
            const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
            return mountedRef.current && canvas === canvasRef.current && canvas?.isConnected !== false
              && currentDocument?.kind === 'illustration' && currentDocument.id === document.id;
          };
          if (gestureRef.current?.kind === 'pan' && !ownsPanEvent(event)) return;
          if (event.defaultPrevented || !ownsSource()) return;
          void cancelGesture().catch(() => {
            if (ownsSource()) useEditorStore.getState().notify('Could not confirm the drawing action. Check the canvas before trying again.', 'warning');
          });
        }}
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown"
        onKeyDownCapture={onCanvasNudgeKeyDownCapture}
        onKeyDown={onCanvasKeyDown}
      />
      {vectorTool && <div className="illustration-workflow-controls" aria-label="Vector drawing">
        <label>Draw on
          <select aria-label="Drawing vector layer" value={drawingLayer?.id ?? ''}
            disabled={Boolean(gesture || pathPoints.length || pathCommitting || vectorLayerCreating || shapePlacementOpen || textDialogPoint)}
            onChange={(event) => {
              if (event.defaultPrevented || !event.currentTarget.isConnected || event.currentTarget.disabled) return;
              const current = useEditorStore.getState(), active = current.snapshot?.activeDocument, id = event.currentTarget.value;
              if (!mountedRef.current || active?.kind !== 'illustration' || active.id !== document.id || active.revision !== document.revision
                || current.selectedEntityIds !== selectedIds || gestureRef.current || pathPointsRef.current.length || !resolveIllustrationVectorLayer(active, [id])) return;
              setSelectedId(id); canvasRef.current?.focus({ preventScroll: true });
            }}>
            <option value="" disabled>Choose a vector layer</option>
            {Object.values(document.layers).filter((layer) => resolveIllustrationVectorLayer(document, [layer.id])).map((layer) => <option key={layer.id} value={layer.id}>{layer.name}</option>)}
          </select>
        </label>
        <button type="button" disabled={Boolean(vectorLayerCreating || gesture || pathPoints.length || shapePlacementOpen || textDialogPoint)}
          onClick={(event) => { if (!event.defaultPrevented && event.currentTarget.isConnected) void addVectorDrawingLayer(); }}>Add vector layer</button>
        <small role={!drawingLayer ? 'status' : undefined}>{!drawingLayer
          ? 'Drawing needs a visible, unlocked vector layer. Choose one above, unlock/show it in Layers, or add a new layer.'
          : tool === 'bezier' ? 'Click to place curve anchors. Handles are fitted automatically; finish the path to drag them.'
          : tool === 'text' ? 'Click the canvas to add editable text.'
          : 'Drag to draw. Release to select the object and show its move, resize and rotate handles.'}</small>
        {tool === 'bezier' && <div className="illustration-path-completion">
          <span>{pathPoints.length} anchors</span>
          <button type="button" disabled={pathPoints.length < 2 || pathCommitting} onClick={(event) => { if (!event.defaultPrevented && event.currentTarget.isConnected) void finishPath(); }}>Finish path</button>
          <button type="button" disabled={pathPoints.length < 2 || pathCommitting} onClick={(event) => { if (!event.defaultPrevented && event.currentTarget.isConnected) void finishPath(true); }}>Close &amp; finish</button>
          <button type="button" disabled={!pathPoints.length || pathCommitting} onClick={(event) => {
            if (event.defaultPrevented || !event.currentTarget.isConnected || pathCommitPendingRef.current) return;
            setPathPoints([]); pathTargetRef.current = undefined; canvasRef.current?.focus({ preventScroll: true });
          }}>Cancel draft</button>
          <small>Enter or double-click finishes · Escape cancels</small>
        </div>}
      </div>}
      {!vectorTool && editableSelection.length > 0 && editableSelection.length === selectedIds.length && <div className="illustration-workflow-controls" aria-label="Edit selected artwork">
        <button type="button" aria-pressed={tool === 'select'} onClick={(event) => { if (!event.defaultPrevented && event.currentTarget.isConnected) editSelectionOnCanvas('select'); }}>Move / resize</button>
        {editablePath && <button type="button" aria-pressed={tool === 'node'} disabled={!safePathNodes(editablePath.pathData).length}
          title={safePathNodes(editablePath.pathData).length ? 'Drag square anchors or round curve handles on the canvas' : 'Convert arcs to editable curves in the inspector first'}
          onClick={(event) => { if (!event.defaultPrevented && event.currentTarget.isConnected) editSelectionOnCanvas('node'); }}>Edit anchors &amp; handles</button>}
        <small>{tool === 'node' ? 'Drag square anchors or round handles. Alt-click a curve to add an anchor; Ctrl/Cmd-click an anchor to delete. Undo restores the edit.'
          : editablePath ? 'Drag corner squares to resize; use the round handle above to rotate. Double-click the path to edit its anchors.'
          : 'Drag the object to move; use corner squares to resize and the round handle above to rotate. Curve anchors belong to Bézier paths; object and style values are in the inspector.'}</small>
      </div>}
      {textEdit && <textarea
        ref={textEditorRef}
        className="illustration-text-editor"
        aria-label={`Edit ${textEdit.object.name} text on canvas`}
        aria-keyshortcuts="Control+Enter Meta+Enter Escape"
        title="Edit content · Ctrl/Cmd+Enter commits · Escape cancels"
        maxLength={MAX_ILLUSTRATION_TEXT_LENGTH}
        spellCheck={false}
        value={textEdit.draft}
        readOnly={textEditPending}
        aria-busy={textEditPending}
        style={textEditStyle}
        onChange={(event) => {
          if (event.currentTarget?.isConnected === false || !textEdit || textEditRef.current?.id !== textEdit.id) return;
          const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
          if (!mountedRef.current || currentDocument?.kind !== 'illustration' || currentDocument.id !== document.id) return;
          updateTextDraft(event.target.value);
        }}
        onBlur={(event) => {
          if (event?.currentTarget?.isConnected === false || !textEdit || textEditRef.current?.id !== textEdit.id) return;
          const currentDocument = useEditorStore.getState().snapshot?.activeDocument;
          if (!mountedRef.current || currentDocument?.kind !== 'illustration' || currentDocument.id !== document.id) return;
          void commitTextEdit();
        }}
        onKeyDown={onTextEditorKeyDown}
      />}
      {tool === 'lasso' && <div className="pixel-floating-controls illustration-floating-controls">
        <button ref={bindLassoPlacementSource} type="button" aria-expanded={Boolean(lassoPlacementOpen)} aria-disabled={Boolean(lassoPlacementOpen || textDialogPoint || textEdit || shapePlacementOpen || shapePlacementSubmitting || gesture || pathCommitPendingRef.current || pathPoints.length || selectionNudgePendingRef.current) || undefined} onClick={openLassoPlacement} title="Preview a closed polygon in artboard coordinates, then replace the object selection">Select polygon at coordinates</button>
      </div>}
      {tool === 'text' && <div className="pixel-floating-controls illustration-floating-controls">
        <button ref={bindTextPlacementSource} type="button" aria-expanded={Boolean(textDialogPoint)} aria-disabled={Boolean(textDialogPoint || textEdit || shapePlacementOpen || shapePlacementSubmitting || gesture || pathCommitPendingRef.current || pathPoints.length || selectionNudgePendingRef.current || !drawingLayer || !illustrationTextPointAtViewCenter(size, view)) || undefined} onClick={openTextPlacementInView} title="Add editable text at the center of the visible canvas">Add text in view</button>
      </div>}
      {(['line', 'rectangle', 'ellipse', 'polygon', 'star', 'bezier'].includes(tool)) && <div className="pixel-floating-controls illustration-floating-controls">
        <button ref={bindShapePlacementSource} type="button" aria-expanded={Boolean(shapePlacementOpen)} aria-disabled={Boolean(shapePlacementOpen) || shapePlacementSubmitting || (tool === 'bezier' && Boolean(pathPointsRef.current.length)) || !drawingLayer || undefined} onClick={openShapePlacement} title={tool === 'bezier' ? (pathPointsRef.current.length ? 'Cancel the current point draft with Escape on the canvas before using coordinates' : 'Draw an open Bézier curve through typed artboard points') : 'Draw a vector shape from typed artboard coordinates'}>{tool === 'bezier' ? 'Draw open path at coordinates' : <>Draw {tool} at coordinates</>}</button>
      </div>}
      {lassoPlacementOpen && <EntryDialog
        key={lassoPlacementOpen.id}
        title="Select polygon at coordinates"
        description="Enter 3–32 decimal X, Y vertices with at least three distinct points within ±1,000,000 artboard units. Select replaces the object selection where the polygon intersects visible, unlocked artwork, just like an unmodified pointer lasso. Artwork stays unchanged."
        label="Vertices X, Y; X, Y; X, Y"
        initialValue="0, 0; 100, 0; 100, 100; 0, 100"
        submitLabel="Select objects"
        maxLength={2048}
        returnFocusRef={canvasRef}
        validate={(value) => lassoPlacementError(lassoPlacementOpen, value)}
        preview={previewLassoPlacement}
        onSubmit={(value) => confirmLassoPlacement(lassoPlacementOpen, value)}
        onClose={() => closeLassoPlacement(lassoPlacementOpen)}
      />}
      {shapePlacementOpen && <EntryDialog
        key={shapePlacementOpen.id}
        title={shapePlacementOpen.tool === 'bezier' ? 'Draw open Bézier path at coordinates' : 'Draw ' + shapePlacementOpen.tool + ' at coordinates'}
        description={shapePlacementOpen.tool === 'bezier' ? 'Enter 2–32 points, each within ±1,000,000 artboard units and more than 0.1 units from its neighbor. Vector layer and stroke settings stay captured until you reopen.' : 'Use decimal artboard coordinates. Vector layer, color, stroke and opacity stay captured until you reopen.'}
        label={shapePlacementOpen.tool === 'bezier' ? 'Points X, Y; X, Y; …' : 'Start X, Y; end X, Y'}
        initialValue={shapePlacementOpen.tool === 'bezier' ? '0, 0; 50, 50; 100, 0' : '0, 0; 100, 100'}
        submitLabel={shapePlacementOpen.tool === 'bezier' ? 'Draw path' : 'Draw shape'}
        maxLength={shapePlacementOpen.tool === 'bezier' ? 2048 : 96}
        returnFocusRef={shapePlacementButtonRef}
        validate={(value) => shapePlacementError(shapePlacementOpen, value)}
        preview={(value) => previewShapePlacement(shapePlacementOpen, value)}
        onSubmit={(value) => createShapePlacement(shapePlacementOpen, value)}
        onClose={() => closeShapePlacement(shapePlacementOpen)}
      />}
      <PlaybackLanes playbacks={playbacks} />
      <div className="canvas-ruler horizontal" /><div className="canvas-ruler vertical" />
      {useEditorStore.getState().snapshot?.mcp.sessions.filter((entry) => entry.documentId === document.id && entry.cursor).map((entry) => {
        const cursor = entry.cursor!;
        return <div key={entry.actor.id} className="agent-cursor" style={{ left: view.offsetX + cursor.x * view.scale, top: view.offsetY + cursor.y * view.scale, '--actor': entry.actor.color } as React.CSSProperties}><span>{entry.actor.name}</span></div>;
      })}
      {textDialogPoint && <EntryDialog
        title="Add illustration text"
        description="Text remains editable as a styled vector object. Typography can be refined in the inspector."
        label="Text"
        initialValue="A bright idea"
        submitLabel="Add text"
        returnFocusRef={canvasRef}
        validate={(value) => value.trim() ? undefined : 'Enter at least one visible character.'}
        preview={(value) => <><strong>Preview</strong><span className="illustration-text-preview">{value || 'Your text'}</span></>}
        onSubmit={addTextAtPoint}
        onClose={() => setTextDialogPoint(undefined)}
      />}
    </div>
  );
}

function gestureToShape(
  gesture: Gesture,
  tool: string,
  document: IllustrationDocument,
  color: string,
  brushSize: number,
  opacity: number,
  selection: string[] = [],
): ShapeObject | undefined {
  const layer = resolveIllustrationVectorLayer(document, gesture.vectorTarget ? [gesture.vectorTarget.layerId] : selection);
  if (!layer || layer.type !== 'vector') return undefined;
  const shapeType = tool === 'line' ? gesture.arrow ? 'arrow' : 'line' : tool === 'rectangle' ? 'rectangle' : tool === 'ellipse' ? 'ellipse' : tool === 'polygon' ? 'polygon' : 'star';
  const isLine = shapeType === 'line' || shapeType === 'arrow';
  const x = isLine ? gesture.start.x : Math.min(gesture.start.x, gesture.end.x);
  const y = isLine ? gesture.start.y : Math.min(gesture.start.y, gesture.end.y);
  const width = Math.abs(gesture.end.x - gesture.start.x);
  const height = Math.abs(gesture.end.y - gesture.start.y);
  if (Math.abs(width) < 1 && Math.abs(height) < 1) return undefined;
  const subtypeFields = shapeType === 'rectangle'
    ? { cornerRadius: 12 }
    : shapeType === 'polygon'
      ? { sides: 6 }
      : shapeType === 'star'
        ? { sides: 5, innerRadius: 0.46 }
        : {};
  const object: ShapeObject = {
    ...objectBase(layer.id, `${shapeType[0].toUpperCase()}${shapeType.slice(1)}`), type: 'shape', shape: shapeType,
    width, height, ...subtypeFields,
    fill: isLine ? noPaint : solid(`${color}${Math.round(opacity * 255).toString(16).padStart(2, '0')}`),
    stroke: strokeStyle(color, Math.max(1, Math.min(brushSize, 24)), opacity),
  };
  object.transform.x = x; object.transform.y = y;
  if (isLine) {
    object.transform.scaleX = gesture.end.x < gesture.start.x ? -1 : 1;
    object.transform.scaleY = gesture.end.y < gesture.start.y ? -1 : 1;
  }
  return object;
}
