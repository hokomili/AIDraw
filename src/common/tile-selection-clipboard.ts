import { decodeTiledGid, resolveTilesetForGid, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import type { GridSelectionClipboard } from './grid-selection';

export interface TileSelectionClipboard {
  kind: 'tile';
  sourceDocumentId: string;
  grid: GridSelectionClipboard<number>;
  references: Array<{ gid: number; tilesetId: string; localId: number }>;
}

/** GIDs belong to attached tilesets, even when two maps share one document. */
export function createTileSelectionClipboard(document: PixelDocument, map: PixelTilemap, grid: GridSelectionClipboard<number>): TileSelectionClipboard {
  const references = new Map<number, TileSelectionClipboard['references'][number]>();
  for (const cell of grid.cells) {
    const { gid } = decodeTiledGid(cell.value);
    if (!gid || references.has(gid)) continue;
    const resolved = resolveTilesetForGid(document, map, gid);
    if (!resolved) throw new Error(`Selected tile GID ${gid} has no attached source tileset. The previous tile clipboard was kept.`);
    references.set(gid, { gid, tilesetId: resolved.tileset.id, localId: resolved.localId });
  }
  return { kind: 'tile', sourceDocumentId: document.id, grid, references: [...references.values()] };
}

export function assertTileSelectionClipboardCompatible(document: PixelDocument, map: PixelTilemap, clipboard: TileSelectionClipboard): void {
  if (clipboard.sourceDocumentId !== document.id) throw new Error('Tile selections keep project-local GIDs and can only be pasted inside their source project.');
  for (const reference of clipboard.references) {
    const resolved = resolveTilesetForGid(document, map, reference.gid);
    if (!resolved || resolved.tileset.id !== reference.tilesetId || resolved.localId !== reference.localId) {
      throw new Error(`Copied tile GID ${reference.gid} no longer resolves to the same tileset and tile in this map. Attach the original tileset or copy the selection again; nothing was pasted.`);
    }
  }
}
