import type { CanvasOperation, PixelDocument } from '@aidraw/core';

/** Whole-library replacements must retain the revision that supplied their contents. */
export function pixelLibraryEditDocumentRevision(document: PixelDocument, operations: readonly CanvasOperation[]): number | undefined {
  return operations.some((operation) => operation.kind === 'pixel.stamps.replace'
    || operation.kind === 'pixel.tile-stamps.replace'
    || operation.kind === 'pixel.bitmap-fonts.replace') ? document.revision : undefined;
}
