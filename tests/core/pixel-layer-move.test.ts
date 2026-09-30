import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, canvasOperationInputJsonSchema, createId, createPixelDocument, createPixelTileset, nowIso, rebaseTransactionExpectedRevisions, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite, type PixelTilemap } from '@aidraw/core';

function fixture(kind: 'sprite' | 'tilemap' = 'sprite') {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId] as PixelSprite | PixelTilemap;
  const leaf = asset.layers[asset.layerIds[0]];
  const other = { ...structuredClone(leaf), id: 'other', name: 'Other' };
  const child = { ...structuredClone(leaf), id: 'child', parentId: 'group', name: 'Child' };
  const nested = { ...structuredClone(leaf), id: 'nested', type: 'group' as const, parentId: 'group', childIds: [] };
  const group = { ...structuredClone(leaf), id: 'group', type: 'group' as const, childIds: [child.id, nested.id] };
  for (const layer of [other, child]) if ('chunks' in layer) layer.chunks = {};
  for (const layer of [group, nested]) if ('chunks' in layer) delete layer.chunks;
  for (const layer of [other, child, nested, group]) asset.layers[layer.id] = layer;
  asset.layerIds.push(other.id, group.id);
  if (asset.type === 'sprite') {
    const cel = Object.values(asset.cels)[0]; asset.cels.linked = { ...cel, id: 'linked', layerId: child.id, chunks: {}, linkedToCelId: cel.id };
    asset.tags = [{ id: 'tag', name: 'Keep', fromFrameId: asset.frameIds[0], toFrameId: asset.frameIds[0], direction: 'ping-pong', color: '#12345680' }]; asset.paletteOverrides[asset.frameIds[0]] = structuredClone(document.palette);
  } else { Object.assign(asset.layers[child.id], { type: 'object', objects: [{ id: 'shape', type: 'rectangle', x: -1.5, y: 4, width: 5, height: 6, properties: { exact: '001' } }], offsetX: -11, parallaxX: 0.375 }); delete asset.layers[child.id].chunks; }
  const operation = { kind: 'pixel.layer.move' as const, assetId: asset.id, layerId: leaf.id, parentId: group.id, index: 0, expectedRevision: asset.revision };
  return { document, asset, leaf, other, child, nested, group, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Move layer', createdAt: nowIso(), operations }; }
function assetOf(document: unknown): PixelSprite | PixelTilemap { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelSprite | PixelTilemap; }

describe('canonical pixel layer movement', () => {
  for (const kind of ['sprite', 'tilemap'] as const) {
    it.each(['root-index', 'root-append', 'root-clamp', 'into-group', 'child-reorder', 'out-of-group'] as const)(`${kind} %s changes only authored hierarchy with a compact exact inverse`, (mode) => {
      const f = fixture(kind); const before = structuredClone(f.document);
      const layerId = mode === 'child-reorder' || mode === 'out-of-group' ? f.child.id : f.leaf.id;
      const parentId = mode === 'into-group' || mode === 'child-reorder' ? f.group.id : undefined;
      const index = mode === 'root-index' || mode === 'child-reorder' ? 1 : mode === 'root-clamp' ? 999 : mode === 'root-append' ? undefined : 0;
      const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, layerId, parentId, index }])); const changed = assetOf(result.document);
      const layers = structuredClone(f.asset.layers); layers[layerId].parentId = parentId;
      let roots = [...f.asset.layerIds];
      if (mode === 'root-index') roots = [f.other.id, f.leaf.id, f.group.id];
      if (mode === 'root-append' || mode === 'root-clamp') roots = [f.other.id, f.group.id, f.leaf.id];
      if (mode === 'into-group') { roots = [f.other.id, f.group.id]; layers[f.group.id].childIds = [f.leaf.id, f.child.id, f.nested.id]; }
      if (mode === 'child-reorder') layers[f.group.id].childIds = [f.nested.id, f.child.id];
      if (mode === 'out-of-group') { roots.unshift(f.child.id); layers[f.group.id].childIds = [f.nested.id]; }
      expect(changed).toEqual({ ...f.asset, layers, layerIds: roots, revision: f.asset.revision + 1, updatedAt: changed.updatedAt });
      expect(result.inverse.operations[0].kind).toBe('pixel.layer.move'); expect(Buffer.byteLength(JSON.stringify(result.inverse))).toBeLessThan(2000); expect(CanvasOperationSchema.safeParse(result.inverse.operations[0]).success).toBe(true);
      const undone = applyTransaction(result.document, result.inverse); const restored = assetOf(undone.document); expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
      const redone = assetOf(applyTransaction(undone.document, rebaseTransactionExpectedRevisions(undone.document, tx(f.document, [{ ...f.operation, layerId, parentId, index }]))).document); expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt }); expect(f.document).toEqual(before);
    });

    it.each(['duplicate-root', 'stray-child', 'orphan-source', 'missing-child-list'] as const)(`${kind} %s retains the exact complete-asset inverse`, (legacy) => {
      const f = fixture(kind);
      if (legacy === 'duplicate-root') f.asset.layerIds.push(f.leaf.id);
      if (legacy === 'stray-child') f.group.childIds.push(f.leaf.id);
      if (legacy === 'orphan-source') f.asset.layerIds = f.asset.layerIds.filter((id) => id !== f.leaf.id);
      if (legacy === 'missing-child-list') delete (f.group as { childIds?: string[] }).childIds;
      const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(result.inverse.operations[0]).toMatchObject({ kind: 'pixel.asset.replace', asset: f.asset });
      const restored = assetOf(applyTransaction(result.document, result.inverse, { allowCompatibilityObjects: true }).document); expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
    });

    it(`${kind} uses own authored prototype-name groups and refuses inherited source/target names`, () => {
      const f = fixture(kind); const prototypeId: string = 'constructor'; Object.defineProperty(f.asset.layers, prototypeId, { value: { ...f.group, id: prototypeId, childIds: [] }, enumerable: true, configurable: true, writable: true }); f.asset.layerIds.push(prototypeId);
      const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, parentId: prototypeId }])); expect(assetOf(result.document).layers[prototypeId].childIds).toEqual([f.leaf.id]);
      const restored = assetOf(applyTransaction(result.document, result.inverse).document); expect(restored.layers).toEqual(f.asset.layers);
      for (const operation of [{ ...f.operation, layerId: 'toString' }, { ...f.operation, parentId: 'toString' }]) expect(() => applyTransaction(f.document, tx(f.document, [operation]))).toThrow();
    });
  }

  it.each(['missing-revision', 'negative-revision', 'fractional-revision', 'stale', 'missing-asset', 'wrong-asset', 'missing-layer', 'missing-parent', 'leaf-parent', 'self', 'descendant', 'negative-index', 'fractional-index', 'nan-index', 'infinite-index', 'null-parent', 'empty-parent', 'unknown-field'] as const)('refuses %s before any transaction mutation', (invalid) => {
    const f = fixture(); const operation: any = structuredClone(f.operation);
    if (invalid === 'missing-revision') delete operation.expectedRevision;
    if (invalid === 'negative-revision') operation.expectedRevision = -1;
    if (invalid === 'fractional-revision') operation.expectedRevision = 0.5;
    if (invalid === 'stale') operation.expectedRevision++;
    if (invalid === 'missing-asset') operation.assetId = 'missing';
    if (invalid === 'wrong-asset') { const tileset = createPixelTileset('Tiles', f.asset.id, 16, 16, 1, 1); f.document.pixelAssets[tileset.id] = tileset; f.document.assetIds.push(tileset.id); operation.assetId = tileset.id; }
    if (invalid === 'missing-layer') operation.layerId = 'missing';
    if (invalid === 'missing-parent') operation.parentId = 'missing';
    if (invalid === 'leaf-parent') operation.parentId = f.other.id;
    if (invalid === 'self') operation.parentId = f.leaf.id;
    if (invalid === 'descendant') { operation.layerId = f.group.id; operation.parentId = f.nested.id; }
    if (invalid === 'negative-index') operation.index = -1;
    if (invalid === 'fractional-index') operation.index = 0.5;
    if (invalid === 'nan-index') operation.index = Number.NaN;
    if (invalid === 'infinite-index') operation.index = Infinity;
    if (invalid === 'null-parent') operation.parentId = null;
    if (invalid === 'empty-parent') operation.parentId = '';
    if (invalid === 'unknown-field') operation.chunks = {};
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must not apply' }, operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it('serves a closed movement schema with required owner revision and bounded integer positions', () => {
    const f = fixture(); const schema = canvasOperationInputJsonSchema(f.operation.kind); const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(schema).toMatchObject({ additionalProperties: false, required: expect.arrayContaining(['kind', 'assetId', 'layerId', 'expectedRevision']) });
    for (const operation of [f.operation, { ...f.operation, parentId: undefined, index: undefined }]) expect(validate(operation)).toBe(true);
    for (const operation of [{ ...f.operation, expectedRevision: undefined }, { ...f.operation, index: -1 }, { ...f.operation, index: 0.5 }, { ...f.operation, parentId: null }, { ...f.operation, chunks: {} }]) expect(validate(operation)).toBe(false);
  });

  it('rebases sequential move inverses on their simulated current asset revisions', () => {
    const f = fixture(); const result = applyTransaction(f.document, tx(f.document, [f.operation, { ...f.operation, layerId: f.other.id, index: 1, expectedRevision: f.asset.revision + 1 }]));
    const restored = assetOf(applyTransaction(result.document, rebaseTransactionExpectedRevisions(result.document, result.inverse)).document); expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });
});
