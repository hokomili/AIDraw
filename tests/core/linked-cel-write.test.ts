import { describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, CanvasTransactionSchema, applyTransaction, createId, createPixelDocument, migrateDocument, nowIso, pixelCelForFrame, readPixel, setPixelCelLinked, writePixels, type CanvasOperation, type PixelDocument, type PixelSprite } from '@aidraw/core';

function fixture(depth = 1) {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId!] as PixelSprite; const base = Object.values(sprite.cels)[0]; writePixels(base, [{ x: 0, y: 0, index: 2 }]);
  let linked = base;
  for (let index = 0; index < depth; index++) {
    const frameId = `frame-${index}`; const celId = `linked-${index}`; sprite.frames[frameId] = { ...sprite.frames[sprite.frameIds[0]], id: frameId }; sprite.frameIds.push(frameId);
    sprite.cels[celId] = { ...base, id: celId, frameId, linkedToCelId: linked.id, chunks: {} }; linked = sprite.cels[celId];
  }
  migrateDocument(document); return { document, sprite, base, linked };
}
function transaction(document: PixelDocument, operations: CanvasOperation[]) {
  return CanvasTransactionSchema.parse({ id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Pixel edit', operations });
}
function edit(spriteId: string, celId: string, region: boolean): CanvasOperation {
  return region ? { kind: 'pixel.cel.region', spriteId, celId, expectedRevision: 0, runs: [{ x: 0, y: 0, length: 1, index: 3 }] }
    : { kind: 'pixel.cel.set', spriteId, celId, expectedRevision: 0, changes: [{ x: 0, y: 0, index: 3 }] };
}
function artwork(document: PixelDocument) {
  const asset = structuredClone(document.pixelAssets[document.activeAssetId!] as PixelSprite); asset.revision = 0; asset.updatedAt = '';
  for (const cel of Object.values(asset.cels)) { cel.revision = 0; cel.updatedAt = ''; }
  return asset;
}

describe('direct writes to linked cel exposures', () => {
  it.each([false, true].flatMap((region) => [1, 2].map((depth) => ({ region, depth }))))('refuses invisible writes at depth $depth (region: $region)', ({ region, depth }) => {
    const f = fixture(depth); const before = structuredClone(f.document);
    expect(() => applyTransaction(f.document, transaction(f.document, [edit(f.sprite.id, f.linked.id, region)]))).toThrow(/linked cel.*unlink/i);
    expect(f.document).toEqual(before); expect(readPixel(pixelCelForFrame(f.sprite, f.linked.layerId, f.linked.frameId)!, 0, 0)).toBe(2);
  });
  it.each([false, true])('rejects the whole transaction when a linked write follows another edit (region: %s)', (region) => {
    const f = fixture(); const before = structuredClone(f.document);
    expect(() => applyTransaction(f.document, transaction(f.document, [{ kind: 'document.rename', name: 'Must not commit' }, edit(f.sprite.id, f.linked.id, region)]))).toThrow(/linked cel.*unlink/i); expect(f.document).toEqual(before);
  });
  it.each([false, true])('retains source-cel editing across linked frames and exact artwork Undo (region: %s)', (region) => {
    const f = fixture(2); const before = structuredClone(f.document); const applied = applyTransaction(f.document, transaction(f.document, [edit(f.sprite.id, f.base.id, region)]));
    const result = applied.document as PixelDocument; const sprite = result.pixelAssets[f.sprite.id] as PixelSprite;
    for (const frameId of sprite.frameIds) expect(readPixel(pixelCelForFrame(sprite, f.base.layerId, frameId)!, 0, 0)).toBe(3);
    migrateDocument(result); const restored = applyTransaction(result, CanvasTransactionSchema.parse(applied.inverse)); expect(artwork(restored.document as PixelDocument)).toEqual(artwork(before));
    expect(artwork(applyTransaction(restored.document, restored.inverse).document as PixelDocument)).toEqual(artwork(result)); expect(f.document).toEqual(before);
  });
  it.each([false, true])('retains explicit unlink then edit in one transaction (region: %s)', (region) => {
    const f = fixture(2); const independent = setPixelCelLinked(f.sprite, f.linked.layerId, f.linked.frameId, false);
    const applied = applyTransaction(f.document, transaction(f.document, [{ kind: 'pixel.asset.replace', asset: independent, expectedRevision: f.sprite.revision }, edit(f.sprite.id, f.linked.id, region)]));
    const result = applied.document as PixelDocument; const sprite = result.pixelAssets[f.sprite.id] as PixelSprite;
    expect(readPixel(pixelCelForFrame(sprite, f.linked.layerId, f.linked.frameId)!, 0, 0)).toBe(3); expect(readPixel(sprite.cels[f.base.id], 0, 0)).toBe(2); expect(sprite.cels[f.linked.id].linkedToCelId).toBeUndefined(); migrateDocument(result);
    const restored = applyTransaction(result, CanvasTransactionSchema.parse(applied.inverse)); expect(artwork(restored.document as PixelDocument)).toEqual(artwork(f.document));
  });
});
