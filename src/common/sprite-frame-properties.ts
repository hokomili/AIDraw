import type { CanvasOperation, PixelDocument, PixelFrame } from '@aidraw/core';
import type { SpriteFrameDurationDraft } from './sprite-frame-duration';

export interface SpriteFramePropertiesDraft extends SpriteFrameDurationDraft { name: string }
export interface SpriteFrameProperties { name: string; durationMs: number }

export function spriteFramePropertiesInputError({ name, durationMs }: SpriteFrameProperties): string | undefined {
  if (!name.trim() || name.trim().length > 200) return 'Use a frame name from 1 to 200 characters.';
  if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 60_000) return 'Use a duration from 1 to 60,000 whole milliseconds.';
  return undefined;
}

export function spriteFramePropertiesDraftError(frame: PixelFrame | undefined, draft: SpriteFramePropertiesDraft): string | undefined {
  if (!frame || frame.id !== draft.frameId) return 'That frame is no longer available. Close this editor and select a current frame.';
  if (frame.revision !== draft.frameRevision || frame.durationMs !== draft.durationMs || frame.name !== draft.name) return 'That frame changed while its editor was open. Close and reopen it before applying changes.';
  return undefined;
}

export function planSpriteFrameProperties(document: PixelDocument, spriteId: string, draft: SpriteFramePropertiesDraft, values: SpriteFrameProperties): { operation?: CanvasOperation; expectedDocumentRevision: number } {
  const sprite = document.pixelAssets[spriteId];
  if (document.activeAssetId !== spriteId || sprite?.type !== 'sprite') throw new Error('The active sprite changed. Reopen the current frame editor.');
  const frame = sprite.frames[draft.frameId];
  const error = spriteFramePropertiesDraftError(frame, draft) ?? spriteFramePropertiesInputError(values);
  if (error) throw new Error(error);
  const name = values.name.trim();
  if (name === frame.name && values.durationMs === frame.durationMs) return { expectedDocumentRevision: document.revision };
  return {
    operation: { kind: 'pixel.frame.replace', spriteId, frame: { ...frame, name, durationMs: values.durationMs }, expectedRevision: draft.frameRevision },
    // Whole-asset replacements can preserve nested frame revisions. Bind the
    // current document as well so a queued request cannot overwrite that race.
    expectedDocumentRevision: document.revision,
  };
}
