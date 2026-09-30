import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, nowIso, rebaseTransactionExpectedRevisions, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelTilemapMode } from '@aidraw/core';
import { mapModeReplacementOperation } from '../../src/common/map-mode-replacement';
import { mapOf, mapPropertyFixture } from '../support/map-property-fixture';

function fixture() { const f = mapPropertyFixture(); return { ...f, operation: { kind: 'pixel.tilemap.mode.replace' as const, mapId: f.map.id, mode: { orientation: 'isometric' as const, infinite: true }, expectedRevision: f.map.revision } }; }
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Map mode', createdAt: nowIso(), operations }; }

describe('compact canonical map mode', () => {
  for (const orientation of ['orthogonal', 'isometric'] as const) it.each([false, true])(`retains exact mode-only inverses from ${orientation} infinite=%s with advancing map revisions`, infinite => {
    const f = fixture(); f.map.orientation = orientation; f.map.infinite = infinite; const mode: PixelTilemapMode = { orientation: orientation === 'orthogonal' ? 'isometric' : 'orthogonal', infinite: !infinite }; const operation = { ...f.operation, mode }; const original = structuredClone(f.document); const request = tx(f.document, [operation]); const intent = structuredClone(request); const result = applyTransaction(f.document, request); const changed = mapOf(result.document);
    expect(changed).toEqual({ ...f.map, ...mode, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); expect(result.inverse.operations).toEqual([{ kind: 'pixel.tilemap.mode.replace', mapId: f.map.id, mode: { orientation, infinite }, expectedRevision: changed.revision }]); expect(CanvasOperationSchema.safeParse(result.inverse.operations[0]).success).toBe(true); const restored = applyTransaction(result.document, result.inverse); const undone = mapOf(restored.document); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt }); const redone = mapOf(applyTransaction(restored.document, restored.inverse).document); expect(redone).toEqual({ ...changed, revision: f.map.revision + 3, updatedAt: redone.updatedAt }); expect(request).toEqual(intent); expect(f.document).toEqual(original);
  });

  it.each(['missing-revision', 'negative-revision', 'fractional-revision', 'unknown-operation', 'null', 'array', 'empty', 'missing-orientation', 'missing-infinite', 'wrong-orientation', 'numeric-infinite', 'undefined-infinite', 'unknown-mode'] as const)('refuses strict incoming %s before mutation', condition => {
    const f = fixture(); const operation: Record<string, unknown> = structuredClone(f.operation); if (condition === 'missing-revision') delete operation.expectedRevision; if (condition === 'negative-revision') operation.expectedRevision = -1; if (condition === 'fractional-revision') operation.expectedRevision = 0.5; if (condition === 'unknown-operation') operation.name = 'Cannot rename';
    const mode: Record<string, unknown> = { orientation: 'isometric', infinite: true }; if (condition === 'missing-orientation') delete mode.orientation; if (condition === 'missing-infinite') delete mode.infinite; if (condition === 'wrong-orientation') mode.orientation = 'hexagonal'; if (condition === 'numeric-infinite') mode.infinite = 1; if (condition === 'undefined-infinite') mode.infinite = undefined; if (condition === 'unknown-mode') mode.width = 32; operation.mode = condition === 'null' ? null : condition === 'array' ? [] : condition === 'empty' ? {} : mode;
    const before = structuredClone(f.document); expect(CanvasOperationSchema.safeParse(operation).success).toBe(false); expect(() => applyTransaction(f.document, tx(f.document, [operation as unknown as CanvasOperation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['missing', 'inherited-constructor', 'inherited-proto', 'alias', 'wrong-kind', 'stale'] as const)('requires exact owned map/revision for %s', condition => {
    const f = fixture(); if (condition === 'missing') f.operation.mapId = 'missing'; if (condition === 'inherited-constructor') f.operation.mapId = 'constructor'; if (condition === 'inherited-proto') f.operation.mapId = '__proto__'; if (condition === 'alias') f.map.id = 'alias'; if (condition === 'wrong-kind') Object.assign(f.map, { type: 'sprite' }); if (condition === 'stale') f.operation.expectedRevision += 1; const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [f.operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['constructor', 'toString', '__proto__'])('accepts real own map ID %s and exact mode inverse', id => {
    const f = fixture(); delete f.document.pixelAssets[f.map.id]; f.map.id = id; Object.defineProperty(f.document.pixelAssets, id, { value: f.map, enumerable: true, writable: true, configurable: true }); f.document.assetIds = f.document.assetIds.map((assetId, index) => index === 0 ? id : assetId); f.document.activeAssetId = id; f.operation.mapId = id; const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = mapOf(result.document); expect(changed).toEqual({ ...f.map, ...f.operation.mode, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); const undone = mapOf(applyTransaction(result.document, result.inverse).document); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt });
  });

  it.each([{ orientation: undefined }, { orientation: 'hexagonal' }, { infinite: undefined }, { infinite: 'false' }])('refuses non-restorable prior mode %s and retains native complete-map fallback', prior => {
    const f = fixture(); Object.assign(f.map, prior); const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [f.operation]))).toThrow(); expect(f.document).toEqual(before); const operation = mapModeReplacementOperation(f.map, f.operation.mode); expect(operation.kind).toBe('pixel.asset.replace'); if (operation.kind !== 'pixel.asset.replace') throw new Error('Expected full-map fallback'); expect(operation.asset).toEqual({ ...f.map, ...f.operation.mode }); expect(operation.expectedRevision).toBe(f.map.revision); expect(f.document).toEqual(before);
  });

  it('keeps negative and outside-bound chunks and object coordinates exact when changing projection and returning to finite mode', () => {
    const f = fixture(); f.map.infinite = true; f.layer.chunks!['-1,-1'] = { x: -32, y: -32, width: 32, height: 32, data: Buffer.alloc(4096).toString('base64') }; const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, mode: { orientation: 'isometric', infinite: false } }])); const changed = mapOf(result.document); expect(changed).toEqual({ ...f.map, orientation: 'isometric', infinite: false, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); expect(changed.layers[f.layer.id].chunks!['-1,-1']).toEqual(f.layer.chunks!['-1,-1']);
  });

  it('keeps mode metadata editable with hidden/locked painting layers', () => {
    const f = fixture(); for (const layer of Object.values(f.map.layers)) { layer.locked = true; layer.visible = false; } const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = mapOf(result.document); expect(changed).toEqual({ ...f.map, ...f.operation.mode, revision: f.map.revision + 1, updatedAt: changed.updatedAt });
  });

  it('rebases the mode-only inverse against later map geometry without restoring unaddressed fields', () => {
    const f = fixture(); const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = mapOf(result.document); const later = applyTransaction(result.document, tx(f.document, [{ kind: 'pixel.tilemap.geometry.replace', mapId: f.map.id, changes: { width: 9 }, expectedRevision: changed.revision }])); expect(() => applyTransaction(later.document, result.inverse)).toThrow(/Revision conflict/); const inverse = rebaseTransactionExpectedRevisions(later.document, result.inverse); const restored = mapOf(applyTransaction(later.document, inverse).document); expect(restored.orientation).toBe(f.map.orientation); expect(restored.infinite).toBe(f.map.infinite); expect(restored.width).toBe(9); expect(restored.layers).toEqual(f.map.layers);
  });

  it('preflights invalid mixed mode input atomically', () => {
    const f = fixture(); const before = structuredClone(f.document); const invalid = { ...f.operation, mode: { orientation: 'hexagonal', infinite: false } } as unknown as CanvasOperation; expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, invalid]))).toThrow(); expect(f.document).toEqual(before);
  });
});
