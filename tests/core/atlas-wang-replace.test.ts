import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, nowIso, rebaseTransactionExpectedRevisions, type CanvasOperation, type CanvasTransaction, type PixelDocument, type WangSet } from '@aidraw/core';
import { tilesetWangReplacementOperation } from '../../src/common/tileset-wang-replacement';
import { atlasOf } from '../support/atlas-animation-fixture';
import { atlasWangFixture } from '../support/atlas-wang-fixture';

function fixture() { const f = atlasWangFixture(); const wangSets = structuredClone(f.tileset.wangSets); wangSets[0].name = 'Meadow'; wangSets[0].colors[0] = { ...wangSets[0].colors[0], color: '#22446680', probability: 0 }; return { ...f, operation: { kind: 'pixel.tileset.wang.replace' as const, tilesetId: f.tileset.id, wangSets, expectedRevision: f.tileset.revision } }; }
function tx(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Atlas Wang metadata', createdAt: nowIso(), operations }; }

describe('compact atlas Wang metadata reducer', () => {
  it.each(['edit', 'reorder-sets', 'reorder-colors', 'delete-color', 'mapping', 'clear'] as const)('restores exact ordered Wang data for %s without changing tile metadata/artwork', action => {
    const f = fixture(); const sets = f.operation.wangSets;
    if (action === 'reorder-sets') sets.reverse();
    if (action === 'reorder-colors') sets[0].colors.reverse();
    if (action === 'delete-color') { sets[0].colors.shift(); sets[0].tiles.shift(); }
    if (action === 'mapping') sets[0].tiles[0].wangId = [3, 1, 0, 1, 3, 1, 0, 1];
    if (action === 'clear') f.operation.wangSets = [];
    const original = structuredClone(f.document); const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = atlasOf(result.document);
    expect(changed).toEqual({ ...f.tileset, wangSets: f.operation.wangSets, revision: f.tileset.revision + 1, updatedAt: changed.updatedAt }); expect(result.inverse.operations).toEqual([{ kind: 'pixel.tileset.wang.replace', tilesetId: f.tileset.id, wangSets: f.tileset.wangSets, expectedRevision: changed.revision }]); expect(CanvasOperationSchema.safeParse(result.inverse.operations[0]).success).toBe(true);
    const undone = atlasOf(applyTransaction(result.document, result.inverse).document); expect(undone).toEqual({ ...f.tileset, revision: f.tileset.revision + 2, updatedAt: undone.updatedAt }); for (const asset of [f.source, f.unrelated]) expect((result.document as PixelDocument).pixelAssets[asset.id]).toEqual(asset); expect(f.document).toEqual(original);
  });

  it.each(['missing-revision', 'unknown-operation-field', 'missing-array', 'unknown-set-field', 'blank-name', 'long-name', 'invalid-mode', 'unknown-color-field', 'duplicate-color', 'negative-probability', 'infinite-probability', 'invalid-color', 'short-signature', 'unknown-mapping-field', 'missing-color', 'duplicate-mapping', 'too-many-sets'] as const)('refuses strict incoming %s before any mixed mutation', condition => {
    const f = fixture(); const op: Record<string, any> = structuredClone(f.operation); const set = op.wangSets[0];
    if (condition === 'missing-revision') delete op.expectedRevision;
    if (condition === 'unknown-operation-field') op.tileId = 0;
    if (condition === 'missing-array') delete op.wangSets;
    if (condition === 'unknown-set-field') set.properties = {};
    if (condition === 'blank-name') set.name = ' ';
    if (condition === 'long-name') set.name = 'x'.repeat(101);
    if (condition === 'invalid-mode') set.type = 'diagonal';
    if (condition === 'unknown-color-field') set.colors[0].alpha = 0.5;
    if (condition === 'duplicate-color') set.colors.push(set.colors[0]);
    if (condition === 'negative-probability') set.colors[0].probability = -1;
    if (condition === 'infinite-probability') set.colors[0].probability = Infinity;
    if (condition === 'invalid-color') set.colors[0].color = '#123';
    if (condition === 'short-signature') set.tiles[0].wangId.pop();
    if (condition === 'unknown-mapping-field') set.tiles[0].flip = true;
    if (condition === 'missing-color') set.tiles[0].wangId[0] = 2;
    if (condition === 'duplicate-mapping') set.tiles.push(set.tiles[0]);
    if (condition === 'too-many-sets') op.wangSets = Array.from({ length: 1025 }, (_, id) => ({ ...set, id: `set-${id}` }));
    const before = structuredClone(f.document); expect(CanvasOperationSchema.safeParse(op).success).toBe(false); expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, op as CanvasOperation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['missing', 'inherited-constructor', 'alias', 'collection', 'stale', 'nested-tile-property', 'invalid-sibling-animation', 'invalid-sibling-collision', 'padded-set-name', 'padded-color-name', 'duplicate-prior-set', 'invalid-prior-signature'] as const)('requires owned strict restorable prior atlas state for %s', condition => {
    const f = fixture();
    if (condition === 'missing') f.operation.tilesetId = 'missing';
    if (condition === 'inherited-constructor') f.operation.tilesetId = 'constructor';
    if (condition === 'alias') f.tileset.id = 'alias';
    if (condition === 'collection') delete f.tileset.spriteAssetId;
    if (condition === 'stale') f.operation.expectedRevision++;
    if (condition === 'nested-tile-property') Object.assign(f.tileset.tiles[1].properties, { nested: {} });
    if (condition === 'invalid-sibling-animation') f.tileset.tiles[1].animation = [{ tileId: 16, durationMs: 100 }];
    if (condition === 'invalid-sibling-collision') f.tileset.tiles[1].collisions = [{ id: 'invalid', type: 'polygon', x: 0, y: 0, width: 1, height: 1, properties: {} }];
    if (condition === 'padded-set-name') f.tileset.wangSets[1].name = ' Rocks ';
    if (condition === 'padded-color-name') f.tileset.wangSets[1].colors[0].name = ' Rock ';
    if (condition === 'duplicate-prior-set') f.tileset.wangSets[1].id = 'grass';
    if (condition === 'invalid-prior-signature') f.tileset.wangSets[1].tiles[0].wangId[0] = 2;
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [f.operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it.each(['duplicate-set', 'representative-outside', 'mapping-outside'] as const)('preflights complete resulting atlas for %s', condition => {
    const f = fixture(); if (condition === 'duplicate-set') f.operation.wangSets[1].id = 'grass'; if (condition === 'representative-outside') f.operation.wangSets[0].colors[0].tileId = 16; if (condition === 'mapping-outside') f.operation.wangSets[0].tiles[0].tileId = 16;
    const before = structuredClone(f.document); expect(() => applyTransaction(f.document, tx(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, f.operation]))).toThrow(); expect(f.document).toEqual(before);
  });

  it('accepts an own prototype-name atlas ID and retains exact scalar keys and color case/alpha through the inverse', () => {
    const f = fixture(); const id = f.tileset.id; delete f.document.pixelAssets[id]; f.tileset.id = '__proto__'; Object.defineProperty(f.document.pixelAssets, f.tileset.id, { value: f.tileset, enumerable: true, writable: true, configurable: true }); f.document.assetIds = f.document.assetIds.map(value => value === id ? f.tileset.id : value); f.document.activeAssetId = f.tileset.id;
    const result = applyTransaction(f.document, tx(f.document, [{ ...f.operation, tilesetId: f.tileset.id }])); const undone = atlasOf(applyTransaction(result.document, result.inverse).document); expect(undone.wangSets).toEqual(f.tileset.wangSets); expect(undone.wangSets[0].colors[1].color).toBe('#3355AA'); expect(Object.hasOwn(undone.tiles[0].properties, '__proto__')).toBe(true); expect(undone.tiles).toEqual(f.tileset.tiles);
  });

  it.each(['padded-set', 'padded-color', 'non-scalar-property'] as const)('uses existing full replacement fallback for non-restorable %s', condition => {
    const f = fixture(); if (condition === 'padded-set') f.tileset.wangSets[1].name = ' Rocks '; if (condition === 'padded-color') f.tileset.wangSets[1].colors[0].name = ' Rock '; if (condition === 'non-scalar-property') Object.assign(f.tileset.tiles[1].properties, { legacy: {} });
    const original = structuredClone(f.tileset); const operation = tilesetWangReplacementOperation(f.tileset, f.operation.wangSets); expect(operation.kind).toBe('pixel.asset.replace'); if (operation.kind !== 'pixel.asset.replace') throw new Error('Missing fallback'); expect(operation.asset).toEqual({ ...f.tileset, wangSets: f.operation.wangSets }); expect(f.tileset).toEqual(original);
  });

  it('uses compact Wang replacement for restorable atlases and refuses collection helper use', () => {
    const f = fixture(); expect(tilesetWangReplacementOperation(f.tileset, f.operation.wangSets)).toEqual(f.operation); delete f.tileset.spriteAssetId; expect(() => tilesetWangReplacementOperation(f.tileset, f.operation.wangSets)).toThrow(/guarded authoring path/);
  });

  it('allows exact atlas-slice Wang references without explicit tile definitions', () => {
    const f = fixture(); f.tileset.tiles = {}; expect(tilesetWangReplacementOperation(f.tileset, f.operation.wangSets)).toEqual(f.operation);
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(atlasOf(result.document).tiles).toEqual({}); expect(atlasOf(result.document).wangSets).toEqual(f.operation.wangSets); expect(atlasOf(applyTransaction(result.document, result.inverse).document).wangSets).toEqual(f.tileset.wangSets);
  });

  it('retains existing supplied-name trimming with exact prior names in the inverse', () => {
    const f = fixture(); f.operation.wangSets[0].name = ' Meadow '; f.operation.wangSets[0].colors[0].name = ' Moss ';
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); const changed = atlasOf(result.document); expect(changed.wangSets[0].name).toBe('Meadow'); expect(changed.wangSets[0].colors[0].name).toBe('Moss'); expect(atlasOf(applyTransaction(result.document, result.inverse).document).wangSets).toEqual(f.tileset.wangSets);
  });

  it('accepts the full 255-color local range and finite maximum probability', () => {
    const f = fixture(); f.operation.wangSets[0].colors = Array.from({ length: 255 }, (_, index) => ({ id: index + 1, name: `Color ${index + 1}`, color: '#55995580', tileId: 0, probability: Number.MAX_VALUE })); f.operation.wangSets[0].tiles[0].wangId[0] = 255;
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(atlasOf(result.document).wangSets).toEqual(f.operation.wangSets); expect(atlasOf(applyTransaction(result.document, result.inverse).document).wangSets).toEqual(f.tileset.wangSets);
  });

  it('accepts 1,024 sets with repeated local color IDs and restores original ordered sets', () => {
    const f = fixture(); f.operation.wangSets = Array.from({ length: 1024 }, (_, index) => ({ ...structuredClone(f.tileset.wangSets[0]), id: `terrain-${index}` }));
    const result = applyTransaction(f.document, tx(f.document, [f.operation])); expect(atlasOf(result.document).wangSets).toEqual(f.operation.wangSets); expect(atlasOf(applyTransaction(result.document, result.inverse).document).wangSets).toEqual(f.tileset.wangSets);
  });

  it('rebases the Wang-only inverse without overwriting later tile animation/probability', () => {
    const f = fixture(); const result = applyTransaction(f.document, tx(f.document, [f.operation])); const later = applyTransaction(result.document, tx(f.document, [{ kind: 'pixel.tileset.animation.replace', tilesetId: f.tileset.id, tileId: 0, animation: [{ tileId: 2, durationMs: 250 }], expectedRevision: 1 }, { kind: 'pixel.tileset.tile.metadata.replace', tilesetId: f.tileset.id, tileId: 0, changes: { probability: 0.25 }, expectedRevision: 2 }])); expect(() => applyTransaction(later.document, result.inverse)).toThrow(/Revision conflict/); const restored = atlasOf(applyTransaction(later.document, rebaseTransactionExpectedRevisions(later.document, result.inverse)).document); expect(restored.wangSets).toEqual(f.tileset.wangSets); expect(restored.tiles[0].animation).toEqual([{ tileId: 2, durationMs: 250 }]); expect(restored.tiles[0].probability).toBe(0.25);
  });

  it('retains the aggregate 1,048,576 mapped-tile limit across Wang sets before mutation', () => {
    const f = fixture(); f.tileset.columns = 1024; f.tileset.rows = 1024;
    f.operation.wangSets = [524_288, 524_289].map((length, index) => ({ ...structuredClone(f.tileset.wangSets[index]), tiles: Array.from({ length }, (_, tileId) => ({ tileId, wangId: [1, 0, 0, 0, 0, 0, 0, 0] })) })) as WangSet[];
    expect(() => applyTransaction(f.document, tx(f.document, [f.operation]))).toThrow(/one-million-tile limit/); expect(f.document.revision).toBe(0); expect(f.tileset.wangSets[0].tiles).toHaveLength(2);
  }, 30_000);
});
