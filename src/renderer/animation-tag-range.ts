type FrameRange = { fromFrameId: string; toFrameId: string };

export interface AnimationTagRangeDraft { frameIds: string[]; from: string; to: string }

export function createAnimationTagRangeDraft(frameIds: string[], tag: FrameRange): AnimationTagRangeDraft {
  return { frameIds: [...frameIds], from: frameNumber(frameIds, tag.fromFrameId), to: frameNumber(frameIds, tag.toFrameId) };
}

function frameNumber(frameIds: string[], id: string): string {
  const index = frameIds.indexOf(id); return index < 0 ? '' : String(index + 1);
}

function frameIndex(text: string, count: number): number {
  const value = text.trim(); const number = Number(value);
  return /^\d+$/u.test(value) && Number.isSafeInteger(number) && number >= 1 && number <= count ? number - 1 : -1;
}

export function animationTagRangeView(frameIds: string[], tag: FrameRange, draft?: AnimationTagRangeDraft) {
  const from = draft?.from ?? frameNumber(frameIds, tag.fromFrameId);
  const to = draft?.to ?? frameNumber(frameIds, tag.toFrameId);
  const stale = Boolean(draft && (draft.frameIds.length !== frameIds.length || draft.frameIds.some((id, index) => id !== frameIds[index])));
  const fromIndex = frameIndex(from, frameIds.length); const toIndex = frameIndex(to, frameIds.length);
  const error = stale ? 'Frame order changed. Reset the frame range before saving.'
    : fromIndex < 0 || toIndex < 0 ? `Enter whole frame numbers from 1 to ${frameIds.length}.`
      : toIndex < fromIndex ? 'The end frame must be at or after the start frame.' : undefined;
  return { from, to, fromIndex, toIndex, stale, error };
}

export function resolveAnimationTagRange(frameIds: string[], tag: FrameRange, draft?: AnimationTagRangeDraft): FrameRange {
  const range = animationTagRangeView(frameIds, tag, draft);
  if (range.error) throw new Error(range.error);
  return { fromFrameId: frameIds[range.fromIndex], toFrameId: frameIds[range.toIndex] };
}
