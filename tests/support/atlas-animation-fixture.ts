import { createPixelDocument, createPixelSprite, createPixelTileset, type PixelDocument, type PixelSprite, type PixelTileset } from '@aidraw/core';

export function atlasAnimationFixture(large = false) {
  const document = createPixelDocument('project'); const source = document.pixelAssets[document.activeAssetId] as PixelSprite; const columns = large ? 200 : 4; const rows = large ? 100 : 4;
  source.width = columns * 16; source.height = rows * 16; const tileset = createPixelTileset('Animation atlas', source.id, 16, 16, columns, rows);
  tileset.tiles = Object.fromEntries(Array.from({ length: columns * rows }, (_, id) => [id, { id, sourceX: id % columns * 16, sourceY: Math.floor(id / columns) * 16, probability: 1, animation: [], collisions: [], properties: { retained: true, numericText: '00123' } }]));
  tileset.tiles[0].animation = [0, 1, 2].map(tileId => ({ tileId, durationMs: 100 + tileId })); tileset.tiles[0].properties = JSON.parse('{"numericText":"00123","enabled":false,"__proto__":"own","constructor":true,"  spaced  ":2.5,"":"empty"}');
  const unrelated = createPixelSprite('Other sprite', 8, 8); for (const asset of [tileset, unrelated]) { document.pixelAssets[asset.id] = asset; document.assetIds.push(asset.id); } document.activeAssetId = tileset.id;
  return { document, source, tileset, unrelated };
}

export function atlasOf(document: unknown): PixelTileset { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelTileset; }
