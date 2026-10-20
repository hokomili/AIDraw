import { illustrationObjectAtTime, type IllustrationDocument, type IllustrationObject, type PointSample } from '@aidraw/core';
import { CANVAS_STROKE_MITER_LIMIT } from '../../common/canvas-stroke';
import { objectWorldBounds } from '../../common/selection-transform';
import { approximateLocalObjectBounds } from '../../common/illustration-geometry';
import { outlinePath, pressureOutline } from './geometry';
import { createIllustrationSelectionEligibility } from '../../common/illustration-selection-eligibility';

/**
 * Builds the established local path used by transformed masks. Click testing
 * opts into the two separately rendered arrowhead segments without silently
 * widening that pre-existing mask contract.
 */
export function localObjectPath(object: IllustrationObject, includeRenderedArrowhead = false): Path2D | undefined {
  const path = new Path2D();
  if (object.type === 'path') return new Path2D(object.pathData);
  if (object.type === 'vector-stroke') return outlinePath(pressureOutline(object.points, object.brush));
  if (object.type === 'shape') {
    if (object.shape === 'rectangle') path.roundRect(0, 0, object.width, object.height, object.cornerRadius ?? 0);
    else if (object.shape === 'ellipse') path.ellipse(object.width / 2, object.height / 2, Math.abs(object.width / 2), Math.abs(object.height / 2), 0, 0, Math.PI * 2);
    else if (object.shape === 'line' || object.shape === 'arrow') {
      path.moveTo(0, 0); path.lineTo(object.width, object.height);
      if (object.shape === 'arrow' && includeRenderedArrowhead) {
        const angle = Math.atan2(object.height, object.width);
        const head = Math.max(10, object.stroke.width * 4);
        path.moveTo(object.width, object.height); path.lineTo(object.width - Math.cos(angle - 0.5) * head, object.height - Math.sin(angle - 0.5) * head);
        path.moveTo(object.width, object.height); path.lineTo(object.width - Math.cos(angle + 0.5) * head, object.height - Math.sin(angle + 0.5) * head);
      }
    } else {
      const count = object.shape === 'star' ? Math.max(3, object.sides ?? 5) * 2 : Math.max(3, object.sides ?? 6);
      const radius = Math.min(Math.abs(object.width), Math.abs(object.height)) / 2;
      for (let index = 0; index < count; index += 1) {
        const pointRadius = object.shape === 'star' && index % 2 ? radius * (object.innerRadius ?? 0.45) : radius;
        const angle = -Math.PI / 2 + index / count * Math.PI * 2;
        const x = object.width / 2 + Math.cos(angle) * pointRadius;
        const y = object.height / 2 + Math.sin(angle) * pointRadius;
        if (!index) path.moveTo(x, y); else path.lineTo(x, y);
      }
      path.closePath();
    }
    return path;
  }
  if (object.type === 'text' || object.type === 'image') { path.rect(0, 0, object.width, object.height); return path; }
  return undefined;
}

export function objectMatrix(object: IllustrationObject): DOMMatrix2DInit {
  const value = object.transform; const angle = value.rotation * Math.PI / 180; const cosine = Math.cos(angle); const sine = Math.sin(angle); const skewX = Math.tan(value.skewX * Math.PI / 180); const skewY = Math.tan(value.skewY * Math.PI / 180);
  return { a: cosine * value.scaleX - sine * skewY, b: sine * value.scaleX + cosine * skewY, c: cosine * skewX - sine * value.scaleY, d: sine * skewX + cosine * value.scaleY, e: value.x, f: value.y };
}

function matrixToLocal(value: DOMMatrix2DInit, point: PointSample): { x: number; y: number } {
  const local = new DOMMatrix([value.a!, value.b!, value.c!, value.d!, value.e!, value.f!]).inverse().transformPoint(new DOMPoint(point.x, point.y));
  return { x: local.x, y: local.y };
}

export function worldToLocal(object: IllustrationObject, point: PointSample): { x: number; y: number };
export function worldToLocal(object: IllustrationObject, point: PointSample, document: IllustrationDocument, timeMs?: number): { x: number; y: number } | undefined;
export function worldToLocal(object: IllustrationObject, point: PointSample, document?: IllustrationDocument, timeMs?: number): { x: number; y: number } | undefined {
  if (document) return createIllustrationObjectWorldFrames(document, timeMs)(object)?.toLocal(point);
  return matrixToLocal(objectMatrix(object), point);
}

export interface IllustrationAffineMatrix {
  readonly a: number; readonly b: number; readonly c: number; readonly d: number; readonly e: number; readonly f: number;
}
export interface IllustrationObjectWorldFrame {
  readonly matrix: IllustrationAffineMatrix;
  readonly parentMatrix: IllustrationAffineMatrix;
  toLocal(point: PointSample): { x: number; y: number } | undefined;
}

