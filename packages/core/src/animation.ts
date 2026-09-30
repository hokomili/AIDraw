import { createId as defaultCreateId } from './ids';
import { assertAcyclicReferences } from './reference-graph';
import type {
  AnimationTag,
  Id,
  IllustrationAnimation,
  IllustrationDocument,
  IllustrationKeyframe,
  IllustrationObject,
  PaletteEntry,
  PixelCel,
  PixelFrame,
  PixelSprite,
  Transform,
} from './model';

export function defaultIllustrationAnimation(): IllustrationAnimation {
  return { durationMs: 2_000, framesPerSecond: 12, playback: 'loop', keyframeIds: [], keyframes: {} };
}

function lerp(from: number, to: number, progress: number): number { return from + (to - from) * progress; }

function lerpAngle(from: number, to: number, progress: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  return from + delta * progress;
}

function ease(progress: number, easing: IllustrationKeyframe['easing']): number {
  if (easing === 'hold') return progress >= 1 ? 1 : 0;
  if (easing === 'ease-in-out') return progress * progress * (3 - 2 * progress);
  return progress;
}

function interpolateTransform(from: Transform, to: Transform, progress: number): Transform {
  return {
    x: lerp(from.x, to.x, progress), y: lerp(from.y, to.y, progress),
    scaleX: lerp(from.scaleX, to.scaleX, progress), scaleY: lerp(from.scaleY, to.scaleY, progress),
    rotation: lerpAngle(from.rotation, to.rotation, progress),
    skewX: lerp(from.skewX, to.skewX, progress), skewY: lerp(from.skewY, to.skewY, progress),
  };
}

export function illustrationKeyframesForObject(document: IllustrationDocument, objectId: Id): IllustrationKeyframe[] {
  return document.animation.keyframeIds
    .map((id) => document.animation.keyframes[id])
    .filter((keyframe): keyframe is IllustrationKeyframe => Boolean(keyframe) && keyframe.objectId === objectId)
    .sort((left, right) => left.timeMs - right.timeMs || left.id.localeCompare(right.id));
}

/** Resolve a direct, clamped timeline time into a complete object pose. */
export function illustrationObjectAtTime(document: IllustrationDocument, object: IllustrationObject, timeMs: number): IllustrationObject {
  const frames = illustrationKeyframesForObject(document, object.id);
  if (!frames.length) return object;
  const time = Math.max(0, Math.min(document.animation.durationMs, Number.isFinite(timeMs) ? timeMs : 0));
  const afterIndex = frames.findIndex((frame) => frame.timeMs >= time);
  if (afterIndex === 0) return { ...object, transform: structuredClone(frames[0].transform), opacity: frames[0].opacity, visible: frames[0].visible };
  if (afterIndex < 0) { const last = frames.at(-1)!; return { ...object, transform: structuredClone(last.transform), opacity: last.opacity, visible: last.visible }; }
  const before = frames[afterIndex - 1]; const after = frames[afterIndex];
  const span = Math.max(1, after.timeMs - before.timeMs); const progress = ease((time - before.timeMs) / span, before.easing);
  return {
    ...object,
    transform: interpolateTransform(before.transform, after.transform, progress),
    opacity: lerp(before.opacity, after.opacity, progress),
    visible: progress >= 1 ? after.visible : before.visible,
  };
}

/** Return a render-only clone; the canonical object revisions remain untouched. */
export function illustrationAtTime(document: IllustrationDocument, timeMs: number): IllustrationDocument {
  const resolved = structuredClone(document);
  for (const [id, object] of Object.entries(document.objects)) resolved.objects[id] = illustrationObjectAtTime(document, object, timeMs);
  return resolved;
}

export function illustrationPlaybackTime(animation: IllustrationAnimation, elapsedMs: number): number {
  const duration = Math.max(1, animation.durationMs); const elapsed = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
  if (animation.playback === 'once') return Math.min(duration, elapsed);
  if (animation.playback === 'loop') return elapsed % duration;
  const phase = elapsed % (duration * 2);
  return phase <= duration ? phase : duration * 2 - phase;
}

export interface IllustrationAnimationSample { timeMs: number; delayMs: number }

