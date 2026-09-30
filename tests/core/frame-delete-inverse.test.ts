import { describe, expect, it } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, writePixels, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';

function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite; const first = sprite.frameIds[0]; const source = Object.values(sprite.cels)[0];
  const frame = { ...sprite.frames[first], id: 'middle', name: '  Authored middle  ' }; const last = { ...frame, id: 'last', name: 'Last' };
  sprite.frameIds.push(frame.id, last.id); sprite.frames[frame.id] = frame; sprite.frames[last.id] = last;
  const cel = { ...source, id: 'middle-cel', frameId: frame.id, name: '  Authored cel  ', chunks: {} }; const survivor = { ...source, id: 'last-cel', frameId: last.id, chunks: {} };
  sprite.cels[cel.id] = cel; sprite.cels[survivor.id] = survivor; writePixels(source, [{ x: 1, y: 2, index: 7 }]);
  return { document, sprite, source, first, frame, last, cel, survivor };
}
function tx(document: PixelDocument, operations: CanvasTransaction['operations']): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Delete frame', createdAt: nowIso(), operations }; }
function spriteOf(document: unknown): PixelSprite { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; }

describe('exact frame deletion inverse selection', () => {
  it.each(['blank', 'linked', 'painted', 'palette', 'interior-tag', 'constructor-id'] as const)('uses a compact existing frame-add inverse for %s without copying surviving artwork', (kind) => {
    const f = fixture();
    if (kind === 'linked') (f.cel as any).linkedToCelId = f.source.id;
    if (kind === 'painted') writePixels(f.cel, [{ x: 12, y: 3, index: 6 }]);
    if (kind === 'palette') { f.sprite.paletteOverrides[f.frame.id] = structuredClone(f.document.palette); f.sprite.paletteOverrides[f.frame.id][1].color = '#12345680'; }
    if (kind === 'interior-tag') f.sprite.tags = [{ id: 'range', name: 'Range', fromFrameId: f.first, toFrameId: f.last.id, direction: 'ping-pong', color: '#12345680' }];
    if (kind === 'constructor-id') { delete f.sprite.frames[f.frame.id]; f.frame.id = 'constructor'; f.sprite.frameIds[1] = f.frame.id; f.sprite.frames[f.frame.id] = f.frame; f.cel.frameId = f.frame.id; }
    const before = structuredClone(f.document); const result = applyTransaction(f.document, tx(f.document, [{ kind: 'pixel.frame.delete', spriteId: f.sprite.id, frameId: f.frame.id, expectedRevision: f.sprite.revision }])); const changed = spriteOf(result.document);
    expect(result.inverse.operations).toEqual([{ kind: 'pixel.frame.add', spriteId: f.sprite.id, frame: f.frame, cels: [f.cel], index: 1, paletteOverride: Object.hasOwn(f.sprite.paletteOverrides, f.frame.id) ? f.sprite.paletteOverrides[f.frame.id] : undefined, expectedRevision: changed.revision }]);
    expect(CanvasOperationSchema.safeParse(result.inverse.operations[0]).success).toBe(true); expect(changed.cels[f.source.id]).toEqual(f.source); expect(changed.cels[f.survivor.id]).toEqual(f.survivor); expect(changed.tags).toEqual(f.sprite.tags);
    const undo = applyTransaction(result.document, result.inverse); const restored = spriteOf(undo.document); expect(restored).toEqual({ ...f.sprite, revision: restored.revision, updatedAt: restored.updatedAt });
    expect(spriteOf(applyTransaction(undo.document, undo.inverse).document)).toEqual({ ...changed, revision: changed.revision + 2, updatedAt: expect.any(String) }); expect(f.document).toEqual(before);
  });

  it.each(['from-tag', 'to-tag', 'only-tag', 'direct-dependent', 'transitive-dependent', 'duplicate-pair', 'legacy-name', 'frame-proto-id', 'cel-proto-id'] as const)('retains the exact whole-sprite inverse for %s', (kind) => {
    const f = fixture(); writePixels(f.cel, [{ x: 12, y: 3, index: 6 }]);
    if (kind.endsWith('tag')) f.sprite.tags = [{ id: 'affected', name: 'Affected', fromFrameId: kind === 'to-tag' ? f.first : f.frame.id, toFrameId: kind === 'from-tag' ? f.last.id : f.frame.id, direction: 'reverse', color: '#12345680' }];
    if (kind === 'direct-dependent') (f.survivor as any).linkedToCelId = f.cel.id;
    if (kind === 'transitive-dependent') {
      const layer = { ...f.sprite.layers[f.source.layerId], id: 'bridge-layer', name: 'Bridge layer' }; f.sprite.layers[layer.id] = layer; f.sprite.layerIds.push(layer.id);
      for (const frameId of f.sprite.frameIds) { const cel = { ...f.source, id: `bridge-${frameId}`, layerId: layer.id, frameId, chunks: {} }; f.sprite.cels[cel.id] = cel; }
      f.sprite.cels[`bridge-${f.last.id}`].linkedToCelId = f.cel.id; (f.survivor as any).linkedToCelId = `bridge-${f.last.id}`;
    }
    if (kind === 'duplicate-pair') f.sprite.cels['duplicate-pair'] = { ...f.cel, id: 'duplicate-pair' };
    if (kind === 'legacy-name') f.frame.name = '';
    if (kind === 'frame-proto-id') { delete f.sprite.frames[f.frame.id]; f.frame.id = '__proto__'; f.sprite.frameIds[1] = f.frame.id; Object.defineProperty(f.sprite.frames, f.frame.id, { value: f.frame, enumerable: true, writable: true, configurable: true }); f.cel.frameId = f.frame.id; }
    if (kind === 'cel-proto-id') { delete f.sprite.cels[f.cel.id]; f.cel.id = '__proto__'; Object.defineProperty(f.sprite.cels, f.cel.id, { value: f.cel, enumerable: true, writable: true, configurable: true }); }
    const before = structuredClone(f.document); const result = applyTransaction(f.document, tx(f.document, [{ kind: 'pixel.frame.delete', spriteId: f.sprite.id, frameId: f.frame.id, expectedRevision: f.sprite.revision }])); const changed = spriteOf(result.document);
    expect(result.inverse.operations).toEqual([{ kind: 'pixel.asset.replace', asset: f.sprite, expectedRevision: changed.revision }]);
    if (kind.includes('dependent')) { expect(changed.cels[f.survivor.id].linkedToCelId).toBeUndefined(); expect(changed.cels[f.survivor.id].chunks).toEqual(f.cel.chunks); }
    const undone = applyTransaction(result.document, result.inverse, { allowCompatibilityObjects: true }); const restored = spriteOf(undone.document); expect(restored).toEqual({ ...f.sprite, revision: restored.revision, updatedAt: restored.updatedAt }); expect(f.document).toEqual(before);
  });
});
