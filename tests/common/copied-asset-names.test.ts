import * as core from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { checkpointMergeOperations } from '@common/checkpoint-merge';
import { exportPixelFragment, importDocumentFragmentOperations } from '@common/document-fragment';

const names = [
  { label: 'maximum ASCII', name: 'A'.repeat(200) },
  { label: 'maximum Unicode', name: '🎨'.repeat(100) },
  { label: 'offset Unicode', name: `A${'🎨'.repeat(99)}Z` },
  { label: 'ordinary control', name: 'Artwork' },
];
function commit<T extends core.AIDrawDocument>(document: T, operations: core.CanvasOperation[]) {
  const before = structuredClone(document);
  const transaction = core.CanvasTransactionSchema.parse({ id: core.createId('tx'), clientOperationId: core.createId('op'), documentId: document.id, actor: core.HUMAN_ACTOR, createdAt: core.nowIso(), label: 'Copy artwork', operations });
  const result = core.applyTransaction(document, transaction);
  core.migrateDocument(structuredClone(result.document));
  const restored = core.applyTransaction(result.document, core.CanvasTransactionSchema.parse(result.inverse)).document;
  core.migrateDocument(structuredClone(restored));
  if (before.kind === 'pixel' && restored.kind === 'pixel') {
    expect(restored.assetIds).toEqual(before.assetIds); expect(restored.pixelAssets).toEqual(before.pixelAssets); expect(restored.activeAssetId).toBe(before.activeAssetId); expect(restored.palette).toEqual(before.palette);
  } else if (before.kind === 'illustration' && restored.kind === 'illustration') {
    expect(restored.layerIds).toEqual(before.layerIds); expect(restored.layers).toEqual(before.layers); expect(restored.objects).toEqual(before.objects);
  } else throw new Error('Document kind changed');
  expect(document).toEqual(before);
  return result.document as T;
}
function expectName(name: string, suffix: string) {
  expect(name.length).toBeLessThanOrEqual(200); expect(name.endsWith(suffix)).toBe(true);
  expect(Buffer.from(name).toString('utf8')).toBe(name);
}

describe('copied asset names preserve canonical content', () => {
  it.each(names)('merges a checkpoint illustration layer with $label', ({ name }) => {
    const source = core.createIllustrationDocument(); const target = core.createIllustrationDocument();
    const layer = Object.values(source.layers).find((entry) => entry.type === 'vector')!; layer.name = name;
    const timestamp = core.nowIso();
    const shape: core.ShapeObject = { id: 'source-shape', revision: 0, name, createdAt: timestamp, updatedAt: timestamp, createdBy: core.HUMAN_ACTOR.id, layerId: layer.id, visible: true, locked: false, opacity: 0.75, blendMode: 'normal', transform: { ...core.IDENTITY_TRANSFORM, x: 12, y: 35 }, type: 'shape', shape: 'rectangle', cornerRadius: 3, width: 20, height: 30, fill: { kind: 'solid', color: '#ee9955' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
    source.objects[shape.id] = shape; layer.objectIds.push(shape.id); core.migrateDocument(structuredClone(source));
    const before = structuredClone(source); const operations = checkpointMergeOperations(target, source, [layer.id]);
    const result = commit(target, operations); const copy = result.layers[result.layerIds.at(-1)!];
    expectName(copy.name, ' · checkpoint'); if (copy.type !== 'vector') throw new Error('Expected vector copy');
    expect(result.objects[copy.objectIds[0]]).toMatchObject({ name, transform: shape.transform, width: shape.width, height: shape.height, cornerRadius: shape.cornerRadius, fill: shape.fill, opacity: shape.opacity });
    expect(source).toEqual(before); if (name === 'Artwork') expect(copy.name).toBe('Artwork · checkpoint');
  });

  describe.each(['fragment', 'checkpoint'])('%s pixel dependency copies', (route) => {
    it.each(names)('copies sprite, tileset and map with $label', ({ name }) => {
      const source = core.createPixelDocument('project'); const target = core.createPixelDocument('project');
      const sprite = source.pixelAssets[source.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
      sprite.name = name; core.writePixels(Object.values(sprite.cels)[0], [{ x: 1, y: 2, index: 4 }]);
      const tileset = core.createPixelTileset(name, sprite.id, 16, 16, 2, 2); const map = core.createPixelTilemap(name); map.tilesetIds = [tileset.id];
      source.pixelAssets[tileset.id] = tileset; source.pixelAssets[map.id] = map; source.assetIds.push(tileset.id, map.id);
      core.migrateDocument(structuredClone(source)); const before = structuredClone(source);
      const operations = route === 'fragment' ? importDocumentFragmentOperations(target, exportPixelFragment(source, map.id)) : checkpointMergeOperations(target, source, [map.id]);
      const result = commit(target, operations); const copiedMap = result.pixelAssets[result.activeAssetId];
      if (copiedMap.type !== 'tilemap') throw new Error('Expected copied map');
      const copiedTileset = result.pixelAssets[copiedMap.tilesetIds[0]];
      if (copiedTileset.type !== 'tileset' || !copiedTileset.spriteAssetId) throw new Error('Expected copied atlas');
      const copiedSprite = result.pixelAssets[copiedTileset.spriteAssetId];
      if (copiedSprite.type !== 'sprite') throw new Error('Expected copied sprite');
      for (const asset of [copiedMap, copiedTileset, copiedSprite]) { expectName(asset.name, ' copy'); expect(source.assetIds).not.toContain(asset.id); if (name === 'Artwork') expect(asset.name).toBe('Artwork copy'); }
      expect(result.assetIds).toHaveLength(target.assetIds.length + 3); expect(copiedSprite.cels).toEqual(sprite.cels); expect(copiedMap.layers).toEqual(map.layers); expect(copiedTileset.tiles).toEqual(tileset.tiles);
      expect(core.readPixel(Object.values(copiedSprite.cels)[0], 1, 2)).toBe(4); expect(source).toEqual(before);
    });
  });
});
