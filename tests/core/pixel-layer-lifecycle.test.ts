import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, canvasOperationInputJsonSchema, createId, createPixelDocument, duplicatePixelFrame, nowIso, rebaseTransactionExpectedRevisions, resolvePixelCel, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite, type PixelTilemap } from '@aidraw/core';
import { planNativePixelLayerAddition } from '../../src/common/pixel-layer-add';

const kinds = [['sprite', 'pixel'], ['sprite', 'group'], ['tilemap', 'tile'], ['tilemap', 'object'], ['tilemap', 'group']] as const;
function fixture(kind: 'sprite' | 'tilemap' = 'sprite', layerKind: 'pixel' | 'tile' | 'object' | 'group' = 'pixel') {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId] as PixelSprite | PixelTilemap;
  if (asset.type === 'sprite') {
    const extra = duplicatePixelFrame(asset, asset.frameIds[0], { actorId: HUMAN_ACTOR.id, timestamp: nowIso() }); asset.frameIds.splice(extra.index, 0, extra.frame.id); asset.frames[extra.frame.id] = extra.frame; for (const cel of extra.cels) asset.cels[cel.id] = cel;
    writePixels(Object.values(asset.cels)[0], [{ x: 1, y: 2, index: 7 }]); asset.paletteOverrides[asset.frameIds[0]] = structuredClone(document.palette);
  }
  const operation = planNativePixelLayerAddition(asset, layerKind);
  if (layerKind === 'pixel') for (const cel of operation.cels) writePixels(cel, [{ x: 3, y: 4, index: 2 }]);
  if (layerKind === 'object' && 'objects' in operation.layer) operation.layer.objects = [{ id: 'shape', type: 'rectangle', x: -1.5, y: 4, width: 5, height: 6, properties: { exact: '001' } }];
  return { document, asset, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Layer lifecycle', createdAt: nowIso(), operations }; }
function assetOf(document: unknown): PixelSprite | PixelTilemap { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelSprite | PixelTilemap; }

describe('canonical pixel layer lifecycle', () => {
  for (const [kind, layerKind] of kinds) {
    it.each(['root', 'group'] as const)(`${kind} ${layerKind} creation at %s preserves existing content and compact inverse metadata`, (destination) => {
      const f = fixture(kind, layerKind);
      if (destination === 'group') { const group = planNativePixelLayerAddition(f.asset, 'group').layer; Object.defineProperty(f.asset.layers, group.id, { value: group, enumerable: true, configurable: true, writable: true }); f.asset.layerIds.push(group.id); f.operation.layer.parentId = group.id; }
      const before = structuredClone(f.document); f.operation.index = 0;
      const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = assetOf(result.document);
      const parentId = f.operation.layer.parentId;
      const layers = { ...f.asset.layers, [f.operation.layer.id]: f.operation.layer }; if (parentId) layers[parentId] = { ...layers[parentId], childIds: [f.operation.layer.id] };
      expect(changed).toEqual({ ...f.asset, layers, layerIds: parentId ? f.asset.layerIds : [f.operation.layer.id, ...f.asset.layerIds], ...(changed.type === 'sprite' && f.asset.type === 'sprite' ? { cels: { ...f.asset.cels, ...Object.fromEntries(f.operation.cels.map((cel) => [cel.id, cel])) } } : {}), revision: changed.revision, updatedAt: changed.updatedAt });
      expect(result.inverse.operations).toEqual([{ kind: 'pixel.layer.delete', assetId: f.asset.id, layerId: f.operation.layer.id, expectedRevision: changed.revision }]); expect(Buffer.byteLength(JSON.stringify(result.inverse))).toBeLessThan(2000);
      const undone = applyTransaction(result.document, result.inverse); const restored = assetOf(undone.document); expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
      const redone = assetOf(applyTransaction(undone.document, rebaseTransactionExpectedRevisions(undone.document, tx(f.document, [f.operation]))).document); expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt }); expect(f.document).toEqual(before);
    });
  }

  it.each(['constructor', 'toString', 'hasOwnProperty'])('admits authored %s layer and cel identities without overwriting inherited names', (id) => {
    const f = fixture(); f.operation.layer.id = id; f.operation.cels[0].id = id; for (const cel of f.operation.cels) cel.layerId = id;
    const added = applyTransaction(f.document, tx(f.document, [f.operation])); const sprite = assetOf(added.document) as PixelSprite; const before = f.asset as PixelSprite; expect(Object.hasOwn(sprite.layers, id)).toBe(true); expect(Object.hasOwn(sprite.cels, id)).toBe(true); expect(sprite.cels[Object.keys(before.cels)[0]]).toEqual(Object.values(before.cels)[0]);
    const restored = assetOf(applyTransaction(added.document, added.inverse).document); expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });

  it('resolves a forward link after all new cels have been installed', () => {
    const f = fixture(); f.operation.cels[0].chunks = {}; f.operation.cels[0].linkedToCelId = f.operation.cels[1].id;
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); const sprite = assetOf(result.document) as PixelSprite; expect(resolvePixelCel(sprite, f.operation.cels[0].id)?.chunks).toEqual(f.operation.cels[1].chunks);
    const restored = assetOf(applyTransaction(result.document, result.inverse).document); expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });

  it.each(['missing-revision', 'stale', 'negative-index', 'fractional-index', 'unknown-field', 'existing-layer', 'referenced-id', 'proto-layer', 'nonempty-group', 'missing-parent', 'leaf-parent', 'self-parent', 'wrong-layer-kind', 'existing-cel', 'referenced-cel', 'duplicate-cel', 'duplicate-exposure', 'wrong-layer-cel', 'missing-frame', 'orphan-frame', 'proto-cel', 'missing-link', 'cyclic-links', 'palette-index', 'group-cels'] as const)('refuses invalid addition %s atomically', (invalid) => {
    const f = fixture(); const operation: any = f.operation; const sprite = f.asset as PixelSprite;
    if (invalid === 'missing-revision') delete operation.expectedRevision;
    if (invalid === 'stale') operation.expectedRevision++;
    if (invalid === 'negative-index') operation.index = -1;
    if (invalid === 'fractional-index') operation.index = 0.5;
    if (invalid === 'unknown-field') operation.extra = true;
    if (invalid === 'existing-layer') operation.layer.id = sprite.layerIds[0];
    if (invalid === 'referenced-id') { const group = planNativePixelLayerAddition(sprite, 'group').layer; group.childIds = [operation.layer.id]; Object.defineProperty(sprite.layers, group.id, { value: group, enumerable: true }); sprite.layerIds.push(group.id); }
    if (invalid === 'proto-layer') operation.layer.id = '__proto__';
    if (invalid === 'nonempty-group') { operation.layer = planNativePixelLayerAddition(sprite, 'group').layer; operation.layer.childIds.push(sprite.layerIds[0]); operation.cels = []; }
    if (invalid === 'missing-parent') operation.layer.parentId = 'missing';
    if (invalid === 'leaf-parent') operation.layer.parentId = sprite.layerIds[0];
    if (invalid === 'self-parent') operation.layer.parentId = operation.layer.id;
    if (invalid === 'wrong-layer-kind') operation.layer = fixture('tilemap', 'tile').operation.layer;
    if (invalid === 'existing-cel') operation.cels[0].id = Object.keys(sprite.cels)[0];
    if (invalid === 'referenced-cel') { const old = Object.values(sprite.cels)[0]; old.chunks = {}; old.linkedToCelId = operation.cels[0].id; }
    if (invalid === 'duplicate-cel') operation.cels[1].id = operation.cels[0].id;
    if (invalid === 'duplicate-exposure') operation.cels[1].frameId = operation.cels[0].frameId;
    if (invalid === 'wrong-layer-cel') operation.cels[0].layerId = sprite.layerIds[0];
    if (invalid === 'missing-frame') operation.cels[0].frameId = 'constructor';
    if (invalid === 'orphan-frame') { const frame = { ...sprite.frames[sprite.frameIds[0]], id: 'orphan' }; sprite.frames[frame.id] = frame; operation.cels[0].frameId = frame.id; }
    if (invalid === 'proto-cel') operation.cels[0].id = '__proto__';
    if (invalid === 'missing-link') { operation.cels[0].chunks = {}; operation.cels[0].linkedToCelId = 'missing'; }
    if (invalid === 'cyclic-links') { operation.cels[0].chunks = {}; operation.cels[1].chunks = {}; operation.cels[0].linkedToCelId = operation.cels[1].id; operation.cels[1].linkedToCelId = operation.cels[0].id; }
    if (invalid === 'palette-index') writePixels(operation.cels[0], [{ x: 3, y: 4, index: f.document.palette.length }]);
    if (invalid === 'group-cels') operation.layer = { ...operation.layer, type: 'group', childIds: [] };
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must not apply' }, operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['missing-layer', 'inherited-layer', 'last-editable', 'nonempty-group', 'surviving-link', 'stale', 'unknown-field'] as const)('refuses invalid deletion %s atomically', (invalid) => {
    const f = fixture(); const added = applyTransaction(f.document, tx(f.document, [f.operation])); const document = added.document as PixelDocument; const sprite = assetOf(document) as PixelSprite;
    const operation: any = { kind: 'pixel.layer.delete', assetId: sprite.id, layerId: f.operation.layer.id, expectedRevision: sprite.revision };
    if (invalid === 'missing-layer') operation.layerId = 'missing';
    if (invalid === 'inherited-layer') operation.layerId = 'toString';
    if (invalid === 'last-editable') { delete sprite.layers[f.asset.layerIds[0]]; sprite.layerIds = [f.operation.layer.id]; }
    if (invalid === 'nonempty-group') { sprite.layers[f.operation.layer.id] = { ...sprite.layers[f.operation.layer.id], type: 'group', childIds: [f.asset.layerIds[0]] }; }
    if (invalid === 'surviving-link') { const cel = sprite.cels[Object.keys((f.asset as PixelSprite).cels)[0]]; cel.chunks = {}; cel.linkedToCelId = f.operation.cels[0].id; }
    if (invalid === 'stale') operation.expectedRevision--;
    if (invalid === 'unknown-field') operation.extra = true;
    const before = structuredClone(document); expect(() => applyTransaction(document, tx(document, [{ kind: 'document.rename', name: 'Must not apply' }, operation]))).toThrow(); expect(document).toEqual(before);
  });

  it.each(['duplicate-root', 'stray-child', 'orphan-source', 'group-cels', 'missing-offset'] as const)('keeps exact full-asset restoration for deletion with %s', (legacy) => {
    const f = fixture(legacy === 'missing-offset' ? 'tilemap' : 'sprite', legacy === 'group-cels' ? 'group' : legacy === 'missing-offset' ? 'object' : 'pixel');
    const added = applyTransaction(f.document, tx(f.document, [f.operation])); const document = added.document as PixelDocument; const asset = assetOf(document); const layerId = f.operation.layer.id;
    if (legacy === 'duplicate-root') asset.layerIds.push(layerId);
    if (legacy === 'stray-child') { const group = planNativePixelLayerAddition(asset, 'group').layer; group.childIds = [layerId]; Object.defineProperty(asset.layers, group.id, { value: group, enumerable: true, writable: true, configurable: true }); asset.layerIds.push(group.id); }
    if (legacy === 'orphan-source') asset.layerIds = asset.layerIds.filter((id) => id !== layerId);
    if (legacy === 'group-cels' && asset.type === 'sprite') { const cel = { ...Object.values(asset.cels)[0], id: 'group-cel', layerId }; asset.cels[cel.id] = cel; }
    if (legacy === 'missing-offset' && asset.type === 'tilemap') delete (asset.layers[layerId] as { offsetX?: number }).offsetX;
    const result = applyTransaction(document, tx(document, [{ kind: 'pixel.layer.delete', assetId: asset.id, layerId, expectedRevision: asset.revision }])); expect(result.inverse.operations[0].kind).toBe('pixel.asset.replace');
    const restored = assetOf(applyTransaction(result.document, result.inverse, { allowCompatibilityObjects: true }).document); expect(restored).toEqual({ ...asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });

  it('installs default map offsets for new omitted values while leaving existing layers exact', () => {
    const f = fixture('tilemap', 'object'); delete (f.operation.layer as { offsetX?: number }).offsetX; delete (f.operation.layer as { offsetY?: number }).offsetY;
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); const map = assetOf(result.document) as PixelTilemap; expect(map.layers[f.operation.layer.id]).toMatchObject({ offsetX: 0, offsetY: 0 }); expect(map.layers[f.asset.layerIds[0]]).toEqual(f.asset.layers[f.asset.layerIds[0]]);
  });

  it.each(['sprite', 'tilemap'] as const)('restores a %s with no editable layer through exact full-asset creation Undo', (kind) => {
    const f = fixture(kind, kind === 'sprite' ? 'pixel' : 'tile'); const source = f.asset.layers[f.asset.layerIds[0]];
    if (f.asset.type === 'sprite') Object.assign(source, { type: 'group', childIds: [] });
    else { Object.assign(source, { type: 'object', objects: [] }); delete f.asset.layers[source.id].chunks; }
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(result.inverse.operations[0].kind).toBe('pixel.asset.replace');
    const restored = assetOf(applyTransaction(result.document, result.inverse).document); expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });

  it('serves closed addition/deletion shapes with required asset revisions', () => {
    const add = new Ajv2020({ strict: false }).compile(canvasOperationInputJsonSchema('pixel.layer.add')); const remove = new Ajv2020({ strict: false }).compile(canvasOperationInputJsonSchema('pixel.layer.delete'));
    for (const [kind, layerKind] of kinds) expect(add(fixture(kind, layerKind).operation)).toBe(true);
    const f = fixture(); expect(remove({ kind: 'pixel.layer.delete', assetId: f.asset.id, layerId: f.operation.layer.id, expectedRevision: f.asset.revision })).toBe(true);
    for (const operation of [{ ...f.operation, cels: undefined }, { ...f.operation, expectedRevision: undefined }, { ...f.operation, extra: true }, { ...f.operation, index: -1 }]) { expect(add(operation)).toBe(false); expect(CanvasOperationSchema.safeParse(operation).success).toBe(false); }
  });

  it('rebases two sequential creation inverses without losing either original asset state or metadata', () => {
    const f = fixture(); const second = planNativePixelLayerAddition(f.asset, 'group'); second.expectedRevision++;
    const result = applyTransaction(f.document, tx(f.document, [f.operation, second])); const restored = assetOf(applyTransaction(result.document, rebaseTransactionExpectedRevisions(result.document, result.inverse)).document); expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });
});
