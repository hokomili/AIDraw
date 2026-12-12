import {
  isImageCollectionTileset,
  tilesetLocalIdSpan,
  type PixelDocument,
  type PixelTilemap,
  type PixelTileset,
} from '@aidraw/core';
import { useRef } from 'react';
import { imageCollectionAuthoringTileIds } from '../../common/map-tile-authoring';
import { MapTileStrip } from './MapTileStrip';
import { CollectionTileChoice } from './CollectionTileChoice';

export interface CurrentMapTileControlProps {
  document: PixelDocument;
  map: PixelTilemap;
  tilesets: PixelTileset[];
  tilesetId?: string;
  tileIdDraft: string;
  onTilesetChange: (tilesetId: string) => void;
  onTileIdDraftChange: (value: string) => void;
  tilesetRef?: (element: HTMLSelectElement | null) => void;
}

export function CurrentMapTileControl({
  document,
  map,
  tilesets,
  tilesetId,
  tileIdDraft,
  onTilesetChange,
  onTileIdDraftChange,
  tilesetRef,
}: CurrentMapTileControlProps) {
  const tilesetFieldSourceRef = useRef<{ source: HTMLSelectElement; lease: object } | undefined>(undefined);
  const tileIdFieldSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  const bindTilesetSource = (source: HTMLSelectElement | null) => {
    if (source) { tilesetFieldSourceRef.current = { source, lease: fieldLease }; tilesetRef?.(source); }
    else if (tilesetFieldSourceRef.current?.lease === fieldLease) { tilesetFieldSourceRef.current = undefined; tilesetRef?.(null); }
  };
  const tileset = tilesets.find((entry) => entry.id === tilesetId);
  const collectionIds = tileset && isImageCollectionTileset(tileset)
    ? imageCollectionAuthoringTileIds(tileset)
    : [];
  const parsedTileId = tileIdDraft.trim() ? Number(tileIdDraft) : Number.NaN;
  const collectionTile = tileset && isImageCollectionTileset(tileset) && Number.isSafeInteger(parsedTileId)
    ? tileset.tiles[parsedTileId]
    : undefined;
  const collectionSource = collectionTile?.imageAssetId ? document.pixelAssets[collectionTile.imageAssetId] : undefined;
  const atlasTileAvailable = Boolean(tileset
    && !isImageCollectionTileset(tileset)
    && Number.isSafeInteger(parsedTileId)
    && parsedTileId >= 0
    && parsedTileId < tilesetLocalIdSpan(tileset));
  const summary = tileset && isImageCollectionTileset(tileset)
    ? collectionSource?.type === 'sprite'
      ? `Collection tile ${parsedTileId}: ${collectionSource.name}, ${collectionSource.width} × ${collectionSource.height} px. Sparse gaps are unavailable.`
      : `Collection tile ${tileIdDraft || '—'} is unavailable; choose an exact authored sparse ID.`
    : tileset && atlasTileAvailable
      ? `Atlas tile ${tileIdDraft || '—'}: ${tileset.tileWidth} × ${tileset.tileHeight} px source crop.`
      : tileset
        ? `Atlas tile ${tileIdDraft || '—'} is unavailable; choose an ID from 0 through ${Math.max(0, tilesetLocalIdSpan(tileset) - 1)}.`
      : 'No attached tileset is available for the Current tile choice.';

  return <div className="current-map-tile-control" key={JSON.stringify([document.id, map.id])} role="group" aria-label="Current map tile">
    {tileset && <MapTileStrip document={document} tileset={tileset} collectionIds={collectionIds} current={parsedTileId} select={onTileIdDraftChange} />}
    <select
      ref={bindTilesetSource}
      aria-label="Current tile tileset"
      aria-describedby="current-map-tile-summary"
      value={tileset?.id ?? ''}
      onChange={(event) => { if (event.currentTarget.isConnected && tilesetFieldSourceRef.current?.source === event.currentTarget && tilesetFieldSourceRef.current?.lease === fieldLease) onTilesetChange(event.currentTarget.value); }}
      title="Exact attached tileset used by ordinary tile painting and the built-in Current tile stamp"
    >
      <option value="" disabled>Attached tileset</option>
      {tilesets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{isImageCollectionTileset(entry) ? ' · image collection' : ' · atlas'}</option>)}
    </select>
    <label className="current-map-tile-id-control">
      <span>Tile ID</span>
      {tileset && isImageCollectionTileset(tileset)
        ? <CollectionTileChoice
            key={JSON.stringify([document.id, map.id, tileset.id])}
            availableTileIds={collectionIds}
            aria-label="Current tile local tile ID"
            aria-describedby="current-map-tile-summary"
            value={tileIdDraft}
            onChange={onTileIdDraftChange}
            label={(tileId) => {
              const sourceId = tileset.tiles[tileId].imageAssetId;
              const source = sourceId ? document.pixelAssets[sourceId] : undefined;
              return source?.type === 'sprite'
                ? `${tileId} · ${source.name} · ${source.width}×${source.height}`
                : `${tileId} · unavailable source`;
            }}
          />
        : <input
            key={JSON.stringify([document.id, map.id, tileset?.id])}
            aria-label="Current tile local tile ID"
            aria-describedby="current-map-tile-summary"
            type="number"
            min={0}
            max={Math.max(0, tileset ? tilesetLocalIdSpan(tileset) - 1 : 0)}
            step={1}
            value={tileIdDraft}
            ref={(source) => { if (source) tileIdFieldSourceRef.current = { source, lease: fieldLease }; else if (tileIdFieldSourceRef.current?.lease === fieldLease) tileIdFieldSourceRef.current = undefined; }}
            onChange={(event) => { if (event.currentTarget.isConnected && tileIdFieldSourceRef.current?.source === event.currentTarget && tileIdFieldSourceRef.current?.lease === fieldLease) onTileIdDraftChange(event.currentTarget.value); }}
          />}
    </label>
    <small id="current-map-tile-summary" aria-live="polite">{map.name}: {summary}</small>
  </div>;
}
