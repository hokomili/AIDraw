import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, canvasOperationInputJsonSchema, createId, createPixelDocument, migrateDocument, nowIso, type PixelDocument, type PixelTilemap } from '@aidraw/core';

function fixture() {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  map.properties = { ['__proto__']: 'retained', constructor: false, '  exact  ': '00123', '': '' };
  return { document, map };
}
function properties(document: PixelDocument) { return (document.pixelAssets[document.activeAssetId] as PixelTilemap).properties; }

describe('exact scalar property records', () => {
  it('retains every own scalar key through canonical Undo/Redo and recovery without changing prototypes', () => {
    const f = fixture(); const before = structuredClone(f.map.properties); const next = { ...before, ['__proto__']: true };
    const applied = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label: 'Edit exact property', createdAt: nowIso(), expectedDocumentRevision: f.document.revision, operations: [{ kind: 'pixel.asset.replace', asset: { ...f.map, properties: next }, expectedRevision: f.map.revision }] });
    const undone = applyTransaction(applied.document, applied.inverse); const redone = applyTransaction(undone.document, undone.inverse);
    expect(properties(undone.document as PixelDocument)).toEqual(before);
    for (const source of [applied.document, redone.document]) {
      const recovered = migrateDocument(structuredClone(source)) as PixelDocument; const result = properties(recovered);
      expect(result).toEqual(next); expect(Object.hasOwn(result, '__proto__')).toBe(true); expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    }
    expect(f.map.properties).toEqual(before); expect(Object.getPrototypeOf(f.map.properties)).toBe(Object.prototype);
  });

  it('refuses nonscalar reserved-key values at canonical admission and native recovery', () => {
    for (const invalid of [null, {}, [], Number.NaN, Number.POSITIVE_INFINITY]) {
      const f = fixture(); const value = { ...f.map, properties: { ['__proto__']: invalid } };
      expect(CanvasOperationSchema.safeParse({ kind: 'pixel.asset.replace', asset: value, expectedRevision: f.map.revision }).success).toBe(false);
      (f.document.pixelAssets as Record<string, unknown>)[f.map.id] = value;
      expect(() => migrateDocument(f.document)).toThrow('Invalid persisted pixel asset metadata.');
    }
  });

  it('serves the same scalar record contract and admits exact own keys through its JSON Schema', () => {
    const schema = canvasOperationInputJsonSchema('pixel.asset.add'); const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
    const f = fixture(); expect(validate({ kind: 'pixel.asset.add', asset: f.map })).toBe(true);
    for (const invalid of [null, {}, []]) expect(validate({ kind: 'pixel.asset.add', asset: { ...f.map, properties: { ['__proto__']: invalid } } })).toBe(false);
    const branches = ((schema.properties as Record<string, unknown>).asset as { oneOf: Array<{ properties: { type: { const: string }; properties?: unknown } }> }).oneOf;
    expect(branches.find((branch) => branch.properties.type.const === 'tilemap')?.properties.properties).toEqual({ type: 'object', propertyNames: { type: 'string' }, additionalProperties: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] } });
  });
});