/** Query-local canonical membership, optionally sampled at one captured timeline time. */
export function createIllustrationObjectWorldFrames(document: IllustrationDocument, timeMs?: number, options: { allowSingularBounds?: boolean; purpose?: 'selection' | 'reveal' } = {}): (object: IllustrationObject) => IllustrationObjectWorldFrame | undefined {
  if (timeMs !== undefined && !Number.isFinite(timeMs)) return () => undefined;
  const reveal = options.purpose === 'reveal', eligible = createIllustrationSelectionEligibility(document, { includeHiddenAndLocked: reveal }), parents = new Map<string, IllustrationObject>();
  for (const object of Object.values(document.objects)) if (object.type === 'group') for (const childId of object.childIds) parents.set(childId, object);
  const frames = new Map<string, IllustrationObjectWorldFrame | undefined>(), poses = new Map<string, IllustrationObject>();
  const pose = (object: IllustrationObject) => {
    let value = poses.get(object.id);
    if (!value) { value = timeMs === undefined ? object : illustrationObjectAtTime(document, object, timeMs); poses.set(object.id, value); }
    return value;
  };
  const identity: IllustrationAffineMatrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const multiply = (left: IllustrationAffineMatrix, right: IllustrationAffineMatrix): IllustrationAffineMatrix => ({
    a: left.a * right.a + left.c * right.b, b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d, d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e, f: left.b * right.e + left.d * right.f + left.f,
  });
  const admittedMatrix = (matrix: IllustrationAffineMatrix) => {
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    return Object.values(matrix).every(Number.isFinite) && Number.isFinite(determinant) && (determinant !== 0 || options.allowSingularBounds === true);
  };
  return (object) => {
    if (!eligible(object)) return undefined;
    if (frames.has(object.id)) return frames.get(object.id);
    const chain: IllustrationObject[] = [], visited = new Set<string>();
    let current: IllustrationObject | undefined = object, matrix = identity, invalid = false;
    while (current) {
      if (visited.has(current.id)) return undefined;
      visited.add(current.id);
      if (frames.has(current.id)) { const frame = frames.get(current.id); if (frame) matrix = frame.matrix; else invalid = true; break; }
      chain.push(current); current = parents.get(current.id);
    }
    for (const source of chain.reverse()) {
      if (invalid) { frames.set(source.id, undefined); continue; }
      const displayed = pose(source), local = objectMatrix(displayed);
      const affine: IllustrationAffineMatrix = { a: local.a!, b: local.b!, c: local.c!, d: local.d!, e: local.e!, f: local.f! };
      const parentMatrix = matrix, world = multiply(parentMatrix, affine);
      if (invalid || (!displayed.visible && !reveal) || !admittedMatrix(world)) { frames.set(source.id, undefined); invalid = true; continue; }
      matrix = world;
      const frame: IllustrationObjectWorldFrame = { matrix: world, parentMatrix, toLocal: (point) => {
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || world.a * world.d - world.b * world.c === 0) return undefined;
        try { const localPoint = matrixToLocal(world, point); return Number.isFinite(localPoint.x) && Number.isFinite(localPoint.y) ? localPoint : undefined; }
        catch { return undefined; }
      } };
      frames.set(source.id, frame);
    }
    return frames.get(object.id);
  };
}

function objectWorldFrameBounds(object: IllustrationObject, matrix: IllustrationAffineMatrix) {
  const local = approximateLocalObjectBounds(object);
  const corners = [{ x: local.x, y: local.y }, { x: local.x + local.width, y: local.y }, { x: local.x + local.width, y: local.y + local.height }, { x: local.x, y: local.y + local.height }]
    .map(point => ({ x: matrix.a * point.x + matrix.c * point.y + matrix.e, y: matrix.b * point.x + matrix.d * point.y + matrix.f }));
  const left = Math.min(...corners.map(point => point.x)), right = Math.max(...corners.map(point => point.x));
  const top = Math.min(...corners.map(point => point.y)), bottom = Math.max(...corners.map(point => point.y));
  return { x: left, y: top, width: Math.max(0.001, right - left), height: Math.max(0.001, bottom - top) };
}

function invertibleObjectMatrix(object: IllustrationObject): DOMMatrix2DInit | undefined {
  const value = objectMatrix(object);
  const determinant = value.a! * value.d! - value.b! * value.c!;
  return Number.isFinite(determinant) && determinant !== 0 ? value : undefined;
}

