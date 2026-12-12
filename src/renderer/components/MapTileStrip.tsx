import { useEffect, useRef } from 'react';
import { tilesetLocalIdSpan, type PixelDocument, type PixelTileset } from '@aidraw/core';
import { resolveTilesetTileSource } from '../../common/tile-animation';
import { drawSpriteRegionThumbnail } from '../canvas/pixel-bitmap';

function TileSample({ document, tileset, id }: { document: PixelDocument; tileset: PixelTileset; id: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = ref.current?.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, 24, 24);
    context.save();
    try {
      const { sprite, rect } = resolveTilesetTileSource(document, tileset, id);
      const ratio = 24 / Math.max(rect.width, rect.height);
      const width = Math.max(1, Math.round(rect.width * ratio));
      const height = Math.max(1, Math.round(rect.height * ratio));
      context.translate(Math.floor((24 - width) / 2), Math.floor((24 - height) / 2));
      drawSpriteRegionThumbnail(context, sprite, sprite.frameIds[0], document.palette, rect, width, height);
    } catch {
      // The ID stays visible even if the source image has become unavailable.
      context.fillStyle = '#748aa6';
      context.fillText(String(id), 2, 15);
    } finally { context.restore(); }
  }, [document, tileset, id]);
  return <canvas width={24} height={24} ref={ref} aria-hidden="true"/>;
}

export function MapTileStrip({ document, tileset, collectionIds, current, select }: {
  document: PixelDocument; tileset: PixelTileset; collectionIds: number[]; current: number; select: (value: string) => void;
}) {
  const count = collectionIds.length || tilesetLocalIdSpan(tileset);
  const index = collectionIds.length ? collectionIds.indexOf(current) : current;
  const start = Number.isSafeInteger(index) && index >= 0 && index < count ? Math.floor(index / 8) * 8 : 0;
  const idAt = (i: number) => collectionIds[i] ?? i;
  return <div className="map-tile-strip" role="group" aria-label="Tile samples">
    {start > 0 && <button type="button" aria-label="Select previous eight tiles" onClick={() => select(String(idAt(start - 8)))}>‹</button>}
    {Array.from({ length: Math.min(8, count - start) }, (_, i) => {
      const id = idAt(start + i);
      return <button type="button" key={id} title={'Tile ' + id} aria-label={'Use tile ' + id} aria-pressed={id === current}
        onClick={event => { if (event.currentTarget.isConnected) select(String(id)); }}>
        <TileSample document={document} tileset={tileset} id={id}/>
      </button>;
    })}
    {start + 8 < count && <button type="button" aria-label="Select next eight tiles" onClick={() => select(String(idAt(start + 8)))}>›</button>}
  </div>;
}
