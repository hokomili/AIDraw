import type { PixelSprite, PixelTileset } from '@aidraw/core';
import type { TilesetMetadataRemap } from '../../common/tileset-reslice';

export interface SliceDraft {
  tileWidth: string;
  tileHeight: string;
  margin: string;
  spacing: string;
}

export function tilesetSliceReviewIdentity(tileset: PixelTileset, sourceSprite: PixelSprite | undefined, draft: SliceDraft, remap: TilesetMetadataRemap): string {
  return JSON.stringify([
    tileset.id, tileset.revision,
    sourceSprite?.id, sourceSprite?.revision, sourceSprite?.width, sourceSprite?.height,
    draft.tileWidth, draft.tileHeight, draft.margin, draft.spacing, remap,
  ]);
}
