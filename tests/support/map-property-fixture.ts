import { createPixelDocument, createPixelSprite, createPixelTileset, type PixelDocument, type PixelTilemap } from '@aidraw/core';

export function mapPropertyFixture(large = false) {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const layer = map.layers[map.layerIds[0]];
  map.name = 'Retained map name'; map.properties = JSON.parse('{"numericText":"00123","enabled":false,"speed":2.5,"__proto__":"before","constructor":true,"  spaced  ":"keep"," ":0,"":"empty"}');
  const source = createPixelSprite('Atlas source', 16, 16); const tileset = createPixelTileset('Attached atlas', source.id, 16, 16, 1, 1); tileset.tiles[0] = { id: 0, sourceX: 0, sourceY: 0, probability: 1, animation: [], collisions: [], properties: { tileOnly: 'retained' } };
  const unrelated = createPixelSprite('Other sprite', 8, 8); for (const asset of [source, tileset, unrelated]) { document.pixelAssets[asset.id] = asset; document.assetIds.push(asset.id); } map.tilesetIds = [tileset.id];
  const objects = { ...layer, id: 'objects', type: 'object' as const, name: 'Objects', parentId: 'group', objects: [{ id: 'shape', type: 'rectangle' as const, x: 1, y: 2, width: 3, height: 4, properties: { objectOnly: true } }] }; delete objects.chunks;
  const group = { ...layer, id: 'group', type: 'group' as const, name: 'Group', childIds: [layer.id, objects.id] }; delete group.chunks;
  layer.parentId = group.id; map.layers[objects.id] = objects; map.layers[group.id] = group; map.layerIds = [group.id];
  if (large) {
    map.width = 704; map.height = 704; const chunk = Buffer.alloc(4096); for (let index = 0; index < 1024; index++) chunk.writeUInt32LE(1, index * 4); const data = chunk.toString('base64');
    for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) layer.chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
  }
  const properties: PixelTilemap['properties'] = JSON.parse('{"numericText":"0005","enabled":true,"speed":-2.25,"__proto__":"after","constructor":false,"  spaced  ":false," ":"blank","":""}');
  const operation = { kind: 'pixel.tilemap.properties.replace' as const, mapId: map.id, properties, expectedRevision: map.revision };
  return { document, map, layer, objects, group, source, tileset, unrelated, operation };
}

export function mapOf(document: unknown): PixelTilemap { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelTilemap; }