export function illustrationAnimationSamples(animation: IllustrationAnimation, maxFrames = 10_000): IllustrationAnimationSample[] {
  const periodMs = animation.durationMs * (animation.playback === 'ping-pong' ? 2 : 1);
  let count = Math.max(1, Math.ceil(periodMs * animation.framesPerSecond / 1_000));
  const elapsedAt = (index: number) => index * 1_000 / animation.framesPerSecond;
  // Round boundaries, not independent durations, so integer encoder delays
  // retain the complete period. Omit a tail that rounds to zero milliseconds.
  if (count > 1 && Math.round(elapsedAt(count - 1)) >= periodMs) count -= 1;
  if (count > maxFrames) throw new Error(`Illustration animation would render ${count} frames; the limit is ${maxFrames}.`);
  return Array.from({ length: count }, (_, index) => ({
    timeMs: illustrationPlaybackTime(animation, elapsedAt(index)),
    delayMs: Math.min(periodMs, Math.round(elapsedAt(index + 1))) - Math.round(elapsedAt(index)),
  }));
}

export interface PixelAnimationEntityContext {
  actorId: Id;
  timestamp: string;
  createId?: (prefix: string) => Id;
}

export interface DuplicatedPixelFrame {
  paletteOverride?: PaletteEntry[];
  frame: PixelFrame;
  cels: PixelCel[];
  index: number;
}

const MAX_GENERATED_PIXEL_NAME_LENGTH = 200;

function truncatePixelName(name: string, length: number): string {
  if (name.length <= length) return name;
  const last = name.charCodeAt(length - 1);
  return name.slice(0, last >= 0xd800 && last <= 0xdbff ? length - 1 : length);
}

/** Fit both source labels in a generated cel name without changing authored names. */
export function pixelCelName(layerName: string, frameName: string): string {
  const separator = ' · '; const budget = MAX_GENERATED_PIXEL_NAME_LENGTH - separator.length;
  const layerBudget = Math.max(Math.floor(budget / 2), budget - frameName.length);
  const layer = truncatePixelName(layerName, layerBudget);
  return layer + separator + truncatePixelName(frameName, budget - layer.length);
}

export function pixelRawCelForFrame(sprite: PixelSprite, layerId: Id, frameId: Id): PixelCel | undefined {
  return Object.values(sprite.cels).find((cel) => cel.layerId === layerId && cel.frameId === frameId);
}

export function resolvePixelCel(sprite: PixelSprite, celId: Id): PixelCel | undefined {
  let cel = Object.hasOwn(sprite.cels, celId) ? sprite.cels[celId] : undefined;
  const visited = new Set<Id>();
  while (cel?.linkedToCelId) {
    if (visited.has(cel.id)) return undefined;
    visited.add(cel.id);
    cel = Object.hasOwn(sprite.cels, cel.linkedToCelId) ? sprite.cels[cel.linkedToCelId] : undefined;
  }
  return cel;
}

/** Preserve surviving exposures before removing any of their linked cel targets. */
export function materializePixelCelDependents(sprite: PixelSprite, removedCelIds: ReadonlySet<Id>, timestamp: string): void {
  const materialized: { cel: PixelCel; chunks: PixelCel['chunks'] }[] = [];
  for (const cel of Object.values(sprite.cels)) {
    if (removedCelIds.has(cel.id) || !cel.linkedToCelId) continue;
    let resolved: PixelCel | undefined = cel;
    let dependsOnRemovedCel = false;
    const visited = new Set<Id>();
    while (resolved?.linkedToCelId) {
      if (visited.has(resolved.id)) throw new Error(`Cel ${cel.id} has a cyclic or missing link`);
      visited.add(resolved.id);
      const targetId: Id = resolved.linkedToCelId;
      if (removedCelIds.has(targetId)) dependsOnRemovedCel = true;
      resolved = Object.hasOwn(sprite.cels, targetId) ? sprite.cels[targetId] : undefined;
    }
    if (!resolved) throw new Error(`Cel ${cel.id} has a cyclic or missing link`);
    if (dependsOnRemovedCel) materialized.push({ cel, chunks: structuredClone(resolved.chunks) });
  }
  // Resolve the whole original graph before changing links or publishing any pixels.
  for (const { cel, chunks } of materialized) {
    cel.chunks = chunks;
    delete cel.linkedToCelId;
    cel.revision += 1;
    cel.updatedAt = timestamp;
  }
}

export function pixelCelForFrame(sprite: PixelSprite, layerId: Id, frameId: Id): PixelCel | undefined {
  const cel = pixelRawCelForFrame(sprite, layerId, frameId);
  return cel ? resolvePixelCel(sprite, cel.id) : undefined;
}

