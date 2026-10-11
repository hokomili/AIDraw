import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { CollisionShape, PixelDocument, PixelSprite } from '@aidraw/core';
import { deleteMapObjectPoint, insertMapObjectPoint, mapObjectAtPoint, moveMapObjectPoint, moveMapObjectSelection, nearestMapObjectSegment, transformMapObject, type MapPoint } from '../../common/map-objects';
import { drawSpriteRegionThumbnail } from '../canvas/pixel-bitmap';
import { usePointerState } from '../canvas/use-pointer-state';

interface CollisionAction {
  sourceKey: string;
  owner: object;
  selectedIds: string[];
  cancelled: boolean;
  committing?: boolean;
  lockPromise: Promise<{ acquired: boolean; lockId?: string; reason?: string }>;
  releaseLock(lockId: string): Promise<void>;
  commit: CollisionShapeEditorProps['onCommit'];
  report: CollisionShapeEditorProps['onError'];
  pointer?: { target: HTMLCanvasElement; id: number };
  releasePromise?: Promise<void>;
}

interface CollisionGesture {
  shapes: CollisionShape[];
  selectedIds: string[];
  primaryId: string;
  mode: 'move' | 'resize' | 'point';
  pointIndex?: number;
  start: MapPoint;
  current: MapPoint;
  action: CollisionAction;
}

interface CollisionShapeEditorProps {
  sourceKey: string;
  pending?: boolean;
  documentId: string;
  tilesetId: string;
  sprite?: PixelSprite;
  palette: PixelDocument['palette'];
  sourceX: number;
  sourceY: number;
  width: number;
  height: number;
  shapes: CollisionShape[];
  selectedIds: string[];
  onSelect(ids: string[]): void;
  onCommit(shapes: CollisionShape[], label: string): Promise<boolean> | boolean | undefined;
  onError(message: string): void;
}

function gestureShapes(gesture: CollisionGesture): CollisionShape[] {
  const delta = { x: gesture.current.x - gesture.start.x, y: gesture.current.y - gesture.start.y };
  if (gesture.mode === 'move') return moveMapObjectSelection(gesture.shapes, gesture.selectedIds, delta);
  return gesture.shapes.map((shape) => shape.id !== gesture.primaryId ? shape : gesture.mode === 'point' ? moveMapObjectPoint(shape, gesture.pointIndex ?? -1, delta) : transformMapObject(shape, 'resize', delta));
}

function releaseCapture(action: CollisionAction) {
  const pointer = action.pointer; action.pointer = undefined;
  if (!pointer) return;
  try { if (pointer.target.hasPointerCapture(pointer.id)) pointer.target.releasePointerCapture(pointer.id); } catch { /* The removed canvas may already have lost capture. */ }
}

