import type { CanvasOperation, PixelDocument, PixelSprite } from '@aidraw/core';

export interface SpriteFrameRangeTimingDraft {
  spriteId: string;
  frameIds: string[];
  durationsMs: number[];
}

export interface SpriteFrameRangeTiming {
  fromIndex: number;
  toIndex: number;
  durationMs: number;
}

export function captureSpriteFrameRangeTiming(sprite: PixelSprite): SpriteFrameRangeTimingDraft {
  return { spriteId: sprite.id, frameIds: [...sprite.frameIds], durationsMs: sprite.frameIds.map((id) => sprite.frames[id].durationMs) };
}

export function spriteFrameRangeTimingInputError(draft: SpriteFrameRangeTimingDraft, values: SpriteFrameRangeTiming): string | undefined {
  const { fromIndex, toIndex, durationMs } = values;
  if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex) || fromIndex < 0 || toIndex < fromIndex || toIndex >= draft.frameIds.length) {
    return `Choose an inclusive frame range from 1 through ${draft.frameIds.length}.`;
  }
  if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 60_000) return 'Use a duration from 1 to 60,000 whole milliseconds.';
  return undefined;
}

export function spriteFrameRangeTimingDraftError(sprite: PixelSprite, draft: SpriteFrameRangeTimingDraft, values: SpriteFrameRangeTiming): string | undefined {
  if (sprite.id !== draft.spriteId) return 'The sprite changed. Close and reopen Timing for the current sprite.';
  if (sprite.frameIds.length !== draft.frameIds.length || sprite.frameIds.some((id, index) => id !== draft.frameIds[index])) {
    return 'The frame order changed. Close and reopen Timing before choosing a range.';
  }
  const inputError = spriteFrameRangeTimingInputError(draft, values);
  if (inputError) return inputError;
  for (let index = values.fromIndex; index <= values.toIndex; index += 1) {
    const id = draft.frameIds[index];
    if (!Object.hasOwn(sprite.frames, id) || sprite.frames[id].durationMs !== draft.durationsMs[index]) {
      return 'Timing in this range changed while its editor was open. Close and reopen it before applying changes.';
    }
  }
  return undefined;
}

export function planSpriteFrameRangeTiming(document: PixelDocument, draft: SpriteFrameRangeTimingDraft, values: SpriteFrameRangeTiming): {
  operation?: CanvasOperation;
  changedFrameCount: number;
  expectedDocumentRevision: number;
} {
  const sprite = document.pixelAssets[draft.spriteId];
  if (document.activeAssetId !== draft.spriteId || sprite?.type !== 'sprite') throw new Error('The active sprite changed. Reopen Timing for the current sprite.');
  const error = spriteFrameRangeTimingDraftError(sprite, draft, values);
  if (error) throw new Error(error);
  const frames = { ...sprite.frames };
  let changedFrameCount = 0;
  for (let index = values.fromIndex; index <= values.toIndex; index += 1) {
    const id = draft.frameIds[index];
    if (frames[id].durationMs === values.durationMs) continue;
    frames[id] = { ...frames[id], durationMs: values.durationMs };
    changedFrameCount += 1;
  }
  return {
    operation: changedFrameCount ? { kind: 'pixel.asset.replace', asset: { ...sprite, frames }, expectedRevision: sprite.revision } : undefined,
    changedFrameCount,
    expectedDocumentRevision: document.revision,
  };
}
