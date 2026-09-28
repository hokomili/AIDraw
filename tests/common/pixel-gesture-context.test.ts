import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelSprite, nowIso, readPixel, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { pixelGestureContextMatches, type PixelGestureContext } from '../../src/common/pixel-gesture';

const context: PixelGestureContext = { documentId: 'document', documentRevision: 7, activeAssetId: 'sprite', assetId: 'sprite', frameId: 'frame', entityId: 'layer', tool: 'pencil' };

describe('pixel gesture context', () => {
  it.each(['documentId', 'documentRevision', 'activeAssetId', 'assetId', 'frameId', 'entityId', 'tool'] as const)('rejects a changed %s before a preview can be retargeted', (field) => {
    const changed = { ...context, [field]: field === 'documentRevision' ? 8 : 'different' };
    expect(pixelGestureContextMatches(context, changed)).toBe(false);
    expect(pixelGestureContextMatches(context, { ...context })).toBe(true);
  });

  it('admits map contexts and renderer-only view changes but rejects a missing document/selection', () => {
    const map = { ...context, frameId: undefined };
    const zoomed = { ...map, zoom: 4, pan: { x: 80, y: 100 } };
    expect(pixelGestureContextMatches(map, zoomed)).toBe(true);
    expect(pixelGestureContextMatches(map, undefined)).toBe(false);
    expect(pixelGestureContextMatches(context, { ...context, entityId: undefined })).toBe(false);
    expect(pixelGestureContextMatches(context, { ...context, frameId: undefined })).toBe(false);
  });

  it('binds a stroke transaction to its pointer-down revision across a canonical asset switch', () => {
    const document = createPixelDocument('sprite');
    const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    const second = createPixelSprite('Other sprite'); document.pixelAssets[second.id] = second; document.assetIds.push(second.id);
    const cel = Object.values(sprite.cels)[0];
    const captured = { ...context, documentId: document.id, documentRevision: document.revision, activeAssetId: sprite.id, assetId: sprite.id, frameId: sprite.frameIds[0], entityId: cel.layerId };
    const makeTransaction = (operations: CanvasOperation[], expectedDocumentRevision?: number) => ({ id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Gesture context', createdAt: nowIso(), operations, expectedDocumentRevision });
    const switched = applyTransaction(document, makeTransaction([{ kind: 'pixel.active-asset.set', assetId: second.id }])).document as PixelDocument;
    const before = structuredClone(switched);
    const stroke = makeTransaction([{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: [{ x: 2, y: 3, index: 7 }], expectedRevision: cel.revision }], captured.documentRevision);
    expect(() => applyTransaction(switched, stroke)).toThrow(/Document revision changed/);
    expect(switched).toEqual(before);
    const applied = applyTransaction(document, stroke);
    const drawn = (applied.document as PixelDocument).pixelAssets[sprite.id]; if (drawn.type !== 'sprite') throw new Error('Expected sprite');
    expect(readPixel(drawn.cels[cel.id], 2, 3)).toBe(7);
    const undone = applyTransaction(applied.document, applied.inverse);
    const restored = (undone.document as PixelDocument).pixelAssets[sprite.id]; if (restored.type !== 'sprite') throw new Error('Expected sprite');
    expect(readPixel(restored.cels[cel.id], 2, 3)).toBe(0);
    expect((applied.document as PixelDocument).pixelAssets[second.id]).toEqual(second);
  });
});