export function CollisionShapeEditor(props: CollisionShapeEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gestureState, setGesture, gestureRef] = usePointerState<CollisionGesture | undefined>(undefined);
  const owner = useRef({ mounted: true, sourceKey: props.sourceKey });
  const pending = useRef(Boolean(props.pending));
  const actionRef = useRef<CollisionAction | undefined>(undefined);
  const scale = Math.max(Number.EPSILON, Math.min(12, 240 / Math.max(1, props.width), 200 / Math.max(1, props.height)));
  const displayWidth = Math.max(1, Math.round(props.width * scale));
  const displayHeight = Math.max(1, Math.round(props.height * scale));
  const selectedIds = useMemo(() => props.selectedIds.filter((id) => props.shapes.some((shape) => shape.id === id)), [props.selectedIds, props.shapes]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const gesture = gestureState && !gestureState.action.cancelled && gestureState.action.sourceKey === props.sourceKey
    && gestureState.selectedIds.length === selectedSet.size && gestureState.selectedIds.every((id) => selectedSet.has(id)) ? gestureState : undefined;
  const previewById = new Map((gesture ? gestureShapes(gesture) : []).map((shape) => [shape.id, shape]));
  const shownShapes = props.shapes.map((shape) => previewById.get(shape.id) ?? shape);

  const ownsAction = (action: CollisionAction) => owner.current.mounted && owner.current.sourceKey === action.sourceKey && !action.cancelled && actionRef.current === action;
  const releaseAction = useCallback((action: CollisionAction) => {
    if (action.releasePromise) return action.releasePromise;
    action.releasePromise = (async () => {
      let lock: Awaited<CollisionAction['lockPromise']>;
      try { lock = await action.lockPromise; } catch { return; }
      try { if (lock.lockId) await action.releaseLock(lock.lockId); }
      catch { if (owner.current === action.owner && owner.current.mounted && owner.current.sourceKey === action.sourceKey) action.report('The collision edit lock could not be released.'); }
    })().finally(() => { if (actionRef.current === action) actionRef.current = undefined; });
    return action.releasePromise;
  }, []);
  const cancelAction = useCallback(() => {
    const action = actionRef.current;
    gestureRef.current = undefined;
    if (!action) return;
    action.cancelled = true; actionRef.current = undefined;
    releaseCapture(action); if (!action.committing) void releaseAction(action);
  }, [gestureRef, releaseAction]);
  useLayoutEffect(() => {
    owner.current = { mounted: true, sourceKey: props.sourceKey };
    return () => { owner.current.mounted = false; cancelAction(); };
  }, [props.sourceKey, cancelAction]);
  useLayoutEffect(() => {
    pending.current = Boolean(props.pending);
    if (pending.current && actionRef.current && !actionRef.current.committing) {
      cancelAction(); setGesture(undefined);
    }
  }, [props.pending, cancelAction, setGesture]);
  useLayoutEffect(() => {
    const current = actionRef.current;
    if (current && (current.selectedIds.length !== selectedSet.size || current.selectedIds.some((id) => !selectedSet.has(id)))) cancelAction();
  }, [selectedSet, cancelAction]);
  const startAction = (selection = selectedIds) => {
    if (pending.current || !owner.current.mounted || owner.current.sourceKey !== props.sourceKey || actionRef.current) return undefined;
    const api = window.aidraw;
    const action: CollisionAction = { sourceKey: props.sourceKey, owner: owner.current, selectedIds: [...selection], cancelled: false, lockPromise: api.acquireHumanLock({ documentId: props.documentId, objectIds: [props.tilesetId] }), releaseLock: (id) => api.releaseHumanLock(id), commit: props.onCommit, report: props.onError };
    // Observe a rejected acquisition even while the pointer remains held.
    void action.lockPromise.catch(() => undefined);
    actionRef.current = action; return action;
  };
  const commitAction = async (action: CollisionAction, shapes: CollisionShape[], label: string) => {
    try {
      const lock = await action.lockPromise;
      if (!ownsAction(action) || pending.current) return;
      if (lock.acquired) { action.committing = true; await action.commit(shapes, label); }
      else action.report(lock.reason ?? 'The collision edit could not acquire its lock.');
    } catch { if (ownsAction(action)) action.report('The collision edit could not be confirmed. Check the tile before trying again.'); }
    finally { await releaseAction(action); }
  };
  const editPoint = (shape: CollisionShape, label: string) => {
    const action = startAction(); if (action) void commitAction(action, [shape], label);
  };

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const context = canvas.getContext('2d'); if (!context) return;
    const dpr = window.devicePixelRatio || 1; canvas.width = Math.round(displayWidth * dpr); canvas.height = Math.round(displayHeight * dpr); canvas.style.width = `${displayWidth}px`; canvas.style.height = `${displayHeight}px`;
    context.setTransform(dpr, 0, 0, dpr, 0, 0); context.imageSmoothingEnabled = false; context.clearRect(0, 0, displayWidth, displayHeight);
    if (props.sprite) drawSpriteRegionThumbnail(context, props.sprite, props.sprite.frameIds[0], props.palette, { x: props.sourceX, y: props.sourceY, width: props.width, height: props.height }, displayWidth, displayHeight);
    const checker = Math.max(4, Math.round(scale * 2)); context.save(); context.globalAlpha = 1; context.globalCompositeOperation = 'destination-over'; context.fillStyle = '#f6f1eb'; context.fillRect(0, 0, displayWidth, displayHeight); context.fillStyle = '#e1dcd5';
    for (let y = 0; y < displayHeight; y += checker) for (let x = 0; x < displayWidth; x += checker) if ((x / checker + y / checker) % 2 === 0) context.fillRect(x, y, checker, checker); context.restore();
    context.globalAlpha = 1; context.globalCompositeOperation = 'source-over';
    if (scale >= 5) { context.beginPath(); context.strokeStyle = 'rgba(55,43,72,.13)'; context.lineWidth = 1; for (let x = 0; x <= props.width; x += 1) { context.moveTo(x * scale + .5, 0); context.lineTo(x * scale + .5, displayHeight); } for (let y = 0; y <= props.height; y += 1) { context.moveTo(0, y * scale + .5); context.lineTo(displayWidth, y * scale + .5); } context.stroke(); }
    const toScreen = (point: MapPoint) => ({ x: point.x * scale, y: point.y * scale });
    for (const shape of shownShapes) {
      const selected = selectedSet.has(shape.id); const origin = toScreen({ x: shape.x, y: shape.y }); const width = (shape.width ?? 1) * scale; const height = (shape.height ?? 1) * scale;
      context.save(); context.fillStyle = selected ? 'rgba(116,84,216,.24)' : 'rgba(36,157,147,.18)'; context.strokeStyle = selected ? '#6948d2' : '#23877f'; context.lineWidth = selected ? 2 : 1.25; context.setLineDash(shape.type === 'polyline' ? [5, 3] : []); context.beginPath();
      if (shape.type === 'rectangle') context.rect(origin.x, origin.y, width, height); else if (shape.type === 'ellipse') context.ellipse(origin.x + width / 2, origin.y + height / 2, Math.abs(width / 2), Math.abs(height / 2), 0, 0, Math.PI * 2); else if (shape.points?.length) { shape.points.forEach((point, index) => { const target = toScreen({ x: shape.x + point.x, y: shape.y + point.y }); if (index) context.lineTo(target.x, target.y); else context.moveTo(target.x, target.y); }); if (shape.type === 'polygon') context.closePath(); }
      if (shape.type !== 'polyline') context.fill(); context.stroke(); context.setLineDash([]);
      if (selectedIds.length === 1 && selected && (shape.type === 'rectangle' || shape.type === 'ellipse')) { context.fillStyle = '#fff'; context.fillRect(origin.x + width - 4, origin.y + height - 4, 8, 8); context.strokeStyle = '#6948d2'; context.strokeRect(origin.x + width - 4, origin.y + height - 4, 8, 8); }
      if (selectedIds.length === 1 && selected && shape.points) for (const point of shape.points) { const target = toScreen({ x: shape.x + point.x, y: shape.y + point.y }); context.fillStyle = '#fff'; context.beginPath(); context.arc(target.x, target.y, 4, 0, Math.PI * 2); context.fill(); context.strokeStyle = '#6948d2'; context.stroke(); }
      context.restore();
    }
  }, [displayHeight, displayWidth, props.height, props.palette, props.sourceX, props.sourceY, props.sprite, props.width, scale, selectedIds, selectedSet, shownShapes]);

  const toPoint = (event: ReactPointerEvent<HTMLCanvasElement>): MapPoint => { const bounds = event.currentTarget.getBoundingClientRect(); return { x: (event.clientX - bounds.left) * props.width / bounds.width, y: (event.clientY - bounds.top) * props.height / bounds.height }; };
  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pending.current || actionRef.current || !owner.current.mounted || owner.current.sourceKey !== props.sourceKey || event.button !== 0) return;
    event.currentTarget.focus({ preventScroll: true });
    const point = toPoint(event); const threshold = 7 / scale; const onlySelected = selectedIds.length === 1 ? props.shapes.find((shape) => shape.id === selectedIds[0]) : undefined;
    let hit: CollisionShape | undefined; let mode: CollisionGesture['mode'] = 'move'; let pointIndex: number | undefined;
    if (onlySelected?.points) { pointIndex = onlySelected.points.findIndex((entry) => Math.hypot(onlySelected.x + entry.x - point.x, onlySelected.y + entry.y - point.y) <= threshold); if (pointIndex >= 0) { hit = onlySelected; mode = 'point'; } else pointIndex = undefined;
      if (event.ctrlKey && pointIndex !== undefined) { const minimum = onlySelected.type === 'polygon' ? 3 : 2; if (onlySelected.points.length <= minimum) return; editPoint(deleteMapObjectPoint(onlySelected, pointIndex), 'Delete collision point'); return; }
      if (event.altKey && pointIndex === undefined) { const nearest = nearestMapObjectSegment(onlySelected, point); if (nearest && nearest.distance <= threshold) { editPoint(insertMapObjectPoint(onlySelected, nearest.segmentIndex, nearest.point), 'Insert collision point'); return; } }
    }
    if (!hit && onlySelected && (onlySelected.type === 'rectangle' || onlySelected.type === 'ellipse') && Math.hypot(onlySelected.x + (onlySelected.width ?? 1) - point.x, onlySelected.y + (onlySelected.height ?? 1) - point.y) <= threshold) { hit = onlySelected; mode = 'resize'; }
    hit ??= [...props.shapes].reverse().find((shape) => mapObjectAtPoint(shape, point, threshold));
    if (hit && mode === 'move' && (hit.type === 'rectangle' || hit.type === 'ellipse') && Math.hypot(hit.x + (hit.width ?? 1) - point.x, hit.y + (hit.height ?? 1) - point.y) <= threshold) mode = 'resize';
    if (!hit || (mode === 'move' && !mapObjectAtPoint(hit, point, threshold))) { if (!event.shiftKey) props.onSelect([]); return; }
    if (event.shiftKey) { props.onSelect(selectedSet.has(hit.id) ? selectedIds.filter((id) => id !== hit!.id) : [...selectedIds, hit.id]); return; }
    const movingIds = mode === 'move' && selectedSet.has(hit.id) ? selectedIds : [hit.id]; const movingSet = new Set(movingIds); const shapes = props.shapes.filter((shape) => movingSet.has(shape.id)).map((shape) => structuredClone(shape));
    const action = startAction(movingIds); if (!action) return;
    action.pointer = { target: event.currentTarget, id: event.pointerId };
    try { event.currentTarget.setPointerCapture(event.pointerId); }
    catch { cancelAction(); return; }
    props.onSelect(movingIds); setGesture({ shapes, selectedIds: movingIds, primaryId: hit.id, mode: movingIds.length > 1 ? 'move' : mode, pointIndex, start: point, current: point, action });
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => { const current = gestureRef.current; if (!current) return; if (current.action.pointer?.id === event.pointerId) setGesture({ ...current, current: toPoint(event) }); };
  const finishGesture = async (event: ReactPointerEvent<HTMLCanvasElement>, commit: boolean) => {
    const current = gestureRef.current;
    if (!current || current.action.pointer?.id !== event.pointerId) return;
    setGesture(undefined); releaseCapture(current.action);
    try {
      if (!commit) { current.action.cancelled = true; return; }
      const point = toPoint(event); if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
      const changed = gestureShapes({ ...current, current: point });
      if (JSON.stringify(changed) === JSON.stringify(current.shapes)) return;
      await commitAction(current.action, changed, current.mode === 'point' ? 'Move collision point' : current.mode === 'resize' ? 'Resize collision' : changed.length > 1 ? `Move ${changed.length} collisions` : 'Move collision');
    } catch { if (ownsAction(current.action)) current.action.report('The collision gesture could not be completed.'); }
    finally { await releaseAction(current.action); }
  };

  return <div className="collision-shape-editor"><canvas ref={canvasRef} tabIndex={0} aria-disabled={Boolean(props.pending)} aria-busy={Boolean(props.pending)} aria-label="Tile collision canvas" aria-keyshortcuts="Escape" onKeyDown={(event) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !actionRef.current || actionRef.current.committing) return;
    event.preventDefault(); event.stopPropagation(); cancelAction(); setGesture(undefined);
  }} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(event) => void finishGesture(event, true)} onPointerCancel={(event) => void finishGesture(event, false)} onLostPointerCapture={(event) => { const current = gestureRef.current; if (!current) return; if (current.action.pointer?.id === event.pointerId) { cancelAction(); setGesture(undefined); } }} /><small>Shift-click to add or remove shapes · drag the selection together · Alt-click an edge to insert · Ctrl-click a point to delete · Escape cancels.</small></div>;
}
