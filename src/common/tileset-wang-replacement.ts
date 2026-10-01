import { PixelTilesetInputSchema, type CanvasOperation, type PixelTileset, type WangSet } from '@aidraw/core';

type WangReplacement = Extract<CanvasOperation, { kind: 'pixel.tileset.wang.replace' | 'pixel.asset.replace' }>;

export function tilesetWangReplacementOperation(tileset: PixelTileset, wangSets: WangSet[]): WangReplacement {
  if (!tileset.spriteAssetId) throw new Error('Image-collection Wang metadata requires its guarded authoring path.');
  if (PixelTilesetInputSchema.safeParse(tileset).success && tileset.wangSets.every(set => set.name === set.name.trim() && set.colors.every(color => color.name === color.name.trim()))) {
    return { kind: 'pixel.tileset.wang.replace', tilesetId: tileset.id, wangSets, expectedRevision: tileset.revision };
  }
  const asset = structuredClone(tileset); asset.wangSets = structuredClone(wangSets);
  return { kind: 'pixel.asset.replace', asset, expectedRevision: tileset.revision };
}