export function duplicatePixelFrame(sprite: PixelSprite, frameId: Id, context: PixelAnimationEntityContext): DuplicatedPixelFrame {
  const sourceFrame = Object.hasOwn(sprite.frames, frameId) ? sprite.frames[frameId] : undefined;
  if (!sourceFrame) throw new Error(`Frame ${frameId} does not exist.`);
  const sourceIndex = sprite.frameIds.indexOf(frameId);
  if (sourceIndex < 0) throw new Error(`Frame ${frameId} is not ordered in the sprite.`);
  const makeId = context.createId ?? defaultCreateId;
  const newFrameId = makeId('frame');
  const frame: PixelFrame = {
    ...structuredClone(sourceFrame),
    id: newFrameId,
    revision: 0,
    name: `${truncatePixelName(sourceFrame.name, MAX_GENERATED_PIXEL_NAME_LENGTH - ' copy'.length)} copy`,
    createdAt: context.timestamp,
    updatedAt: context.timestamp,
    createdBy: context.actorId,
  };
  const cels = Object.values(sprite.layers)
    .filter((layer) => layer.type === 'pixel')
    .map((layer) => {
      const source = pixelCelForFrame(sprite, layer.id, frameId);
      return {
        id: makeId('cel'),
        revision: 0,
        name: pixelCelName(layer.name, frame.name),
        createdAt: context.timestamp,
        updatedAt: context.timestamp,
        createdBy: context.actorId,
        layerId: layer.id,
        frameId: newFrameId,
        chunks: structuredClone(source?.chunks ?? {}),
      } satisfies PixelCel;
    });
  const paletteOverride = pixelFramePaletteOverride(sprite, frameId);
  return { frame, cels, index: sourceIndex + 1, ...(paletteOverride ? { paletteOverride: structuredClone(paletteOverride) } : {}) };
}

export function movePixelFrameTimeline(sprite: Pick<PixelSprite, 'frameIds' | 'tags'>, frameId: Id, direction: -1 | 1): Pick<PixelSprite, 'frameIds' | 'tags'> {
  if (direction !== -1 && direction !== 1) throw new Error('A frame move must be one step left or right.');
  const index = sprite.frameIds.indexOf(frameId);
  const target = index + direction;
  if (index < 0) throw new Error(`Frame ${frameId} does not exist.`);
  if (target < 0 || target >= sprite.frameIds.length) throw new Error('The frame is already at that edge of the timeline.');
  const frameIds = [...sprite.frameIds];
  [frameIds[index], frameIds[target]] = [frameIds[target], frameIds[index]];
  const positions = new Map(frameIds.map((id, position) => [id, position]));
  const tags = sprite.tags.map((tag) => (positions.get(tag.fromFrameId) ?? -1) <= (positions.get(tag.toFrameId) ?? -1)
    ? tag
    : { ...tag, fromFrameId: tag.toFrameId, toFrameId: tag.fromFrameId });
  return { frameIds, tags };
}

export function reorderPixelFrame(sprite: PixelSprite, frameId: Id, direction: -1 | 1): PixelSprite {
  const timeline = movePixelFrameTimeline(sprite, frameId, direction);
  const next = structuredClone(sprite);
  next.frameIds = timeline.frameIds; next.tags = structuredClone(timeline.tags);
  return next;
}

export function setPixelFrameCelsLinked(sprite: PixelSprite, frameId: Id, linked: boolean): PixelSprite {
  const frameIndex = sprite.frameIds.indexOf(frameId);
  if (frameIndex < 0) throw new Error(`Frame ${frameId} does not exist.`);
  if (linked && frameIndex === 0) throw new Error('The first frame has no previous cels to link.');
  const rawCels = Object.values(sprite.cels).filter((cel) => cel.frameId === frameId);
  const next = structuredClone(sprite);
  const previousFrameId = sprite.frameIds[frameIndex - 1];
  for (const raw of rawCels) {
    const cel = next.cels[raw.id];
    if (linked) {
      const source = pixelCelForFrame(sprite, raw.layerId, previousFrameId);
      if (!source) throw new Error(`Previous frame has no cel for layer ${raw.layerId}.`);
      cel.linkedToCelId = source.id;
      cel.chunks = {};
    } else {
      const resolved = resolvePixelCel(sprite, raw.id);
      if (!resolved) throw new Error(`Cel ${raw.id} has a cyclic or missing link.`);
      cel.chunks = structuredClone(resolved.chunks);
      delete cel.linkedToCelId;
    }
  }
  if (linked) assertAcyclicReferences(next.cels, (cel) => cel.linkedToCelId ? [cel.linkedToCelId] : [], 'Linking these frame cels would create a cycle. Unlink the previous exposures first.');
  return next;
}

