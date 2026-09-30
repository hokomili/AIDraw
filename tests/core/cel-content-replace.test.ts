import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, migrateDocument, pixelCelContent, preparePixelCelContents, rebaseTransactionExpectedRevisions, readPixel, resolvePixelCel, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';

const TIME = '2026-10-01T00:00:00.000Z';
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const layer = sprite.layers[sprite.layerIds[0]]; const first = Object.values(sprite.cels)[0]; writePixels(first, [{ x: 2, y: 3, index: 5 }]);
  const group = { ...layer, id: 'content-group', type: 'group' as const, childIds: [layer.id] }; layer.parentId = group.id; sprite.layers[group.id] = group; sprite.layerIds = [group.id];
  const duplicate = duplicatePixelFrame(sprite, first.frameId, { actorId: HUMAN_ACTOR.id, timestamp: TIME });
  sprite.frames[duplicate.frame.id] = duplicate.frame; sprite.frameIds.push(duplicate.frame.id); for (const cel of duplicate.cels) sprite.cels[cel.id] = cel;
  const target = duplicate.cels[0]; const operation = { kind: 'pixel.cels.content.replace' as const, spriteId: sprite.id, cels: [{ celId: target.id, chunks: {}, linkedToCelId: first.id }], expectedRevision: sprite.revision };
  return { document, sprite, first, target, layer, group, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Cel contents', createdAt: TIME, operations }; }
function spriteOf(document: unknown): PixelSprite { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; }

describe('compact canonical cel contents', () => {
  it('retains exact content, membership, attribution and unaffected records through inverse and redo', () => {
    const f = fixture(); const before = structuredClone(f.document); const request = tx(f.document, [f.operation]); const requestBefore = structuredClone(request);
    const result = applyTransaction(f.document, request); const changed = spriteOf(result.document);
    expect(changed.cels[f.first.id]).toEqual(f.first); expect(changed.frames).toEqual(f.sprite.frames); expect(changed.layers).toEqual(f.sprite.layers); expect(changed.frameIds).toEqual(f.sprite.frameIds); expect(changed.layerIds).toEqual(f.sprite.layerIds);
    expect(changed.cels[f.target.id]).toEqual({ ...f.target, chunks: {}, linkedToCelId: f.first.id, revision: f.target.revision + 1, updatedAt: changed.cels[f.target.id].updatedAt });
    expect(readPixel(resolvePixelCel(changed, f.target.id)!, 2, 3)).toBe(5);
    expect(result.inverse.operations).toEqual([{ kind: 'pixel.cels.content.replace', spriteId: f.sprite.id, cels: [pixelCelContent(f.target)], expectedRevision: changed.revision }]);
    expect(CanvasOperationSchema.safeParse(result.inverse.operations[0]).success).toBe(true);
    const undone = applyTransaction(result.document, result.inverse); const restored = spriteOf(undone.document);
    expect(restored.cels[f.target.id]).toEqual({ ...f.target, revision: f.target.revision + 2, updatedAt: restored.cels[f.target.id].updatedAt }); expect(restored.cels[f.first.id]).toEqual(f.first);
    const redone = spriteOf(applyTransaction(undone.document, undone.inverse).document);
    expect(redone.cels[f.target.id]).toEqual({ ...changed.cels[f.target.id], revision: f.target.revision + 3, updatedAt: redone.cels[f.target.id].updatedAt });
    for (const value of [result.document, undone.document]) expect(() => migrateDocument(structuredClone(value))).not.toThrow();
    expect(f.document).toEqual(before); expect(request).toEqual(requestBefore);
  });

  it('unlinks by installing the exact independent source snapshot and reverses the link', () => {
    const f = fixture(); f.target.linkedToCelId = f.first.id; f.target.chunks = {};
    const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, cels: [{ celId: f.target.id, chunks: structuredClone(f.first.chunks) }] }]));
    const cel = spriteOf(result.document).cels[f.target.id]; expect(cel.linkedToCelId).toBeUndefined(); expect(cel.chunks).toEqual(f.first.chunks);
    const restored = spriteOf(applyTransaction(result.document, result.inverse).document).cels[f.target.id]; expect(restored.linkedToCelId).toBe(f.first.id); expect(restored.chunks).toEqual({});
  });

  it.each(['missing-revision', 'negative-revision', 'fractional-revision', 'empty', 'duplicates', 'over-limit', 'metadata', 'frame-membership', 'chunk-key', 'chunk-shape', 'chunk-data', 'link-id'] as const)('rejects strict request violation %s', condition => {
    const f = fixture(); const operation = structuredClone(f.operation) as unknown as Record<string, unknown>; const cel = (operation.cels as Array<Record<string, unknown>>)[0];
    if (condition === 'missing-revision') delete operation.expectedRevision;
    if (condition === 'negative-revision') operation.expectedRevision = -1;
    if (condition === 'fractional-revision') operation.expectedRevision = 0.5;
    if (condition === 'empty') operation.cels = [];
    if (condition === 'duplicates') operation.cels = [cel, cel];
    if (condition === 'over-limit') operation.cels = Array.from({ length: 10_001 }, (_, index) => ({ ...cel, celId: `cel-${index}` }));
    if (condition === 'metadata') cel.name = 'Forged name';
    if (condition === 'frame-membership') cel.frameId = f.first.frameId;
    if (condition.startsWith('chunk-')) cel.chunks = { [condition === 'chunk-key' ? 'wrong' : '0,0']: { x: 0, y: 0, width: condition === 'chunk-shape' ? 1 : 32, height: 32, data: condition === 'chunk-data' ? 'bad' : Buffer.alloc(1024, 1).toString('base64') } };
    if (condition === 'link-id') cel.linkedToCelId = '';
    expect(CanvasOperationSchema.safeParse(operation).success).toBe(false);
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [operation as unknown as CanvasOperation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['missing-sprite', 'aliased-sprite', 'missing-cel', 'aliased-cel', 'missing-frame', 'aliased-frame', 'detached-frame', 'missing-layer', 'aliased-layer', 'group-layer', 'hidden-layer', 'locked-layer', 'hidden-parent', 'locked-parent', 'missing-parent', 'aliased-parent', 'parent-membership', 'detached-root', 'parent-cycle', 'legacy-prior', 'missing-link', 'self-link', 'link-cycle', 'unrelated-missing-link', 'unrelated-aliased-cel', 'palette-index', 'stale-revision'] as const)('preflights %s without changing caller state', condition => {
    const f = fixture(); const operation = structuredClone(f.operation);
    if (condition === 'missing-sprite') operation.spriteId = 'missing';
    if (condition === 'aliased-sprite') f.sprite.id = 'aliased';
    if (condition === 'missing-cel') operation.cels[0].celId = 'missing';
    if (condition === 'aliased-cel') f.target.id = 'aliased';
    if (condition === 'missing-frame') delete f.sprite.frames[f.target.frameId];
    if (condition === 'aliased-frame') f.sprite.frames[f.target.frameId].id = 'aliased';
    if (condition === 'detached-frame') f.sprite.frameIds = [f.first.frameId];
    if (condition === 'missing-layer') delete f.sprite.layers[f.layer.id];
    if (condition === 'aliased-layer') f.layer.id = 'aliased';
    if (condition === 'group-layer') f.layer.type = 'group';
    if (condition === 'hidden-layer') f.layer.visible = false;
    if (condition === 'locked-layer') f.layer.locked = true;
    if (condition === 'hidden-parent') f.group.visible = false;
    if (condition === 'locked-parent') f.group.locked = true;
    if (condition === 'missing-parent') f.layer.parentId = 'missing';
    if (condition === 'aliased-parent') f.group.id = 'aliased';
    if (condition === 'parent-membership') f.group.childIds = [];
    if (condition === 'detached-root') f.sprite.layerIds = [];
    if (condition === 'parent-cycle') { f.group.parentId = f.group.id; f.group.childIds.push(f.group.id); }
    if (condition === 'legacy-prior') Object.assign(f.target, { legacyContent: true });
    if (condition === 'missing-link') operation.cels[0].linkedToCelId = 'missing';
    if (condition === 'self-link') operation.cels[0].linkedToCelId = f.target.id;
    if (condition === 'link-cycle') f.first.linkedToCelId = f.target.id;
    if (condition === 'unrelated-missing-link') f.first.linkedToCelId = 'missing';
    if (condition === 'unrelated-aliased-cel') f.first.id = 'aliased';
    if (condition === 'palette-index') operation.cels[0].chunks = { '0,0': { x: 0, y: 0, width: 32, height: 32, data: Buffer.alloc(1024, 255).toString('base64') } };
    if (condition === 'stale-revision') operation.expectedRevision += 1;
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it('validates every cel before mutation and can replace a link graph atomically', () => {
    const f = fixture(); const before = structuredClone(f.sprite);
    expect(() => preparePixelCelContents(f.sprite, [{ celId: f.first.id, chunks: {} }, { celId: f.target.id, chunks: {}, linkedToCelId: 'missing' }], f.document.palette.length)).toThrow(/missing linked/);
    expect(f.sprite).toEqual(before);
    f.target.linkedToCelId = f.first.id; f.target.chunks = {};
    const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, cels: [{ celId: f.first.id, chunks: {}, linkedToCelId: f.target.id }, { celId: f.target.id, chunks: structuredClone(f.first.chunks) }] }]));
    const changed = spriteOf(result.document); expect(changed.cels[f.first.id].linkedToCelId).toBe(f.target.id); expect(changed.cels[f.target.id].linkedToCelId).toBeUndefined(); expect(readPixel(resolvePixelCel(changed, f.first.id)!, 2, 3)).toBe(5);
  });

  it('refuses a stale source dependency and stale cel writes across link and unlink', () => {
    const f = fixture(); const paint = { kind: 'pixel.cel.set' as const, spriteId: f.sprite.id, celId: f.target.id, changes: [{ x: 1, y: 1, index: 3 }], expectedRevision: f.target.revision };
    const linked = applyTransaction(f.document, tx(f.document, [f.operation]));
    expect(() => applyTransaction(linked.document, tx(f.document, [paint]))).toThrow(/Revision conflict/);
    const unlinked = applyTransaction(linked.document, linked.inverse);
    expect(() => applyTransaction(unlinked.document, tx(f.document, [paint]))).toThrow(/Revision conflict/);
    const sourceChanged = applyTransaction(f.document, tx(f.document, [{ ...paint, celId: f.first.id, expectedRevision: f.first.revision }]));
    expect(() => applyTransaction(sourceChanged.document, tx(f.document, [f.operation]))).toThrow(/Revision conflict/);
  });

  it('rebases inverse sprite guards after unrelated document work', () => {
    const f = fixture(); const result = applyTransaction(f.document, tx(f.document, [f.operation]));
    const renamed = applyTransaction(result.document, tx(f.document, [{ kind: 'document.rename', name: 'Later name' }]));
    const rebased = rebaseTransactionExpectedRevisions(renamed.document, result.inverse); const restored = spriteOf(applyTransaction(renamed.document, rebased).document);
    expect(pixelCelContent(restored.cels[f.target.id])).toEqual(pixelCelContent(f.target)); expect(rebased.operations[0]).toMatchObject({ expectedRevision: spriteOf(renamed.document).revision });
  });

  it.each(['constructor', 'toString', '__proto__'])('supports the exact authored own cel ID %s', id => {
    const f = fixture(); const oldId = f.target.id; delete f.sprite.cels[oldId]; f.target.id = id; Object.defineProperty(f.sprite.cels, id, { value: f.target, enumerable: true, writable: true, configurable: true }); f.operation.cels[0].celId = id;
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(spriteOf(result.document).cels[id].linkedToCelId).toBe(f.first.id);
    expect(pixelCelContent(spriteOf(applyTransaction(result.document, result.inverse).document).cels[id])).toEqual(pixelCelContent(f.target));
  });
});
