import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, MAX_TILEMAP_LAYER_OFFSET, applyTransaction, canvasOperationInputJsonSchema, createId, createPixelDocument, migrateDocument, nowIso, rebaseTransactionExpectedRevisions, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite, type PixelTilemap } from '@aidraw/core';

function fixture(kind: 'sprite' | 'tilemap' = 'sprite', group = false, object = false) {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId] as PixelSprite | PixelTilemap;
  let layer = asset.layers[asset.layerIds[0]];
  if (asset.type === 'sprite') {
    const cel = Object.values(asset.cels)[0]; writePixels(cel, [{ x: 2, y: 3, index: 7 }]);
    const frameId = 'linked-frame'; asset.frameIds.push(frameId); asset.frames[frameId] = { ...asset.frames[asset.frameIds[0]], id: frameId };
    asset.cels.linked = { ...cel, id: 'linked', frameId, chunks: {}, linkedToCelId: cel.id }; asset.paletteOverrides[frameId] = structuredClone(document.palette);
  } else {
    const mapLayer = asset.layers[layer.id]; Object.assign(mapLayer, { offsetX: -11, offsetY: 13, parallaxX: 0.75, parallaxY: 1.25 });
    if (object) { mapLayer.type = 'object'; delete mapLayer.chunks; mapLayer.objects = [{ id: 'shape', type: 'rectangle', x: -2.5, y: 4, width: 5, height: 6, properties: { exact: '001' } }]; }
  }
  if (group) { const parent = { ...layer, id: 'group', type: 'group' as const, childIds: [layer.id] }; delete (parent as any).chunks; delete (parent as any).objects; layer.parentId = parent.id; asset.layers[parent.id] = parent; asset.layerIds = [parent.id]; layer = parent; }
  const changes = { name: '  Authored layer  ', visible: false, locked: true, opacity: 0.375, ...(asset.type === 'sprite' ? { blendMode: 'multiply' as const } : {}) };
  const operation = { kind: 'pixel.layer.metadata.replace' as const, assetId: asset.id, layerId: layer.id, changes, expectedRevision: asset.revision };
  return { document, asset, layer, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Layer metadata', createdAt: nowIso(), operations }; }
function assetOf(document: unknown): PixelSprite | PixelTilemap { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelSprite | PixelTilemap; }

describe('compact pixel layer metadata kernel', () => {
  it('keeps bounded map offsets and fractional/zero parallax in one compact exact inverse', () => {
    const f = fixture('tilemap'); const changes = { offsetX: -MAX_TILEMAP_LAYER_OFFSET, offsetY: MAX_TILEMAP_LAYER_OFFSET, parallaxX: -0.375, parallaxY: 0 };
    const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, changes }])); const changed = assetOf(result.document);
    expect(changed).toEqual({ ...f.asset, layers: { ...f.asset.layers, [f.layer.id]: { ...f.layer, ...changes } }, revision: changed.revision, updatedAt: changed.updatedAt });
    expect(result.inverse.operations).toEqual([{ ...f.operation, changes: { offsetX: -11, offsetY: 13, parallaxX: 0.75, parallaxY: 1.25 }, expectedRevision: changed.revision }]);
    expect(assetOf(applyTransaction(result.document, result.inverse).document).layers).toEqual(f.asset.layers); expect(Buffer.byteLength(JSON.stringify(result.inverse))).toBeLessThan(2000);
  });

  it.each(['fractional-x', 'fractional-y', 'low-x', 'high-y', 'nan-offset', 'infinite-offset', 'nan-parallax', 'infinite-parallax', 'sprite-offset-x', 'sprite-offset-y', 'sprite-parallax-x', 'sprite-parallax-y'] as const)('refuses map placement %s atomically', (condition) => {
    const f = fixture(condition.startsWith('sprite-') ? 'sprite' : 'tilemap'); const before = structuredClone(f.document);
    const changes = condition === 'fractional-x' ? { offsetX: 0.5 } : condition === 'fractional-y' ? { offsetY: -0.5 } : condition === 'low-x' ? { offsetX: -MAX_TILEMAP_LAYER_OFFSET - 1 } : condition === 'high-y' ? { offsetY: MAX_TILEMAP_LAYER_OFFSET + 1 } : condition === 'nan-offset' ? { offsetX: Number.NaN } : condition === 'infinite-offset' ? { offsetY: Number.POSITIVE_INFINITY } : condition === 'nan-parallax' ? { parallaxX: Number.NaN } : condition === 'infinite-parallax' ? { parallaxY: Number.NEGATIVE_INFINITY } : condition === 'sprite-offset-x' ? { offsetX: 0 } : condition === 'sprite-offset-y' ? { offsetY: 0 } : condition === 'sprite-parallax-x' ? { parallaxX: 0 } : { parallaxY: 0 };
    expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must not apply' }, { ...f.operation, changes }]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each([{ kind: 'sprite', group: false, object: false }, { kind: 'sprite', group: true, object: false }, { kind: 'tilemap', group: false, object: false }, { kind: 'tilemap', group: true, object: false }, { kind: 'tilemap', group: false, object: true }] as const)('updates only named metadata on $kind group=$group object=$object with exact compact Undo/Redo', ({ kind, group, object }) => {
    const f = fixture(kind, group, object); const before = structuredClone(f.document);
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = assetOf(result.document);
    expect(changed).toEqual({ ...f.asset, layers: { ...f.asset.layers, [f.layer.id]: { ...f.layer, ...f.operation.changes } }, revision: f.asset.revision + 1, updatedAt: changed.updatedAt });
    expect(result.inverse.operations).toEqual([{ ...f.operation, changes: Object.fromEntries(Object.keys(f.operation.changes).map((key) => [key, (f.layer as any)[key]])), expectedRevision: changed.revision }]);
    expect(Buffer.byteLength(JSON.stringify(result.inverse))).toBeLessThan(2000); expect(CanvasOperationSchema.safeParse(result.inverse.operations[0]).success).toBe(true);
    const undone = applyTransaction(result.document, result.inverse); const restored = assetOf(undone.document);
    expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
    expect(assetOf(applyTransaction(undone.document, undone.inverse).document).layers).toEqual(changed.layers);
    expect(migrateDocument(structuredClone(result.document))).toEqual(result.document); expect(f.document).toEqual(before);
  });

  it.each(['constructor', '__proto__'])('updates only an existing own layer with exact %s ID', (id) => {
    const f = fixture(); const previous = f.layer.id; f.layer.id = id; delete f.asset.layers[previous]; Object.defineProperty(f.asset.layers, id, { value: f.layer, enumerable: true, configurable: true, writable: true }); f.asset.layerIds = [id];
    if (f.asset.type === 'sprite') for (const cel of Object.values(f.asset.cels)) cel.layerId = id;
    f.operation.layerId = id; const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(assetOf(result.document).layers[id].name).toBe(f.operation.changes.name);
    expect(assetOf(applyTransaction(result.document, result.inverse).document).layers).toEqual(f.asset.layers);
  });

  it.each(['missing-asset', 'wrong-asset-type', 'missing-layer', 'inherited-layer', 'missing-revision', 'stale-revision', 'negative-revision', 'fractional-revision', 'empty', 'null', 'undefined-field', 'extra-field', 'type-field', 'hierarchy-field', 'chunk-field', 'revision-field', 'empty-name', 'long-name', 'numeric-name', 'numeric-visible', 'null-lock', 'negative-opacity', 'high-opacity', 'nan-opacity', 'infinite-opacity', 'unknown-blend', 'map-blend'] as const)('refuses %s before any transaction mutation', (condition) => {
    const f = fixture(condition === 'map-blend' ? 'tilemap' : 'sprite'); const operation: any = structuredClone(f.operation); const before = structuredClone(f.document);
    if (condition === 'missing-asset') operation.assetId = 'absent';
    if (condition === 'wrong-asset-type') (f.asset as any).type = 'tileset';
    if (condition === 'missing-layer') operation.layerId = 'absent';
    if (condition === 'inherited-layer') operation.layerId = 'constructor';
    if (condition === 'missing-revision') delete operation.expectedRevision;
    if (condition === 'stale-revision') operation.expectedRevision++;
    if (condition === 'negative-revision') operation.expectedRevision = -1;
    if (condition === 'fractional-revision') operation.expectedRevision = 0.5;
    if (condition === 'empty') operation.changes = {};
    if (condition === 'null') operation.changes = null;
    if (condition === 'undefined-field') operation.changes.locked = undefined;
    if (condition === 'extra-field') operation.changes.extra = true;
    if (condition === 'type-field') operation.changes.type = 'group';
    if (condition === 'hierarchy-field') operation.changes.parentId = 'other';
    if (condition === 'chunk-field') operation.changes.chunks = {};
    if (condition === 'revision-field') operation.changes.revision = 99;
    if (condition === 'empty-name') operation.changes.name = '';
    if (condition === 'long-name') operation.changes.name = 'x'.repeat(201);
    if (condition === 'numeric-name') operation.changes.name = 1;
    if (condition === 'numeric-visible') operation.changes.visible = 1;
    if (condition === 'null-lock') operation.changes.locked = null;
    if (condition === 'negative-opacity') operation.changes.opacity = -0.1;
    if (condition === 'high-opacity') operation.changes.opacity = 1.1;
    if (condition === 'nan-opacity') operation.changes.opacity = Number.NaN;
    if (condition === 'infinite-opacity') operation.changes.opacity = Number.POSITIVE_INFINITY;
    if (condition === 'unknown-blend') operation.changes.blendMode = 'unsupported';
    if (condition === 'map-blend') operation.changes.blendMode = 'normal';
    const source = condition === 'wrong-asset-type' ? structuredClone(f.document) : before;
    expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must not apply' }, operation]))).toThrow(); expect(f.document).toEqual(source);
  });

  it('rebases sequential metadata inverses after later revision changes without retargeting fields', () => {
    const f = fixture(); const one = applyTransaction(f.document, tx(f.document, [f.operation])); const first = assetOf(one.document);
    const two = applyTransaction(one.document, tx(f.document, [{ ...f.operation, changes: { opacity: 0.75 }, expectedRevision: first.revision }]));
    const undoTwo = applyTransaction(two.document, rebaseTransactionExpectedRevisions(two.document, two.inverse));
    const undoOne = applyTransaction(undoTwo.document, rebaseTransactionExpectedRevisions(undoTwo.document, one.inverse));
    expect(assetOf(undoOne.document).layers).toEqual(f.asset.layers);
  });

  it('serves closed, nonempty scalar metadata with required owner revision', () => {
    const f = fixture(); const schema = canvasOperationInputJsonSchema(f.operation.kind); const validate = new Ajv2020({ strict: false }).compile(schema);
    for (const changes of [{ name: '  Exact text  ' }, { visible: false }, { locked: true }, { opacity: 0 }, { blendMode: 'soft-light' }, { offsetX: -MAX_TILEMAP_LAYER_OFFSET }, { offsetY: MAX_TILEMAP_LAYER_OFFSET }, { parallaxX: -0.375 }, { parallaxY: 0 }, f.operation.changes]) { const operation = { ...f.operation, changes }; expect(validate(operation)).toBe(true); expect(CanvasOperationSchema.safeParse(operation).success).toBe(true); }
    for (const operation of [{ ...f.operation, expectedRevision: undefined }, { ...f.operation, extra: true }, { ...f.operation, changes: {} }, { ...f.operation, changes: { opacity: 2 } }, { ...f.operation, changes: { name: '' } }, { ...f.operation, changes: { visible: true, chunks: {} } }, { ...f.operation, changes: { offsetX: 0.5 } }, { ...f.operation, changes: { offsetY: MAX_TILEMAP_LAYER_OFFSET + 1 } }]) { expect(validate(operation)).toBe(false); expect(CanvasOperationSchema.safeParse(operation).success).toBe(false); }
    expect(schema.additionalProperties).toBe(false); expect(new Set(schema.required)).toEqual(new Set(['kind', 'assetId', 'layerId', 'changes', 'expectedRevision']));
  });
});
