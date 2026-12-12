import {
  HUMAN_ACTOR, createPixelSprite, createPixelTileset, nextTilesetFirstGid, writePixelRuns,
  type CanvasOperation, type PixelDocument, type PixelTilemap, type PixelSprite,
} from '@aidraw/core';

export const STARTER_TILES = [
  { symbol: 'G', name: 'Grass', colors: [14, 7] },
  { symbol: 'W', name: 'Water', colors: [9, 10] },
  { symbol: 'S', name: 'Sand', colors: [15, 6] },
  { symbol: 'R', name: 'Rock', colors: [2, 3] },
] as const;

export const starterLegend = STARTER_TILES.map(tile => tile.symbol + ' = ' + tile.name).join(', ');

export function starterGids(firstGid: number, count: number): Record<string, number> {
  return Object.fromEntries(STARTER_TILES.slice(0, count).map(({ symbol }, i) => [symbol, firstGid + i]));
}

export function authorSprite(sprite: PixelSprite, actorId: string) {
  for (const entity of [sprite, ...Object.values(sprite.layers), ...Object.values(sprite.frames), ...Object.values(sprite.cels)]) {
    entity.createdBy = actorId;
  }
}

// Start a blank map without changing its palette, geometry, layers or cells.
export function planStarterTiles(document: PixelDocument, map: PixelTilemap, actorId = HUMAN_ACTOR.id) {
  if (map.tilesetIds.length) throw new Error('This map already has tiles.');
  const { tileWidth: width, tileHeight: height } = map;
  const colors = document.palette.flatMap((entry, i) => i && !/^#[a-f0-9]{6}00$/i.test(entry.color) ? [i] : []);
  if (!colors.length) throw new Error('Add a visible color to the palette before creating tiles.');
  const count = width * height > 65536 ? 1 : STARTER_TILES.length;
  const sprite = createPixelSprite('Starter tile artwork', width * count, height);
  const tileset = createPixelTileset('Starter tiles', sprite.id, width, height, count, 1);
  tileset.firstGid = nextTilesetFirstGid(Object.values(document.pixelAssets).filter(asset => asset.type === 'tileset'));
  const runs = [];
  const gids = starterGids(tileset.firstGid, count);
  authorSprite(sprite, actorId);
  tileset.createdBy = actorId;
  for (let tile = 0; tile < count; tile++) {
    const { colors: swatches } = STARTER_TILES[tile];
    const [base, highlight] = swatches.map(index => colors.includes(index) ? index : colors[(index - 1) % colors.length]);
    for (let y = 0; y < height; y++) {
      runs.push({ x: tile * width, y, length: width, index: base });
      if (y % 6 === 2 && width >= 4) {
        const length = Math.max(1, Math.floor(width / 5));
        runs.push({ x: tile * width + (y * 7 + tile * 3) % (width - length), y, length, index: highlight });
      }
    }
  }
  writePixelRuns(Object.values(sprite.cels)[0], runs);
  const attached = { ...map, tilesetIds: [tileset.id] };
  const operations: CanvasOperation[] = [
    { kind: 'pixel.asset.add', asset: sprite },
    { kind: 'pixel.asset.add', asset: tileset },
    { kind: 'pixel.asset.replace', asset: attached, expectedRevision: map.revision },
  ];
  return { operations, gids, attached };
}

export function starterTiles(document: PixelDocument, map: PixelTilemap): CanvasOperation[] {
  return planStarterTiles(document, map).operations;
}
