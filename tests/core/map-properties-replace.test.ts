import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, migrateDocument, nowIso, rebaseTransactionExpectedRevisions, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { mapPropertyReplacementOperation } from '../../src/common/map-property-replacement';

function fixture() {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  map.name = 'Retained map name'; map.properties = JSON.parse('{"numericText":"00123","enabled":false,"speed":2.5,"__proto__":"before","constructor":true,"  spaced  ":"exact"," ":0,"":"empty key"}');
  const properties = JSON.parse('{"numericText":"0005","enabled":true,"speed":-2.25,"__proto__":"after","constructor":false,"  spaced  ":false," ":"blank","":""}');
  const operation = { kind: 'pixel.tilemap.properties.replace' as const, mapId: map.id, properties: properties as PixelTilemap['properties'], expectedRevision: map.revision }; return { document, map, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Map properties', createdAt: nowIso(), operations }; }
function mapOf(document: unknown): PixelTilemap { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelTilemap; }

describe('compact canonical map custom properties', () => {
  it('preserves exact keys/scalar types and untouched map fields through compact inverse and redo', () => {
    const f = fixture(); const before = structuredClone(f.document); const request = tx(f.document, [f.operation]); const originalRequest = structuredClone(request);
    const result = applyTransaction(f.document, request); const changed = mapOf(result.document);
    expect(changed).toEqual({ ...f.map, properties: f.operation.properties, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); expect(Object.keys(changed.properties)).toEqual(Object.keys(f.operation.properties)); expect(Object.hasOwn(changed.properties, '__proto__')).toBe(true); expect(changed.properties.__proto__).toBe('after');
    expect(result.inverse.operations).toEqual([{ kind: 'pixel.tilemap.properties.replace', mapId: f.map.id, properties: f.map.properties, expectedRevision: changed.revision }]); expect(CanvasOperationSchema.safeParse(result.inverse.operations[0]).success).toBe(true);
    const restored = applyTransaction(result.document, result.inverse); const undone = mapOf(restored.document); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt }); expect(Object.keys(undone.properties)).toEqual(Object.keys(f.map.properties));
    const redone = mapOf(applyTransaction(restored.document, restored.inverse).document); expect(redone).toEqual({ ...changed, revision: f.map.revision + 3, updatedAt: redone.updatedAt });
    expect(() => migrateDocument(structuredClone(result.document))).not.toThrow(); expect(f.document).toEqual(before); expect(request).toEqual(originalRequest);
  });

  it('deletes every property without changing artwork, attachments, order or name', () => {
    const f = fixture(); const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, properties: {} }])); const changed = mapOf(result.document); expect(changed).toEqual({ ...f.map, properties: {}, revision: changed.revision, updatedAt: changed.updatedAt }); expect(mapOf(applyTransaction(result.document, result.inverse).document).properties).toEqual(f.map.properties);
  });

  it.each(['missing-revision', 'negative-revision', 'fractional-revision', 'unknown-field', 'null', 'array', 'nested-object', 'nested-array', 'nonfinite', 'undefined', 'reserved-nested'] as const)('rejects strict incoming %s before mutation', condition => {
    const f = fixture(); const operation = structuredClone(f.operation) as unknown as Record<string, unknown>;
    if (condition === 'missing-revision') delete operation.expectedRevision; if (condition === 'negative-revision') operation.expectedRevision = -1; if (condition === 'fractional-revision') operation.expectedRevision = 0.5; if (condition === 'unknown-field') operation.name = 'Cannot rename map'; if (condition === 'null') operation.properties = null; if (condition === 'array') operation.properties = [];
    const properties = operation.properties as Record<string, unknown>;
    if (condition === 'nested-object') properties.value = {}; if (condition === 'nested-array') properties.value = []; if (condition === 'nonfinite') properties.value = Number.POSITIVE_INFINITY; if (condition === 'undefined') properties.value = undefined; if (condition === 'reserved-nested') Object.defineProperty(properties, '__proto__', { value: {}, enumerable: true, writable: true, configurable: true });
    const before = structuredClone(f.document); expect(CanvasOperationSchema.safeParse(operation).success).toBe(false); expect(() => applyTransaction(f.document, tx(f.document, [operation as unknown as CanvasOperation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['missing', 'inherited-constructor', 'inherited-proto', 'aliased', 'wrong-kind', 'stale'] as const)('requires the exact owned map and revision for %s', condition => {
    const f = fixture(); const operation = structuredClone(f.operation);
    if (condition === 'missing') operation.mapId = 'missing'; if (condition === 'inherited-constructor') operation.mapId = 'constructor'; if (condition === 'inherited-proto') operation.mapId = '__proto__'; if (condition === 'aliased') f.map.id = 'alias'; if (condition === 'wrong-kind') Object.assign(f.map, { type: 'sprite' }); if (condition === 'stale') operation.expectedRevision += 1;
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['nested-object', 'nested-array', 'nonfinite', 'undefined', 'reserved-nested'] as const)('refuses non-restorable prior %s and retains the native complete-map fallback', condition => {
    const f = fixture(); const prior = f.map.properties as Record<string, unknown>;
    if (condition === 'nested-object') prior.value = {}; if (condition === 'nested-array') prior.value = []; if (condition === 'nonfinite') prior.value = Number.NaN; if (condition === 'undefined') prior.value = undefined; if (condition === 'reserved-nested') Object.defineProperty(prior, '__proto__', { value: {}, enumerable: true, writable: true, configurable: true });
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [f.operation]))).toThrow(); expect(f.document).toEqual(before);
    const operation = mapPropertyReplacementOperation(f.map, f.operation.properties); expect(operation.kind).toBe('pixel.asset.replace'); if (operation.kind !== 'pixel.asset.replace') throw new Error('Expected full-map fallback'); expect(operation.asset).toEqual({ ...f.map, properties: f.operation.properties }); expect(operation.expectedRevision).toBe(f.map.revision); expect(f.document).toEqual(before);
  });

  it('preflights a mixed transaction atomically and rebases a strict inverse against current map revision', () => {
    const f = fixture(); const before = structuredClone(f.document); const invalid = { ...f.operation, properties: { value: [] } } as unknown as CanvasOperation;
    expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, invalid]))).toThrow(); expect(f.document).toEqual(before);
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = mapOf(result.document); const layerId = changed.layerIds[0]; const later = applyTransaction(result.document, tx(f.document, [{ kind: 'pixel.layer.metadata.replace', assetId: changed.id, layerId, changes: { name: 'Later layer name' }, expectedRevision: changed.revision }]));
    expect(() => applyTransaction(later.document, result.inverse)).toThrow(/Revision conflict/); const inverse = rebaseTransactionExpectedRevisions(later.document, result.inverse); expect(inverse.operations[0]).toMatchObject({ expectedRevision: mapOf(later.document).revision }); const restored = mapOf(applyTransaction(later.document, inverse).document); expect(restored.properties).toEqual(f.map.properties); expect(restored.layers).toEqual(mapOf(later.document).layers);
  });

  it('keeps map metadata editing available when painting layers are hidden and locked', () => {
    const f = fixture(); for (const layer of Object.values(f.map.layers)) { layer.visible = false; layer.locked = true; } const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(mapOf(result.document).properties).toEqual(f.operation.properties); expect(mapOf(result.document).layers).toEqual(f.map.layers);
  });

  it.each(['constructor', 'toString', '__proto__'])('accepts the real own map ID %s with an exact inverse', id => {
    const f = fixture(); const oldId = f.map.id; delete f.document.pixelAssets[oldId]; f.map.id = id; Object.defineProperty(f.document.pixelAssets, id, { value: f.map, enumerable: true, writable: true, configurable: true }); f.document.assetIds = [id]; f.document.activeAssetId = id; f.operation.mapId = id;
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(mapOf(result.document).properties).toEqual(f.operation.properties); expect(mapOf(applyTransaction(result.document, result.inverse).document).properties).toEqual(f.map.properties);
  });
});
