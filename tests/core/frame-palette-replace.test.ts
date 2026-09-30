import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, canvasOperationInputJsonSchema, createId, createPixelDocument, migrateDocument, nowIso, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';

function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frameIds[0]; const second = 'palette-second'; sprite.frameIds.push(second); sprite.frames[second] = { ...sprite.frames[first], id: second, name: 'Other frame' };
  const cel = Object.values(sprite.cels)[0]; writePixels(cel, [{ x: 3, y: 4, index: 1 }]);
  sprite.cels['palette-second-cel'] = { ...cel, id: 'palette-second-cel', frameId: second, chunks: {}, linkedToCelId: cel.id };
  sprite.paletteOverrides[first] = structuredClone(document.palette); sprite.paletteOverrides[first][1] = { ...sprite.paletteOverrides[first][1], name: ' Original frame name\n ', color: '#12345680' };
  sprite.paletteOverrides[second] = structuredClone(document.palette); sprite.paletteOverrides[second][1].color = '#987654';
  const paletteOverride = structuredClone(document.palette); paletteOverride[0].color = '#12345600'; paletteOverride[1] = { ...paletteOverride[1], name: ' New frame name\n ', color: '#abcdef80' };
  const operation: Extract<CanvasOperation, { kind: 'pixel.frame.palette.replace' }> = { kind: 'pixel.frame.palette.replace', spriteId: sprite.id, frameId: first, paletteOverride, expectedRevision: sprite.revision };
  return { document, sprite, first, second, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Frame palette', createdAt: nowIso(), operations }; }
function observed(document: unknown): PixelSprite { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; }

describe('compact canonical frame palette replacement', () => {
  it.each(['enable', 'edit', 'clear'] as const)('restores exact named palette metadata for %s without touching artwork or another frame', (action) => {
    const f = fixture(); if (action === 'enable') delete f.sprite.paletteOverrides[f.first]; if (action === 'clear') delete f.operation.paletteOverride;
    const before = structuredClone(f.document); const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = observed(result.document);
    expect(changed.paletteOverrides[f.first]).toEqual(f.operation.paletteOverride); expect(changed.paletteOverrides[f.second]).toEqual(f.sprite.paletteOverrides[f.second]);
    expect(changed).toEqual({ ...f.sprite, paletteOverrides: changed.paletteOverrides, revision: f.sprite.revision + 1, updatedAt: changed.updatedAt });
    expect(result.inverse.operations).toEqual([{ kind: 'pixel.frame.palette.replace', spriteId: f.sprite.id, frameId: f.first, paletteOverride: f.sprite.paletteOverrides[f.first], expectedRevision: changed.revision }]);
    expect(result.inverse.operations.every((operation) => CanvasOperationSchema.safeParse(operation).success)).toBe(true); expect(Buffer.byteLength(JSON.stringify(result.inverse))).toBeLessThan(100_000);
    const undone = applyTransaction(result.document, result.inverse); const restored = observed(undone.document);
    expect(restored).toEqual({ ...f.sprite, revision: restored.revision, updatedAt: restored.updatedAt });
    const redone = applyTransaction(undone.document, undone.inverse); expect(observed(redone.document).paletteOverrides).toEqual(changed.paletteOverrides);
    expect(migrateDocument(structuredClone(redone.document))).toEqual(redone.document); expect(f.document).toEqual(before);
  });

  it.each(['missing-sprite', 'missing-frame', 'inherited-frame', 'missing-revision', 'stale', 'negative', 'empty', 'length', 'order', 'identity', 'opaque-zero', 'color', 'name', 'null'] as const)('refuses %s atomically through the direct kernel', (condition) => {
    const f = fixture(); const before = structuredClone(f.document); const operation: any = structuredClone(f.operation);
    if (condition === 'missing-sprite') operation.spriteId = 'absent';
    if (condition === 'missing-frame') operation.frameId = 'absent';
    if (condition === 'inherited-frame') operation.frameId = 'constructor';
    if (condition === 'missing-revision') delete operation.expectedRevision;
    if (condition === 'stale') operation.expectedRevision++;
    if (condition === 'negative') operation.expectedRevision = -1;
    if (condition === 'empty') operation.paletteOverride = [];
    if (condition === 'length') operation.paletteOverride.pop();
    if (condition === 'order') [operation.paletteOverride[1], operation.paletteOverride[2]] = [operation.paletteOverride[2], operation.paletteOverride[1]];
    if (condition === 'identity') operation.paletteOverride[1].id = 'unobserved';
    if (condition === 'opaque-zero') operation.paletteOverride[0].color = '#123456';
    if (condition === 'color') operation.paletteOverride[1].color = 'red';
    if (condition === 'name') operation.paletteOverride[1].name = '';
    if (condition === 'null') operation.paletteOverride = null;
    expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must not apply' }, operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it('rebases sequential set/clear inverses with exact prior frame-specific names', () => {
    const f = fixture(); const result = applyTransaction(f.document, tx(f.document, [f.operation, { ...f.operation, paletteOverride: undefined, expectedRevision: f.sprite.revision + 1 }]));
    expect(observed(result.document).paletteOverrides[f.first]).toBeUndefined();
    const undone = applyTransaction(result.document, result.inverse); expect(observed(undone.document).paletteOverrides).toEqual(f.sprite.paletteOverrides);
    const redone = applyTransaction(undone.document, undone.inverse); expect(observed(redone.document).paletteOverrides).toEqual(observed(result.document).paletteOverrides);
  });

  it('serves a closed bounded palette payload with required revision and exact clear omission', () => {
    const f = fixture(); const schema = canvasOperationInputJsonSchema(f.operation.kind); const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate(f.operation)).toBe(true); expect(CanvasOperationSchema.safeParse(f.operation).success).toBe(true);
    const clear = { ...f.operation }; delete clear.paletteOverride; expect(validate(clear)).toBe(true); expect(CanvasOperationSchema.safeParse(clear).success).toBe(true);
    for (const operation of [{ ...f.operation, extra: true }, { ...f.operation, expectedRevision: undefined }, { ...f.operation, paletteOverride: null }, { ...f.operation, paletteOverride: [{ ...f.operation.paletteOverride![0], extra: true }] }, { ...f.operation, paletteOverride: Array.from({ length: 257 }, (_, i) => ({ id: `entry-${i}`, name: 'Entry', color: '#12345600' })) }]) {
      expect(validate(operation)).toBe(false); expect(CanvasOperationSchema.safeParse(operation).success).toBe(false);
    }
    expect(schema.additionalProperties).toBe(false); expect(new Set(schema.required)).toEqual(new Set(['kind', 'spriteId', 'frameId', 'expectedRevision']));
  });
});