export function setPixelCelLinked(sprite: PixelSprite, layerId: Id, frameId: Id, linked: boolean): PixelSprite {
  const layer = sprite.layers[layerId];
  if (!layer || layer.type !== 'pixel') throw new Error(`Pixel layer ${layerId} does not exist.`);
  const frameIndex = sprite.frameIds.indexOf(frameId);
  if (frameIndex < 0) throw new Error(`Frame ${frameId} does not exist.`);
  if (linked && frameIndex === 0) throw new Error('The first frame has no previous cel to link.');
  const raw = pixelRawCelForFrame(sprite, layerId, frameId);
  if (!raw) throw new Error(`Frame ${frameId} has no cel for layer ${layerId}.`);
  const next = structuredClone(sprite);
  const cel = next.cels[raw.id];
  if (linked) {
    const source = pixelCelForFrame(sprite, layerId, sprite.frameIds[frameIndex - 1]);
    if (!source) throw new Error(`Previous frame has no resolvable cel for layer ${layerId}.`);
    if (source.id === raw.id) throw new Error('The previous exposure already depends on this cel. Unlink the previous exposure first.');
    cel.linkedToCelId = source.id;
    cel.chunks = {};
  } else {
    const resolved = resolvePixelCel(sprite, raw.id);
    if (!resolved) throw new Error(`Cel ${raw.id} has a cyclic or missing link.`);
    cel.chunks = structuredClone(resolved.chunks);
    delete cel.linkedToCelId;
  }
  return next;
}

export function upsertPixelAnimationTag(sprite: PixelSprite, tag: AnimationTag): PixelSprite {
  const fromIndex = sprite.frameIds.indexOf(tag.fromFrameId);
  const toIndex = sprite.frameIds.indexOf(tag.toFrameId);
  if (!tag.id || !tag.name.trim()) throw new Error('Animation tags require an id and name.');
  if (fromIndex < 0 || toIndex < fromIndex) throw new Error('The animation tag range is invalid.');
  if (!/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(tag.color)) throw new Error('Animation tag colors must be hex RGB or RGBA values.');
  const next = structuredClone(sprite);
  const normalized = { ...structuredClone(tag), name: tag.name.trim() };
  const index = next.tags.findIndex((entry) => entry.id === tag.id);
  if (index >= 0) next.tags[index] = normalized;
  else next.tags.push(normalized);
  return next;
}

export function deletePixelAnimationTag(sprite: PixelSprite, tagId: Id): PixelSprite {
  if (!sprite.tags.some((tag) => tag.id === tagId)) throw new Error(`Animation tag ${tagId} does not exist.`);
  const next = structuredClone(sprite);
  next.tags = next.tags.filter((tag) => tag.id !== tagId);
  return next;
}

/** Validate one tag delta and plan its metadata without copying sprite artwork. */
export function planPixelAnimationTagReplacement(sprite: PixelSprite, tagId: Id, tag?: AnimationTag, index?: number): {
  tags: AnimationTag[];
  previous?: AnimationTag;
  previousIndex?: number;
} {
  if (typeof tagId !== 'string' || !tagId) throw new Error('Animation tags require an id.');
  const currentIndex = sprite.tags.findIndex((entry) => entry.id === tagId);
  const previous = currentIndex < 0 ? undefined : structuredClone(sprite.tags[currentIndex]);
  if (tag === undefined) {
    if (index !== undefined) throw new Error('A tag insertion index requires tag metadata.');
    if (!previous) throw new Error(`Animation tag ${tagId} does not exist.`);
    return { tags: sprite.tags.filter((entry) => entry.id !== tagId).map((entry) => structuredClone(entry)), previous, previousIndex: currentIndex };
  }
  const keys = ['id', 'name', 'fromFrameId', 'toFrameId', 'direction', 'color'];
  if (!tag || typeof tag !== 'object' || Array.isArray(tag) || Object.keys(tag).length !== keys.length || Object.keys(tag).some((key) => !keys.includes(key))) throw new Error('Invalid animation tag metadata.');
  if (tag.id !== tagId || typeof tag.name !== 'string' || !tag.name.trim() || tag.name.trim().length > 200) throw new Error('Animation tags require a matching id and a name from 1 through 200 characters.');
  if (!['forward', 'reverse', 'ping-pong'].includes(tag.direction)) throw new Error('Invalid animation tag direction.');
  if (typeof tag.color !== 'string' || !/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(tag.color)) throw new Error('Animation tag colors must be hex RGB or RGBA values.');
  const fromIndex = sprite.frameIds.indexOf(tag.fromFrameId); const toIndex = sprite.frameIds.indexOf(tag.toFrameId);
  if (fromIndex < 0 || toIndex < fromIndex || !Object.hasOwn(sprite.frames, tag.fromFrameId) || !Object.hasOwn(sprite.frames, tag.toFrameId)) throw new Error('The animation tag range is invalid.');
  if (index !== undefined && (!Number.isInteger(index) || index < 0 || index >= 10_000 || index > sprite.tags.length)) throw new Error('Invalid animation tag insertion index.');
  if (currentIndex >= 0 && index !== undefined && index !== currentIndex) throw new Error('An existing tag retains its authored position.');
  if (currentIndex < 0 && sprite.tags.length >= 10_000) throw new Error('Sprites support at most 10,000 animation tags.');
  const tags = structuredClone(sprite.tags); const normalized = { ...structuredClone(tag), name: tag.name.trim() };
  if (currentIndex >= 0) tags[currentIndex] = normalized;
  else tags.splice(index ?? tags.length, 0, normalized);
  return { tags, previous, previousIndex: currentIndex < 0 ? undefined : currentIndex };
}