/** Canonical scene order, traversed from the last painted leaf back to its group. */
function illustrationSceneHitOrder(document: IllustrationDocument): IllustrationObject[] {
  type Entry = { kind: 'layer'; id: string; parentId?: string } | { kind: 'object'; id: string; layerId: string; emit?: boolean };
  const children = new Set(Object.values(document.objects).flatMap(object => object.type === 'group' ? object.childIds : []));
  const stack: Entry[] = document.layerIds.map(id => ({ kind: 'layer', id }));
  const seenLayers = new Set<string>(), seenObjects = new Set<string>(), ordered: IllustrationObject[] = [];
  while (stack.length) {
    const entry = stack.pop()!;
    if (entry.kind === 'layer') {
      if (seenLayers.has(entry.id) || !Object.hasOwn(document.layers, entry.id)) continue;
      const layer = document.layers[entry.id];
      if (layer.id !== entry.id || layer.parentId !== entry.parentId || !layer.visible || layer.locked) continue;
      seenLayers.add(entry.id);
      if (layer.type === 'group') {
        for (const id of layer.childIds) stack.push({ kind: 'layer', id, parentId: layer.id });
      } else if (layer.type === 'vector') {
        for (const id of layer.objectIds) if (!children.has(id)) stack.push({ kind: 'object', id, layerId: layer.id });
      }
      continue;
    }
    if (!Object.hasOwn(document.objects, entry.id)) continue;
    const object = document.objects[entry.id];
    if (object.id !== entry.id || object.layerId !== entry.layerId) continue;
    if (entry.emit) { ordered.push(object); continue; }
    if (seenObjects.has(entry.id)) continue;
    seenObjects.add(entry.id);
    if (object.type === 'group') {
      stack.push({ ...entry, emit: true });
      for (const id of object.childIds) stack.push({ kind: 'object', id, layerId: entry.layerId });
    } else ordered.push(object);
  }
  return ordered;
}

/**
 * Returns topmost-first click hits. Supported painted geometry is authoritative:
 * an exact miss does not degrade to its rectangular bounds. Bounds remain the
 * deliberate fallback for groups, malformed paths, non-invertible transforms,
 * paintless objects, and a temporarily unavailable Canvas hit-test context.
 */
export function hitTestAll(document: IllustrationDocument, point: PointSample, context?: CanvasRenderingContext2D, viewScale = 1, timeMs?: number): IllustrationObject[] {
  const frames = createIllustrationObjectWorldFrames(document, timeMs, { allowSingularBounds: true });
  return illustrationSceneHitOrder(document).filter((object) => {
    if (!object.visible || object.locked) return false;
    const frame = frames(object);
    if (!frame) return false;
    const parent = frame.parentMatrix, rootFrame = timeMs === undefined && parent.a === 1 && parent.b === 0 && parent.c === 0 && parent.d === 1 && parent.e === 0 && parent.f === 0;
    const bounds = rootFrame ? objectWorldBounds(object) : objectWorldFrameBounds(object, frame.matrix); const tolerance = 8 / Math.max(0.05, viewScale);
    const boundsHit = () => point.x >= bounds.x - tolerance && point.y >= bounds.y - tolerance && point.x <= bounds.x + bounds.width + tolerance && point.y <= bounds.y + bounds.height + tolerance;
    let localPath: Path2D | undefined;
    try { localPath = localObjectPath(object, true); } catch { return boundsHit(); }
    if (!context || !localPath) return boundsHit();
    const fillRule = object.type === 'path' ? object.fillRule : 'nonzero';
    const hasFill = object.type === 'vector-stroke' || object.type === 'text' || object.type === 'image'
      || ((object.type === 'shape' || object.type === 'path') && object.fill.kind !== 'none');
    const hasStroke = (object.type === 'shape' || object.type === 'path') && object.stroke.paint.kind !== 'none' && object.stroke.width > 0;
    if (!hasFill && !hasStroke) return boundsHit();
    try {
      let local: { x: number; y: number } | undefined;
      if (rootFrame) { const matrix = invertibleObjectMatrix(object); if (matrix) local = matrixToLocal(matrix, point); }
      else local = frame.toLocal(point);
      if (!local) return boundsHit();
      const scale = rootFrame ? Math.max(Math.abs(object.transform.scaleX), Math.abs(object.transform.scaleY), 0.05) : Math.max(Math.hypot(frame.matrix.a, frame.matrix.b), Math.hypot(frame.matrix.c, frame.matrix.d), 0.05);
      const localTolerance = 8 / Math.max(0.05, viewScale * scale);
      context.save();
      try {
        context.setTransform(1, 0, 0, 1, 0, 0);
        if (hasFill && context.isPointInPath(localPath, local.x, local.y, fillRule)) return true;
        if (hasFill) {
          context.lineWidth = localTolerance * 2;
          context.lineCap = 'round'; context.lineJoin = 'round'; context.setLineDash([]);
          if (context.isPointInStroke(localPath, local.x, local.y)) return true;
        }
        if (hasStroke) {
          context.lineWidth = object.stroke.width + localTolerance * 2;
          context.lineCap = object.stroke.lineCap; context.lineJoin = object.stroke.lineJoin; context.setLineDash(object.stroke.dash);
          context.miterLimit = CANVAS_STROKE_MITER_LIMIT;
          if (context.isPointInStroke(localPath, local.x, local.y)) return true;
        }
        return false;
      } finally { context.restore(); }
    } catch { return boundsHit(); }
  });
}
