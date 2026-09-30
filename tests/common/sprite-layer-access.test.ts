import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, readPixel, type CanvasOperation, type CanvasTransaction, type PixelLayer } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { spriteCelEditDocumentRevision } from '../../src/common/sprite-layer-access';

function fixture() {
  const document = createPixelDocument('sprite');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const layer = sprite.layers[sprite.layerIds[0]];
  const group: PixelLayer = { ...structuredClone(layer), id: 'group', name: 'Group', type: 'group', childIds: [layer.id] };
  layer.parentId = group.id;
  sprite.layers[group.id] = group;
  sprite.layerIds = [group.id];
  const cel = Object.values(sprite.cels)[0];
  const operations: CanvasOperation[] = [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, expectedRevision: cel.revision, changes: [{ x: 5, y: 2, index: 7 }] }];
  const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Draw pixels', createdAt: nowIso(), operations };
  return { document, sprite, layer, group, cel, operations, transaction };
}

describe('sprite cel edit admission', () => {
  it.each(['set', 'region'] as const)('refuses %s edits beneath hidden or locked ancestry before submission', (kind) => {
    const { document, sprite, group, cel } = fixture();
    const operation: CanvasOperation = kind === 'set'
      ? { kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: [{ x: 5, y: 2, index: 7 }] }
      : { kind: 'pixel.cel.region', spriteId: sprite.id, celId: cel.id, runs: [{ x: 5, y: 2, length: 5, index: 7 }] };
    for (const state of ['locked', 'hidden']) {
      group.locked = state === 'locked'; group.visible = state !== 'hidden';
      const before = structuredClone(document);
      expect(() => spriteCelEditDocumentRevision(document, [operation])).toThrow(/parent groups/);
      expect(document).toEqual(before);
    }
  });

  it.each(['lock', 'hide', 'remove', 'reparent'] as const)('rejects a queued edit after %s changes ancestry even when its cel revision is unchanged', (change) => {
    const { document, sprite, group, layer, cel, operations, transaction } = fixture();
    const expectedDocumentRevision = spriteCelEditDocumentRevision(document, operations);
    expect(expectedDocumentRevision).toBe(document.revision);
    const changed = structuredClone(sprite);
    if (change === 'lock') changed.layers[group.id].locked = true;
    if (change === 'hide') changed.layers[group.id].visible = false;
    if (change === 'remove') { delete changed.layers[group.id]; changed.layerIds = []; }
    if (change === 'reparent') {
      const locked: PixelLayer = { ...structuredClone(group), id: 'locked-parent', locked: true };
      changed.layers[locked.id] = locked;
      changed.layers[group.id].childIds = [];
      changed.layers[layer.id].parentId = locked.id;
      changed.layerIds.push(locked.id);
    }
    const intervening = applyTransaction(document, { ...transaction, id: createId('tx'), clientOperationId: createId('op'), label: 'Change group', operations: [{ kind: 'pixel.asset.replace', asset: changed, expectedRevision: sprite.revision }] }).document;
    const before = structuredClone(intervening);
    if (intervening.kind !== 'pixel') throw new Error('Expected pixel');
    const current = intervening.pixelAssets[sprite.id];
    if (current.type !== 'sprite') throw new Error('Expected sprite');
    expect(current.cels[cel.id].revision).toBe(cel.revision);
    expect(() => applyTransaction(intervening, { ...transaction, expectedDocumentRevision })).toThrow(/Document revision changed/);
    expect(intervening).toEqual(before);
  });

  it('commits one writable edit, reverses and redoes its exact pixels', () => {
    const { document, sprite, cel, operations, transaction } = fixture();
    const applied = applyTransaction(document, { ...transaction, expectedDocumentRevision: spriteCelEditDocumentRevision(document, operations) });
    const restored = applyTransaction(applied.document, applied.inverse);
    const redone = applyTransaction(restored.document, restored.inverse);
    for (const [state, expected] of [[applied.document, 7], [restored.document, 0], [redone.document, 7]] as const) {
      if (state.kind !== 'pixel') throw new Error('Expected pixel');
      const current = state.pixelAssets[sprite.id];
      if (current.type !== 'sprite') throw new Error('Expected sprite');
      expect(readPixel(current.cels[cel.id], 5, 2)).toBe(expected);
    }
    expect(readPixel(cel, 5, 2)).toBe(0);
  });

  it('leaves metadata-only edits available for showing and unlocking groups', () => {
    const { document, sprite, group } = fixture();
    group.locked = true;
    expect(spriteCelEditDocumentRevision(document, [{ kind: 'pixel.asset.replace', asset: sprite, expectedRevision: sprite.revision }])).toBeUndefined();
  });

  it('carries a document guard for compact cel content and checks every addressed layer', () => {
    const f = fixture(); const operation: CanvasOperation = { kind: 'pixel.cels.content.replace', spriteId: f.sprite.id, cels: [{ celId: f.cel.id, chunks: {} }], expectedRevision: f.sprite.revision };
    expect(spriteCelEditDocumentRevision(f.document, [operation])).toBe(f.document.revision);
    const other = { ...f.layer, id: 'protected-layer', parentId: undefined, locked: true }; f.sprite.layers[other.id] = other; f.sprite.layerIds.push(other.id); f.sprite.cels.other = { ...f.cel, id: 'other', layerId: other.id };
    expect(() => spriteCelEditDocumentRevision(f.document, [{ ...operation, cels: [...operation.cels, { celId: 'other', chunks: {} }] }])).toThrow(/parent groups/);
  });

  it.each(['sprite', 'cel', 'layer', 'parent'] as const)('refuses an aliased %s before dispatching compact content', target => {
    const f = fixture(); const operation: CanvasOperation = { kind: 'pixel.cels.content.replace', spriteId: f.sprite.id, cels: [{ celId: f.cel.id, chunks: {} }], expectedRevision: f.sprite.revision };
    if (target === 'sprite') f.sprite.id = 'alias'; if (target === 'cel') f.cel.id = 'alias'; if (target === 'layer') f.layer.id = 'alias'; if (target === 'parent') f.group.id = 'alias';
    expect(() => spriteCelEditDocumentRevision(f.document, [operation])).toThrow(/parent groups/);
  });

  it.each(['lock', 'hide'] as const)('refuses queued compact content after a parent %s', change => {
    const f = fixture(); const operation: CanvasOperation = { kind: 'pixel.cels.content.replace', spriteId: f.sprite.id, cels: [{ celId: f.cel.id, chunks: {} }], expectedRevision: f.sprite.revision }; const guard = spriteCelEditDocumentRevision(f.document, [operation]);
    const changed = applyTransaction(f.document, { ...f.transaction, operations: [{ kind: 'pixel.layer.metadata.replace', assetId: f.sprite.id, layerId: f.group.id, changes: change === 'lock' ? { locked: true } : { visible: false }, expectedRevision: f.sprite.revision }] }).document;
    const before = structuredClone(changed); expect(() => applyTransaction(changed, { ...f.transaction, operations: [operation], expectedDocumentRevision: guard })).toThrow(/Document revision changed/); expect(changed).toEqual(before);
  });
});
