import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, nowIso, rebaseTransactionExpectedRevisions, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelTilemapGeometryChanges } from '@aidraw/core';
import { mapGeometryReplacementOperation } from '../../src/common/map-geometry-replacement';
import { mapOf, mapPropertyFixture } from '../support/map-property-fixture';

function fixture(changes: PixelTilemapGeometryChanges = { width: 13, tileHeight: 24 }) { const f = mapPropertyFixture(); return { ...f, operation: { kind: 'pixel.tilemap.geometry.replace' as const, mapId: f.map.id, changes, expectedRevision: f.map.revision } }; }
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Map geometry', createdAt: nowIso(), operations }; }

describe('compact canonical map geometry', () => {
  it.each(['width', 'height', 'tileWidth', 'tileHeight'] as const)('changes only %s with an addressed-field inverse and advancing map revisions', field => {
    const f = fixture({ [field]: 7 }); const original = structuredClone(f.document); const request = tx(f.document, [f.operation]); const intent = structuredClone(request); const result = applyTransaction(f.document, request); const changed = mapOf(result.document);
    expect(changed).toEqual({ ...f.map, [field]: 7, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); expect(result.inverse.operations).toEqual([{ kind: 'pixel.tilemap.geometry.replace', mapId: f.map.id, changes: { [field]: f.map[field] }, expectedRevision: changed.revision }]); expect(CanvasOperationSchema.safeParse(result.inverse.operations[0]).success).toBe(true);
    const restored = applyTransaction(result.document, result.inverse); const undone = mapOf(restored.document); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt }); const redone = mapOf(applyTransaction(restored.document, restored.inverse).document); expect(redone).toEqual({ ...changed, revision: f.map.revision + 3, updatedAt: redone.updatedAt }); expect(request).toEqual(intent); expect(f.document).toEqual(original);
  });

  it('shrinks finite editable bounds while retaining outside tile chunks, exact keys, geometry and attached metadata', () => {
    const f = mapPropertyFixture(true); const result = applyTransaction(f.document, tx(f.document, [{ kind: 'pixel.tilemap.geometry.replace', mapId: f.map.id, changes: { width: 1, height: 2, tileWidth: 3, tileHeight: 4 }, expectedRevision: f.map.revision }])); const changed = mapOf(result.document);
    expect(changed).toEqual({ ...f.map, width: 1, height: 2, tileWidth: 3, tileHeight: 4, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); expect(changed.layers[f.layer.id].chunks!['21,21']).toEqual(f.layer.chunks!['21,21']); expect(Object.hasOwn(changed.properties, '__proto__')).toBe(true); const undone = mapOf(applyTransaction(result.document, result.inverse).document); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt });
  });

  it('reuses canonical map geometry boundaries, including limits wider than native controls', () => {
    const f = fixture({ width: 16_777_216, height: 16_777_216, tileWidth: 8192, tileHeight: 8192 }); const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(mapOf(result.document)).toMatchObject(f.operation.changes); const undone = mapOf(applyTransaction(result.document, result.inverse).document); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt });
  });

  it.each(['missing-revision', 'negative-revision', 'fractional-revision', 'unknown-operation', 'empty', 'orientation', 'infinite', 'zero', 'fraction', 'nonfinite', 'dimension-overflow', 'tile-overflow', 'null', 'array', 'explicit-undefined', 'mixed-undefined'] as const)('refuses strict incoming %s before mutation', condition => {
    const f = fixture(); const operation: Record<string, unknown> = structuredClone(f.operation);
    if (condition === 'missing-revision') delete operation.expectedRevision; if (condition === 'negative-revision') operation.expectedRevision = -1; if (condition === 'fractional-revision') operation.expectedRevision = 0.5; if (condition === 'unknown-operation') operation.name = 'Cannot rename';
    const changes: Record<string, unknown> = { width: 12 }; if (condition === 'orientation') changes.orientation = 'isometric'; if (condition === 'infinite') changes.infinite = true; if (condition === 'zero') changes.width = 0; if (condition === 'fraction') changes.width = 1.5; if (condition === 'nonfinite') changes.width = Number.POSITIVE_INFINITY; if (condition === 'dimension-overflow') changes.width = 16_777_217; if (condition === 'tile-overflow') changes.tileWidth = 8193; if (condition === 'explicit-undefined') changes.width = undefined; if (condition === 'mixed-undefined') changes.height = undefined;
    operation.changes = condition === 'empty' ? {} : condition === 'null' ? null : condition === 'array' ? [] : changes; const before = structuredClone(f.document); expect(CanvasOperationSchema.safeParse(operation).success).toBe(false); expect(() => applyTransaction(f.document, tx(f.document, [operation as unknown as CanvasOperation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['missing', 'inherited-constructor', 'inherited-proto', 'alias', 'wrong-kind', 'stale'] as const)('requires exact own map/revision for %s', condition => {
    const f = fixture(); if (condition === 'missing') f.operation.mapId = 'missing'; if (condition === 'inherited-constructor') f.operation.mapId = 'constructor'; if (condition === 'inherited-proto') f.operation.mapId = '__proto__'; if (condition === 'alias') f.map.id = 'alias'; if (condition === 'wrong-kind') Object.assign(f.map, { type: 'sprite' }); if (condition === 'stale') f.operation.expectedRevision += 1;
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [f.operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['constructor', 'toString', '__proto__'])('accepts real own map ID %s through inverse', id => {
    const f = fixture(); delete f.document.pixelAssets[f.map.id]; f.map.id = id; Object.defineProperty(f.document.pixelAssets, id, { value: f.map, enumerable: true, writable: true, configurable: true }); f.document.assetIds = f.document.assetIds.map((assetId, index) => index === 0 ? id : assetId); f.document.activeAssetId = id; f.operation.mapId = id;
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = mapOf(result.document); expect(changed).toMatchObject(f.operation.changes); const undone = mapOf(applyTransaction(result.document, result.inverse).document); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt });
  });

  it.each([undefined, Number.NaN, 0, 16_777_217])('refuses a non-restorable prior width %s and retains the native full-map fallback', value => {
    const f = fixture({ width: 12 }); Object.assign(f.map, { width: value }); const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [f.operation]))).toThrow(); expect(f.document).toEqual(before); const operation = mapGeometryReplacementOperation(f.map, f.operation.changes); expect(operation.kind).toBe('pixel.asset.replace'); if (operation.kind !== 'pixel.asset.replace') throw new Error('Expected complete-map fallback'); expect(operation.asset).toEqual({ ...f.map, width: 12 }); expect(operation.expectedRevision).toBe(f.map.revision); expect(f.document).toEqual(before);
  });

  it('keeps geometry metadata editable under painting-layer flags and preserves orientation/storage/attribution', () => {
    const f = fixture(); f.map.orientation = 'isometric'; f.map.infinite = true; for (const layer of Object.values(f.map.layers)) { layer.visible = false; layer.locked = true; } const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = mapOf(result.document); expect(changed).toEqual({ ...f.map, ...f.operation.changes, revision: f.map.revision + 1, updatedAt: changed.updatedAt });
  });

  it('preflights a mixed transaction and rebases only addressed inverse fields against current map revisions', () => {
    const f = fixture({ width: 12 }); const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, { ...f.operation, changes: { width: 0 } }]))).toThrow(); expect(f.document).toEqual(before);
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = mapOf(result.document); const later = applyTransaction(result.document, tx(f.document, [{ ...f.operation, changes: { height: 15 }, expectedRevision: changed.revision }])); expect(() => applyTransaction(later.document, result.inverse)).toThrow(/Revision conflict/); const inverse = rebaseTransactionExpectedRevisions(later.document, result.inverse); expect(inverse.operations[0]).toMatchObject({ changes: { width: f.map.width }, expectedRevision: mapOf(later.document).revision }); const restored = mapOf(applyTransaction(later.document, inverse).document); expect(restored.width).toBe(f.map.width); expect(restored.height).toBe(15);
  });
});
