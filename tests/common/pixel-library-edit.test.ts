import { HUMAN_ACTOR, applyTransaction, capturePixelStamp, captureTileStamp, createEmptyBitmapFont, createId, createPixelDocument, nowIso, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { pixelLibraryEditDocumentRevision } from '../../src/common/pixel-library-edit';

const families = [
  { name: 'pixel stamps', key: 'stamps', plan: (document: PixelDocument, id: string): CanvasOperation => ({ kind: 'pixel.stamps.replace', stamps: [...document.stamps, capturePixelStamp(id, id, [{ x: 0, y: 0 }], () => 2)] }) },
  { name: 'tile stamps', key: 'tileStamps', plan: (document: PixelDocument, id: string): CanvasOperation => ({ kind: 'pixel.tile-stamps.replace', stamps: [...document.tileStamps, captureTileStamp(id, id, [{ x: 0, y: 0 }], () => 0x80000002)] }) },
  { name: 'bitmap fonts', key: 'bitmapFonts', plan: (document: PixelDocument, id: string): CanvasOperation => ({ kind: 'pixel.bitmap-fonts.replace', fonts: createEmptyBitmapFont(document.bitmapFonts, { id, name: id, lineHeight: 8 }).fonts }) },
] as const;

function apply(document: PixelDocument, operations: CanvasOperation[], expectedDocumentRevision?: number) {
  return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Library edit', createdAt: nowIso(), operations, expectedDocumentRevision });
}

describe('renderer whole-library revision binding', () => {
  it.each(families)('preserves a concurrent $name addition instead of overwriting the library', ({ key, plan }) => {
    const original = createPixelDocument('sprite');
    const pending = plan(original, 'pending');
    const newer = apply(original, [plan(original, 'concurrent')]).document as PixelDocument;
    const before = structuredClone(newer);
    // The predecessor renderer omitted this revision: the kernel accepts the replacement and loses the other addition.
    const unguarded = apply(newer, [pending]).document as PixelDocument;
    expect(unguarded[key].map((entry) => entry.id)).toContain('pending');
    expect(unguarded[key].map((entry) => entry.id)).not.toContain('concurrent');
    expect(() => apply(newer, [pending], pixelLibraryEditDocumentRevision(original, [pending]))).toThrow(/Document revision changed/);
    expect(newer).toEqual(before);
  });

  it.each(families)('applies current $name and restores the exact library through Undo/Redo', ({ key, plan }) => {
    const original = createPixelDocument('sprite');
    const operation = plan(original, 'current');
    const result = apply(original, [operation], pixelLibraryEditDocumentRevision(original, [operation]));
    const changed = result.document as PixelDocument;
    expect(changed[key].map((entry) => entry.id)).toContain('current');
    const undone = applyTransaction(changed, result.inverse);
    expect((undone.document as PixelDocument)[key]).toEqual(original[key]);
    const redone = applyTransaction(undone.document, undone.inverse);
    expect((redone.document as PixelDocument)[key]).toEqual(changed[key]);
  });

  it('uses the same fresh snapshot for font contents and revision after another library edit', () => {
    const original = createPixelDocument('sprite'); const plan = families[2].plan;
    const current = apply(original, [plan(original, 'other-font')]).document as PixelDocument;
    const operation = plan(current, 'new-font');
    const result = apply(current, [operation], pixelLibraryEditDocumentRevision(current, [operation])).document as PixelDocument;
    expect(result.bitmapFonts.map((font) => font.id)).toEqual([...current.bitmapFonts.map((font) => font.id), 'new-font']);
    expect(result.bitmapFonts.slice(0, -1)).toEqual(current.bitmapFonts);
  });

  it('binds mixed transactions without imposing a new guard on unrelated operations', () => {
    const document = createPixelDocument('sprite');
    const unrelated: CanvasOperation = { kind: 'document.rename', name: 'Renamed' };
    expect(pixelLibraryEditDocumentRevision(document, [unrelated])).toBeUndefined();
    expect(pixelLibraryEditDocumentRevision(document, [unrelated, families[0].plan(document, 'stamp')])).toBe(document.revision);
  });
});
