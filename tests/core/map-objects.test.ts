import { applyTransaction, CanvasOperationSchema, createId, createPixelDocument, createPixelSprite, HUMAN_ACTOR, MapObjectsInputSchema, nowIso, rebaseTransactionExpectedRevisions, requireWritableMapObjectLayer, type CanvasOperation, type CanvasTransaction, type MapObject, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it } from 'vitest';

function fixture() {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const tileLayer = map.layers[map.layerIds[0]];
  const old: MapObject[] = [{ id: 'shape', type: 'rectangle', x: -4, y: 7, width: 9, height: 13, properties: { exact: '入口', enabled: true, count: 0 } }, { id: 'tile', type: 'tile', gid: 0xa0000017, x: -12, y: 2, width: 16, height: 32, rotation: -17, name: 'Tile', className: 'Portal', properties: { exact: 'false' } }];
  const layer = { ...structuredClone(tileLayer), id: 'objects', type: 'object' as const, objects: old, parentId: 'group' }; delete layer.chunks;
  const group = { ...structuredClone(tileLayer), id: 'group', type: 'group' as const, childIds: [layer.id] }; delete group.chunks;
  map.layers[layer.id] = layer; map.layers[group.id] = group; map.layerIds.push(group.id);
  const operation = { kind: 'pixel.tilemap.objects.replace' as const, mapId: map.id, layerId: layer.id, objects: [old[1], { ...old[0], x: 20 }], expectedRevision: map.revision };
  return { document, map, tileLayer, layer, group, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Replace map objects', createdAt: nowIso(), operations }; }
const mapOf = (document: unknown) => { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelTilemap; };

describe('canonical map object replacement', () => {
  it.each(['replace', 'append', 'delete', 'clear'] as const)('preserves complete unrelated records and exact order for %s with an array-only Undo/Redo', (action) => {
    const f = fixture(); const before = structuredClone(f.document);
    const objects: MapObject[] = action === 'append' ? [...f.layer.objects, { id: 'new', type: 'ellipse', x: 0, y: 0, width: 0, height: 0, properties: {} }] : action === 'delete' ? [f.layer.objects[1]] : action === 'clear' ? [] : f.operation.objects;
    const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, objects }])); const map = mapOf(result.document);
    expect(map).toEqual({ ...f.map, layers: { ...f.map.layers, [f.layer.id]: { ...f.layer, objects } }, revision: f.map.revision + 1, updatedAt: map.updatedAt });
    expect(result.inverse.operations).toEqual([{ ...f.operation, objects: f.layer.objects, expectedRevision: map.revision }]);
    const undone = applyTransaction(result.document, result.inverse); expect(mapOf(undone.document).layers).toEqual(f.map.layers);
    expect(mapOf(applyTransaction(undone.document, undone.inverse).document).layers).toEqual(map.layers); expect(f.document).toEqual(before);
  });
  it.each(['rectangle', 'ellipse', 'polygon', 'polyline', 'tile'] as const)('uses the shared strict %s record envelope, including typed properties', (type) => {
    const f = fixture(); const object: MapObject = type === 'tile' ? { ...f.layer.objects[1] as Extract<MapObject, { type: 'tile' }>, gid: 0x80000033 } : { ...f.layer.objects[0] as Exclude<MapObject, { type: 'tile' }>, type, points: [{ x: -3, y: 4 }, { x: 5, y: 7 }], properties: { constructor: 'authored', flag: false, n: -2 } };
    const operation = { ...f.operation, objects: [object] }; expect(CanvasOperationSchema.safeParse(operation).success).toBe(true);
    expect(mapOf(applyTransaction(f.document, tx(f.document, [operation])).document).layers[f.layer.id].objects).toEqual([object]);
  });
  it.each(['revision absent', 'revision stale', 'revision fractional', 'extra field', 'duplicate id', 'empty id', 'missing dimensions', 'missing points', 'extra object field', 'non-scalar property', 'nonfinite property', 'zero gid', 'reserved gid bit', 'fractional gid', 'missing tile name'] as const)('atomically refuses %s at the input and direct reducer boundary', (condition) => {
    const f = fixture(); const operation = structuredClone(f.operation) as any;
    if (condition === 'revision absent') delete operation.expectedRevision;
    if (condition === 'revision stale') operation.expectedRevision++;
    if (condition === 'revision fractional') operation.expectedRevision = 0.5;
    if (condition === 'extra field') operation.extra = true;
    if (condition === 'duplicate id') operation.objects.push(structuredClone(operation.objects[0]));
    if (condition === 'empty id') operation.objects[0].id = '';
    if (condition === 'missing dimensions') delete operation.objects[1].width;
    if (condition === 'missing points') operation.objects[1].type = 'polygon';
    if (condition === 'extra object field') operation.objects[1].creator = 'forged';
    if (condition === 'non-scalar property') operation.objects[1].properties.nested = { value: 2 };
    if (condition === 'nonfinite property') operation.objects[1].properties.value = Infinity;
    if (condition === 'zero gid') operation.objects[0].gid = 0;
    if (condition === 'reserved gid bit') operation.objects[0].gid = 0x10000001;
    if (condition === 'fractional gid') operation.objects[0].gid = 1.5;
    if (condition === 'missing tile name') delete operation.objects[0].name;
    const before = structuredClone(f.document); expect(CanvasOperationSchema.safeParse(operation).success).toBe(condition === 'revision stale');
    expect(() => applyTransaction(f.document, tx(f.document, [operation]))).toThrow(); expect(f.document).toEqual(before);
  });
  it('retains the existing 100,000 per-layer object input limit', () => {
    const f = fixture(); const objects = Array.from({ length: 100_001 }, (_, index) => ({ ...f.layer.objects[0], id: String(index) }));
    expect(CanvasOperationSchema.safeParse({ ...f.operation, objects }).success).toBe(false);
    const result = MapObjectsInputSchema.safeParse(objects); expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.some((issue) => issue.code === 'too_big')).toBe(true);
  });
  it.each(['missing layer', 'inherited layer', 'wrong layer', 'hidden layer', 'locked layer', 'hidden group', 'locked group', 'missing parent', 'inherited parent', 'non-group parent', 'cycle', 'wrong asset', 'inherited asset'] as const)('atomically refuses %s without changing any earlier mixed operation', (condition) => {
    const f = fixture(); let operation = f.operation;
    if (condition === 'missing layer') operation = { ...operation, layerId: 'missing' };
    if (condition === 'inherited layer') operation = { ...operation, layerId: 'constructor' };
    if (condition === 'wrong layer') operation = { ...operation, layerId: f.tileLayer.id };
    if (condition === 'hidden layer') f.layer.visible = false;
    if (condition === 'locked layer') f.layer.locked = true;
    if (condition === 'hidden group') f.group.visible = false;
    if (condition === 'locked group') f.group.locked = true;
    if (condition === 'missing parent') f.layer.parentId = 'missing';
    if (condition === 'inherited parent') f.layer.parentId = 'constructor';
    if (condition === 'non-group parent') f.layer.parentId = f.tileLayer.id;
    if (condition === 'cycle') f.group.parentId = f.group.id;
    if (condition === 'wrong asset') { const sprite = createPixelSprite('Wrong asset'); f.document.pixelAssets[sprite.id] = sprite; f.document.assetIds.push(sprite.id); operation = { ...operation, mapId: sprite.id }; }
    if (condition === 'inherited asset') operation = { ...operation, mapId: 'constructor' };
    const before = structuredClone(f.document);
    expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Should roll back' }, operation]))).toThrow(); expect(f.document).toEqual(before);
  });
  it.each(['constructor', '__proto__'] as const)('addresses an owned %s layer instead of inherited data', (id) => {
    const f = fixture(); const old = f.layer.id; delete f.map.layers[old]; f.layer.id = id;
    Object.defineProperty(f.map.layers, id, { value: f.layer, enumerable: true, writable: true, configurable: true }); f.group.childIds = [id];
    expect(requireWritableMapObjectLayer(f.map, id)).toBe(f.layer);
    const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, layerId: id }])); expect(mapOf(result.document).layers[id].objects).toEqual(f.operation.objects);
    expect(mapOf(applyTransaction(result.document, result.inverse).document).layers).toEqual(f.map.layers);
  });
  it.each(['absent array', 'legacy field', 'legacy dimensions', 'duplicate IDs'] as const)('refuses %s when its prior array cannot have a strict exact inverse', (condition) => {
    const f = fixture(); if (condition === 'absent array') delete (f.layer as any).objects;
    if (condition === 'legacy field') (f.layer.objects[0] as any).legacy = { value: true };
    if (condition === 'legacy dimensions') delete (f.layer.objects[0] as any).width;
    if (condition === 'duplicate IDs') f.layer.objects.push(structuredClone(f.layer.objects[0]));
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [{ ...f.operation, objects: [] }]))).toThrow(); expect(f.document).toEqual(before);
  });
  it('keeps authored array order through two sequential replacements and inverse revision rebasing', () => {
    const f = fixture(); const second = { ...f.operation, objects: [], expectedRevision: f.map.revision + 1 };
    const result = applyTransaction(f.document, tx(f.document, [f.operation, second])); expect(result.inverse.operations.map((operation) => (operation as typeof second).expectedRevision)).toEqual([2, 3]);
    expect(mapOf(applyTransaction(result.document, result.inverse).document).layers).toEqual(f.map.layers);
    const rebased = rebaseTransactionExpectedRevisions(result.document, tx(f.document, [f.operation])); expect((rebased.operations[0] as typeof f.operation).expectedRevision).toBe(2);
  });
});
