import { deletePixelAnimationTag, upsertPixelAnimationTag, type AnimationTag, type CanvasOperation, type PixelSprite } from '@aidraw/core';

function sameTag(left: AnimationTag, right: AnimationTag): boolean {
  return left.id === right.id && left.name === right.name && left.fromFrameId === right.fromFrameId && left.toFrameId === right.toFrameId && left.direction === right.direction && left.color === right.color;
}

export function animationTagDraftConflict(sprite: PixelSprite, observed: AnimationTag | undefined, editingId: string | undefined): string | undefined {
  if (!editingId) return undefined;
  const current = sprite.tags.find((tag) => tag.id === editingId);
  if (!observed || !current || !sameTag(current, observed)) return 'That animation tag changed while its editor was open. Close and reopen it before saving or deleting.';
  return undefined;
}

export function planAnimationTagEdit(sprite: PixelSprite, tag: AnimationTag, observed?: AnimationTag): CanvasOperation | undefined {
  if (observed && observed.id !== tag.id) throw new Error('The animation tag target changed. Reopen its editor.');
  const conflict = animationTagDraftConflict(sprite, observed, observed?.id);
  if (conflict) throw new Error(conflict);
  if (!observed && sprite.tags.some((entry) => entry.id === tag.id)) throw new Error('That animation tag ID is already in use. Reopen the new-tag editor.');
  const next = upsertPixelAnimationTag(sprite, tag);
  if (observed && sameTag(observed, next.tags.find((entry) => entry.id === tag.id)!)) return undefined;
  return { kind: 'pixel.asset.replace', asset: next, expectedRevision: sprite.revision };
}

export function planAnimationTagDelete(sprite: PixelSprite, observed: AnimationTag): CanvasOperation {
  const conflict = animationTagDraftConflict(sprite, observed, observed.id);
  if (conflict) throw new Error(conflict);
  return { kind: 'pixel.asset.replace', asset: deletePixelAnimationTag(sprite, observed.id), expectedRevision: sprite.revision };
}
