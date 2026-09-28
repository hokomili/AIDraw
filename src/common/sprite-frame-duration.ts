import type { CanvasOperation, PixelDocument, PixelFrame } from '@aidraw/core';

export interface SpriteFrameDurationDraft { frameId: string; frameRevision: number; durationMs: number }

export function spriteFrameDurationDraftError(frame: PixelFrame | undefined, draft: SpriteFrameDurationDraft): string | undefined {
  if (!frame || frame.id !== draft.frameId) return 'That frame is no longer available. Close this editor and select a current frame.';
  if (frame.revision !== draft.frameRevision || frame.durationMs !== draft.durationMs) return 'That frame changed while its duration editor was open. Close and reopen it before applying a new duration.';
  return undefined;
}

export function planSpriteFrameDuration(document: PixelDocument, spriteId: string, draft: SpriteFrameDurationDraft, durationMs: number): { operation?: CanvasOperation; expectedDocumentRevision: number } {
  const sprite = document.pixelAssets[spriteId];
  if (document.activeAssetId !== spriteId || sprite?.type !== 'sprite') throw new Error('The active sprite changed. Reopen the current frame duration editor.');
  if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 60_000) throw new Error('Use a whole number from 1 to 60,000.');
  const frame = sprite.frames[draft.frameId];
  const stale = spriteFrameDurationDraftError(frame, draft);
  if (stale) throw new Error(stale);
  if (durationMs === frame.durationMs) return { expectedDocumentRevision: document.revision };
  return {
    operation: { kind: 'pixel.frame.replace', spriteId, frame: { ...frame, durationMs }, expectedRevision: draft.frameRevision },
    // Asset replacement can change frame contents without bumping the nested
    // frame revision. Bind the live document observed at submission as well.
    expectedDocumentRevision: document.revision,
  };
}
