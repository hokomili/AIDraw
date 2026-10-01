import { PixelTilesetInputSchema, type CanvasOperation, type PixelTileset, type PixelTilesetTileMetadataChanges, type TileDefinition } from '@aidraw/core';

type MetadataReplacement = Extract<CanvasOperation, { kind: 'pixel.tileset.tile.metadata.replace' | 'pixel.asset.replace' }>;

export function tilesetTileMetadataReplacementOperation(tileset: PixelTileset, tile: TileDefinition, changes: PixelTilesetTileMetadataChanges): MetadataReplacement {
  if (!tileset.spriteAssetId) throw new Error('Image-collection metadata requires its guarded authoring path.');
  if (PixelTilesetInputSchema.safeParse(tileset).success && Object.hasOwn(tileset.tiles, String(tile.id))) {
    return { kind: 'pixel.tileset.tile.metadata.replace', tilesetId: tileset.id, tileId: tile.id, changes, expectedRevision: tileset.revision };
  }
  const asset = structuredClone(tileset); asset.tiles[tile.id] = { ...structuredClone(tile), ...structuredClone(changes) };
  return { kind: 'pixel.asset.replace', asset, expectedRevision: tileset.revision };
}
