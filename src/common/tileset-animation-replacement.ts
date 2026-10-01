import { PixelTilesetInputSchema, type CanvasOperation, type PixelTileset, type TileDefinition } from '@aidraw/core';

type AnimationReplacement = Extract<CanvasOperation, { kind: 'pixel.tileset.animation.replace' | 'pixel.asset.replace' }>;

/** Keep established full replacement for implicit tiles and non-restorable atlas metadata. */
export function tilesetAnimationReplacementOperation(tileset: PixelTileset, tile: TileDefinition, animation: TileDefinition['animation']): AnimationReplacement {
  if (!tileset.spriteAssetId) throw new Error('Image-collection animations require their guarded authoring path.');
  if (PixelTilesetInputSchema.safeParse(tileset).success && Object.hasOwn(tileset.tiles, String(tile.id))) {
    return { kind: 'pixel.tileset.animation.replace', tilesetId: tileset.id, tileId: tile.id, animation, expectedRevision: tileset.revision };
  }
  const asset = structuredClone(tileset); asset.tiles[tile.id] = { ...structuredClone(tile), animation: structuredClone(animation) };
  return { kind: 'pixel.asset.replace', asset, expectedRevision: tileset.revision };
}
