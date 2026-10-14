import {
  HUMAN_ACTOR, createId, generatedEntityName, illustrationKeyframesForObject,
  illustrationObjectAtTime, nowIso, type CanvasOperation, type IllustrationDocument,
  type IllustrationLayer, type IllustrationObject, type Transform,
} from '@aidraw/core';
import { animationTimeLabel } from './animation-time-label';

interface LinearMatrix { a: number; b: number; c: number; d: number }
function linearMatrix(transform: Transform): LinearMatrix {
  const angle = transform.rotation * Math.PI / 180, cosine = Math.cos(angle), sine = Math.sin(angle);
  const skewX = Math.tan(transform.skewX * Math.PI / 180), skewY = Math.tan(transform.skewY * Math.PI / 180);
  return { a: cosine * transform.scaleX - sine * skewY, b: sine * transform.scaleX + cosine * skewY,
    c: cosine * skewX - sine * transform.scaleY, d: sine * skewX + cosine * transform.scaleY };
}
function multiply(left: LinearMatrix, right: LinearMatrix): LinearMatrix {
  return { a: left.a * right.a + left.c * right.b, b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d, d: left.b * right.c + left.d * right.d };
}

export interface IllustrationSelectionNudge {
  operations: CanvasOperation[];
  objectIds: string[];
  label: string;
  timeMs?: number;
}

/** One world-space move; selected groups own their selected descendants. */
export function planIllustrationSelectionNudge(
  document: IllustrationDocument,
  selectedIds: readonly string[],
  offset: Readonly<{ x: number; y: number }>,
  animationTimeMs?: number,
): IllustrationSelectionNudge {
  const selected = new Set(selectedIds);
  if (!selected.size) throw new Error('Select an illustration object before moving it.');
  if (selected.size > 256) throw new Error('Move at most 256 selected objects at once.');
  if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y) || (!offset.x && !offset.y)) throw new Error('Choose a finite, nonzero move.');
  if (animationTimeMs !== undefined && !Number.isFinite(animationTimeMs)) throw new Error('Choose a finite animation time before moving an object.');
  const timeMs = animationTimeMs === undefined ? undefined : Math.round(Math.max(0, Math.min(document.animation.durationMs, animationTimeMs)));
  const object = (id: string) => Object.hasOwn(document.objects, id) ? document.objects[id] : undefined;
  const parentByChild = new Map<string, string>(), ambiguous = new Set<string>();
  for (const candidate of Object.values(document.objects)) {
    if (candidate.type !== 'group') continue;
    for (const child of candidate.childIds) {
      if (parentByChild.has(child)) ambiguous.add(child);
      else parentByChild.set(child, candidate.id);
    }
  }
  const poses = new Map<string, IllustrationObject>();
  const pose = (source: IllustrationObject) => {
    let value = poses.get(source.id);
    if (!value) {
      value = timeMs === undefined ? source : illustrationObjectAtTime(document, source, timeMs);
      poses.set(source.id, value);
    }
    return value;
  };
  const chains = new Map<string, IllustrationObject[]>();
  const editableChain = (id: string): IllustrationObject[] => {
    const cached = chains.get(id); if (cached) return cached;
    const source = object(id);
    if (!source || source.locked || !pose(source).visible) throw new Error('Move only visible, unlocked illustration objects.');
    const chain: IllustrationObject[] = [], seen = new Set([id]);
    let childId = id;
    for (;;) {
      if (ambiguous.has(childId)) throw new Error('The selected object has ambiguous group membership.');
      const parentId = parentByChild.get(childId); if (!parentId) break;
      const parent = object(parentId);
      if (!parent || parent.type !== 'group' || parent.layerId !== source.layerId || seen.has(parentId)) throw new Error('The selected object has invalid group membership.');
      if (parent.locked || !pose(parent).visible) throw new Error('The selected object belongs to a hidden or locked group.');
      seen.add(parentId); chain.push(parent); childId = parentId;
    }
    let layer: IllustrationLayer | undefined = Object.hasOwn(document.layers, source.layerId) ? document.layers[source.layerId] : undefined;
    if (layer?.type !== 'vector' || !layer.objectIds.includes(childId)) throw new Error('The selected object is no longer in a vector layer.');
    const visitedLayers = new Set<string>();
    for (;;) {
      if (!layer || visitedLayers.has(layer.id) || !layer.visible || layer.locked) throw new Error('The selected object belongs to a hidden, locked or invalid layer.');
      visitedLayers.add(layer.id);
      if (!layer.parentId) {
        if (!document.layerIds.includes(layer.id)) throw new Error('The selected layer is no longer in the document.');
        break;
      }
      const parent: IllustrationLayer | undefined = Object.hasOwn(document.layers, layer.parentId) ? document.layers[layer.parentId] : undefined;
      if (parent?.type !== 'group' || !parent.childIds.includes(layer.id)) throw new Error('The selected layer has invalid group membership.');
      layer = parent;
    }
    chains.set(id, chain); return chain;
  };
  for (const id of selected) editableChain(id);
  const objectIds = [...selected].filter(id => !editableChain(id).some(parent => selected.has(parent.id)));
  const timestamp = nowIso();
  const operations = objectIds.map((id): CanvasOperation => {
    const source = object(id)!, displayed = pose(source);
    let parentMatrix: LinearMatrix = { a: 1, b: 0, c: 0, d: 1 };
    for (const parent of [...editableChain(id)].reverse()) parentMatrix = multiply(parentMatrix, linearMatrix(pose(parent).transform));
    const determinant = parentMatrix.a * parentMatrix.d - parentMatrix.b * parentMatrix.c;
    if (!Number.isFinite(determinant) || determinant === 0) throw new Error('The selected parent transform cannot be moved safely in canvas coordinates.');
    const x = displayed.transform.x + (parentMatrix.d * offset.x - parentMatrix.c * offset.y) / determinant;
    const y = displayed.transform.y + (parentMatrix.a * offset.y - parentMatrix.b * offset.x) / determinant;
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('The requested move exceeds finite canvas coordinates.');
    const transform = { ...displayed.transform, x, y };
    if (timeMs === undefined) return { kind: 'illustration.object.replace', object: { ...structuredClone(source), transform }, expectedRevision: source.revision };
    const existing = illustrationKeyframesForObject(document, id).find(frame => frame.timeMs === timeMs);
    return { kind: 'illustration.animation.keyframe.upsert', keyframe: {
      id: existing?.id ?? createId('keyframe'), revision: existing?.revision ?? 0,
      name: existing?.name ?? generatedEntityName(source.name, { suffix: ' · ' + animationTimeLabel(timeMs) }),
      createdAt: existing?.createdAt ?? timestamp, updatedAt: timestamp, createdBy: existing?.createdBy ?? HUMAN_ACTOR.id,
      objectId: id, timeMs, transform, opacity: displayed.opacity, visible: displayed.visible, easing: existing?.easing ?? 'ease-in-out',
    }, expectedRevision: existing?.revision };
  });
  return { operations, objectIds, label: 'Move ' + (objectIds.length === 1 ? 'object' : objectIds.length + ' objects') + (timeMs === undefined ? '' : ' at ' + timeMs + ' ms'), ...(timeMs === undefined ? {} : { timeMs }) };
}