export interface PixelAnimationTagSpan {
  tag: AnimationTag;
  /** Stable zero-based position in the sprite's authored tag order. */
  order: number;
  fromIndex: number;
  toIndex: number;
  frameCount: number;
}

function pixelAnimationTagSpan(sprite: PixelSprite, tag: AnimationTag, order: number, frameIndexes?: ReadonlyMap<Id, number>): PixelAnimationTagSpan {
  const fromIndex = frameIndexes?.get(tag.fromFrameId) ?? sprite.frameIds.indexOf(tag.fromFrameId);
  const toIndex = frameIndexes?.get(tag.toFrameId) ?? sprite.frameIds.indexOf(tag.toFrameId);
  if (fromIndex < 0 || toIndex < fromIndex) throw new Error(`Animation tag ${tag.id} has an invalid frame range.`);
  return { tag, order, fromIndex, toIndex, frameCount: toIndex - fromIndex + 1 };
}

/** Resolve every independent tag range without merging, nesting, or assigning priority. */
export function pixelAnimationTagSpans(sprite: PixelSprite): PixelAnimationTagSpan[] {
  const frameIndexes = new Map(sprite.frameIds.map((frameId, index) => [frameId, index]));
  return sprite.tags.map((tag, order) => pixelAnimationTagSpan(sprite, tag, order, frameIndexes));
}

/** Return all independent tags containing one exact frame in stable authored order. */
export function pixelAnimationTagsForFrame(sprite: PixelSprite, frameId: Id): PixelAnimationTagSpan[] {
  const frameIndex = sprite.frameIds.indexOf(frameId);
  if (frameIndex < 0) throw new Error(`Frame ${frameId} does not exist.`);
  return pixelAnimationTagSpans(sprite).filter((span) => frameIndex >= span.fromIndex && frameIndex <= span.toIndex);
}

/** Optional overrides must be authored own entries, never inherited object keys. */
export function pixelFramePaletteOverride(sprite: PixelSprite, frameId: Id): PaletteEntry[] | undefined {
  const overrides = sprite.paletteOverrides;
  return overrides && Object.hasOwn(overrides, frameId) ? overrides[frameId] : undefined;
}

export function setPixelFramePaletteOverride(sprite: PixelSprite, frameId: Id, palette?: PaletteEntry[]): PixelSprite {
  if (!Object.hasOwn(sprite.frames, frameId)) throw new Error(`Frame ${frameId} does not exist.`);
  if (palette && (palette.length < 1 || palette.length > 256)) throw new Error('A frame palette override must contain 1–256 entries.');
  const next = structuredClone(sprite);
  if (palette) next.paletteOverrides[frameId] = structuredClone(palette);
  else delete next.paletteOverrides[frameId];
  return next;
}

export function pixelAnimationFrames(sprite: PixelSprite, tagId?: Id): Id[] {
  const tag = tagId ? sprite.tags.find((entry) => entry.id === tagId) : undefined;
  if (!tagId) return [...sprite.frameIds];
  if (!tag) throw new Error(`Animation tag ${tagId} does not exist.`);
  const span = pixelAnimationTagSpan(sprite, tag, sprite.tags.indexOf(tag));
  return sprite.frameIds.slice(span.fromIndex, span.toIndex + 1);
}

export function pixelAnimationSequence(sprite: PixelSprite, tagId?: Id): Id[] {
  const frames = pixelAnimationFrames(sprite, tagId); if (!tagId) return frames;
  const tag = sprite.tags.find((entry) => entry.id === tagId)!;
  if (tag.direction === 'reverse') return [...frames].reverse();
  if (tag.direction === 'ping-pong' && frames.length > 2) return [...frames, ...frames.slice(1, -1).reverse()];
  return frames;
}
