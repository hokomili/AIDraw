import { z } from 'zod';
import { authorSprite, planStarterTiles, starterLegend } from '../common/starter-tiles';
import {
  createId, createPixelDocument, createPixelSprite, createPixelTileset, resolveTilesetForGid,
  writePixelRuns, writeTileRuns, type AIDrawDocument, type PixelDocument, type PixelSprite,
} from '@aidraw/core';

export const previewInput = z.enum(['none', 'after', 'compare']).default('after')
  .describe('Skip images, show the result, or compare before and after.');
const rows = z.array(z.string().min(1).max(1024)).min(1).max(1024);
const name = z.string().trim().min(1).max(120);
const color = z.string().regex(/^#[\da-f]{6}([\da-f]{2})?$/i);
const colors = z.record(z.string().length(1), color).describe('One ASCII character per #RRGGBB or #RRGGBBAA color. Dot is always transparent.');
const duration = z.number().int().min(1).max(60000);
const target = {
  preview: previewInput,
  documentId: z.string().min(1),
  revision: z.number().int().nonnegative().describe('Document revision from the latest result.'),
  clientOperationId: z.string().min(1).max(200).optional().describe('Optional stable key for an exact retry.'),
};

export const spriteInput = z.strictObject({
  name, preview: previewInput, colors, rows: rows.describe('First frame. All rows and frames must have equal dimensions.'),
  durationMs: duration.default(100),
  frames: z.array(z.strictObject({ rows, durationMs: duration.optional() })).max(63).optional().describe('Additional frames in playback order.'),
  tag: name.optional().describe('Name one animation covering all frames.'),
});
export const mapInput = z.strictObject({
  name, preview: previewInput, colors: colors.optional(),
  tiles: z.record(z.string().length(1), rows).optional().describe('Custom tile symbols to equal-sized pixel rows. Supply colors too.'),
  rows: rows.describe('Dot clears a cell. Omit colors and tiles for starter tiles. ' + starterLegend),
});
export const paintInput = z.strictObject({
  ...target, rows, legend: z.union([z.record(z.string().length(1), z.number().int().min(0).max(0xffffffff)), z.literal('starter')])
    .describe('ASCII to palette index or tile GID. Dot clears. Use "starter" once on a map without tiles. ' + starterLegend),
  x: z.number().int().default(0), y: z.number().int().default(0),
  assetId: z.string().optional(), layerId: z.string().optional(), frameId: z.string().optional(),
});
export const drawInput = z.strictObject({
  preview: previewInput, documentId: target.documentId.optional(), revision: target.revision.optional(),
  layerId: z.string().optional(), clientOperationId: target.clientOperationId,
  newDocument: z.strictObject({
    name, width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(8192),
    background: color.nullable().default(null),
  }).optional().describe('Create a new illustration instead of editing a documentId. Omit revision, layerId and clientOperationId.'),
  shapes: z.array(z.strictObject({
    type: z.enum(['rectangle','ellipse','path','text']), name: name.optional(),
    x: z.number().default(0), y: z.number().default(0), width: z.number().positive().optional(), height: z.number().positive().optional(),
    path: z.string().min(1).max(65536).optional().describe('SVG path data for a single editable contour.'),
    text: z.string().min(1).max(10000).optional(), fill: color, stroke: color.optional(), strokeWidth: z.number().positive().optional(),
  })).min(1).max(256),
});

function symbols<T>(record: Record<string, T>) {
  const entries = Object.entries(record);
  if (entries.some(([symbol]) => symbol === '.' || !/^[ -~]$/.test(symbol))) throw new Error('Use printable ASCII symbols other than "." in the legend.');
  return entries;
}

function size(grid: string[]) {
  const width = grid[0].length;
  if (grid.some(row => row.length !== width)) throw new Error('Rows must form a rectangle. Pad empty cells with dots.');
  return { width, height: grid.length };
}

// Compile the same text representation into either pixel indices or Tiled GIDs.
function runs(grid: string[], legend: Map<string, number>, left = 0, top = 0) {
  const result: { x: number; y: number; length: number; value: number }[] = [];
  for (const [y, row] of grid.entries()) {
    for (let x = 0; x < row.length;) {
      const value = row[x] === '.' ? 0 : legend.get(row[x]);
      if (value === undefined) throw new Error(`Unknown symbol at row ${y + 1}, column ${x + 1}. Add it to the legend.`);
      let end = x + 1;
      while (row[end] === row[x]) end++;
      result.push({ x: left + x, y: top + y, length: end - x, value });
      if (result.length > 65536) throw new Error('Too many runs. Split this artwork into smaller regions.');
      x = end;
    }
  }
  return result;
}

function paletteFor(document: PixelDocument, input: Record<string, string>) {
  const palette = [document.palette[0]];
  const legend = new Map<string, number>();
  for (const [symbol, color] of symbols(input)) {
    const index = palette.length;
    palette.push({ id: document.palette[index]?.id ?? createId('color'), name: symbol === ' ' ? 'Space' : symbol, color });
    legend.set(symbol, index);
  }
  return { legend, operation: { kind: 'pixel.palette.replace', palette } };
}

export function planSprite(input: z.output<typeof spriteInput>, actorId: string) {
  const { width, height } = size(input.rows);
  const frames = [{ rows: input.rows, durationMs: input.durationMs }, ...(input.frames ?? [])];
  if (width * height * frames.length > 262144) throw new Error('Use at most 262144 pixels across all frames or import a sprite sheet.');
  const doc = createPixelDocument('sprite', input.name);
  const { legend, operation } = paletteFor(doc, input.colors);
  const base = doc.pixelAssets[doc.activeAssetId] as PixelSprite;
  base.width = width;
  base.height = height;
  const sprite = structuredClone(base);
  sprite.name = input.name;
  for (const [i, data] of frames.entries()) {
    const frameSize = size(data.rows);
    if (width !== frameSize.width || height !== frameSize.height) throw new Error(`Frame ${i + 1} must be ${width} × ${height}.`);
    const source = i === 0 ? sprite : createPixelSprite(input.name, width, height);
    const frame = source.frames[source.frameIds[0]];
    const cel = Object.values(source.cels)[0];
    frame.name = `Frame ${i + 1}`;
    frame.durationMs = data.durationMs ?? input.durationMs;
    cel.layerId = sprite.layerIds[0];
    cel.name = 'Pixels · ' + frame.name;
    writePixelRuns(cel, runs(data.rows, legend).map(({ value, ...run }) => ({ ...run, index: value })));
    if (i) {
      sprite.frameIds.push(frame.id);
      sprite.frames[frame.id] = frame;
      sprite.cels[cel.id] = cel;
    }
  }
  authorSprite(sprite, actorId);
  if (input.tag) sprite.tags.push({ id: createId('tag'), name: input.tag, fromFrameId: sprite.frameIds[0], toFrameId: sprite.frameIds.at(-1)!, direction: 'forward', color: '#367ae8' });
  return { doc, operations: [operation, { kind: 'pixel.asset.replace', asset: sprite, expectedRevision: 0 }] };
}

export function planMap(input: z.output<typeof mapInput>, actorId: string) {
  const { width, height } = size(input.rows);
  if (width * height > 262144) throw new Error('Use at most 262144 map cells.');
  const doc = createPixelDocument('tilemap', input.name);
  const base = doc.pixelAssets[doc.activeAssetId];
  if (base.type !== 'tilemap') throw new Error('Tile map required.');
  Object.assign(base, { width, height });
  if (!input.tiles && !input.colors) {
    const map = structuredClone(base);
    map.createdBy = map.layers[map.layerIds[0]].createdBy = actorId;
    const { operations, gids, attached } = planStarterTiles(doc, map, actorId);
    const data = runs(input.rows, new Map(Object.entries(gids)));
    writeTileRuns(attached.layers[attached.layerIds[0]].chunks!, data.map(({ value, ...run }) => ({ ...run, gid: value })));
    return { doc, gids, operations };
  }
  if (!input.tiles || !input.colors) throw new Error('Supply both tiles and colors, or omit both for starter tiles.');
  const tiles = symbols(input.tiles);
  if (!tiles.length) throw new Error('Define at least one tile.');
  const tile = size(tiles[0][1]);
  const columns = Math.ceil(Math.sqrt(tiles.length));
  const rowCount = Math.ceil(tiles.length / columns);
  if (tile.width * tile.height * columns * rowCount > 262144) throw new Error('Use at most 262144 atlas pixels.');
  Object.assign(base, { tileWidth: tile.width, tileHeight: tile.height });
  const map = structuredClone(base);
  const { legend, operation } = paletteFor(doc, input.colors);
  const atlas = createPixelSprite('Tile artwork', columns * tile.width, rowCount * tile.height);
  authorSprite(atlas, actorId);
  const set = createPixelTileset('Tiles', atlas.id, tile.width, tile.height, columns, rowCount);
  set.createdBy = map.createdBy = actorId;
  const gids = new Map<string, number>();
  const pixels = tiles.flatMap(([symbol, grid], index) => {
    const bounds = size(grid);
    if (bounds.width !== tile.width || bounds.height !== tile.height) throw new Error('All tiles must have equal dimensions.');
    gids.set(symbol, set.firstGid + index);
    return runs(grid, legend, (index % columns) * tile.width, Math.floor(index / columns) * tile.height);
  });
  writePixelRuns(Object.values(atlas.cels)[0], pixels.map(({ value, ...run }) => ({ ...run, index: value })));
  map.tilesetIds = [set.id];
  const layer = map.layers[map.layerIds[0]];
  layer.createdBy = actorId;
  writeTileRuns(layer.chunks!, runs(input.rows, gids).map(({ value, ...run }) => ({ ...run, gid: value })));
  return { doc, gids: Object.fromEntries(gids), operations: [operation, { kind: 'pixel.asset.add', asset: atlas },
    { kind: 'pixel.asset.add', asset: set }, { kind: 'pixel.asset.replace', asset: map, expectedRevision: 0 }] };
}

export function planPaint(doc: AIDrawDocument, input: z.output<typeof paintInput>, actorId: string) {
  if (doc.kind !== 'pixel') throw new Error('Choose a sprite or tile map.');
  const asset = doc.pixelAssets[input.assetId ?? doc.activeAssetId];
  if (!asset || (asset.type !== 'sprite' && asset.type !== 'tilemap')) throw new Error('Choose a sprite or tile map asset.');
  const { width, height } = size(input.rows);
  const { x, y } = input;
  if (width * height > 262144 || (!(asset.type === 'tilemap' && asset.infinite) && (x < 0 || y < 0 || x + width > asset.width || y + height > asset.height))) {
    throw new Error('Place the region inside the canvas and limit it to 262144 cells.');
  }
  const layerId = input.layerId ?? asset.layerIds[0];
  const layer = asset.layers[layerId];
  if (!layer || layer.locked) throw new Error('Choose an unlocked layer.');
  if (input.legend === 'starter') {
    if (asset.type !== 'tilemap' || layer.type !== 'tile' || input.frameId !== undefined || asset.tilesetIds.length) {
      throw new Error('Use "starter" only on a tile layer without attached tilesets. Otherwise pass the returned gids as legend.');
    }
    const { operations, gids } = planStarterTiles(doc, asset, actorId);
    const data = runs(input.rows, new Map(Object.entries(gids)), x, y);
    operations.push({ kind: 'pixel.tilemap.region', mapId: asset.id, layerId, expectedRevision: layer.revision,
      runs: data.map(({ value, ...run }) => ({ ...run, gid: value })) });
    return { operations, gids };
  }
  const data = runs(input.rows, new Map(symbols(input.legend)), x, y);
  if (asset.type === 'tilemap') {
    if (layer.type !== 'tile' || input.frameId !== undefined) throw new Error('Choose a tile layer without a frame.');
    const mapped = new Map<number, boolean>();
    for (const { value } of data) {
      if (!value || mapped.has(value)) continue;
      if (!resolveTilesetForGid(doc, asset, value)) throw new Error(`GID ${value} does not belong to an attached tileset.`);
      mapped.set(value, true);
    }
    return { operations: [{ kind: 'pixel.tilemap.region', mapId: asset.id, layerId, expectedRevision: layer.revision,
      runs: data.map(({ value, ...run }) => ({ ...run, gid: value })) }] };
  }
  const cel = Object.values(asset.cels).find(c => c.layerId === layerId && c.frameId === (input.frameId ?? asset.frameIds[0]));
  if (!cel || cel.linkedToCelId) throw new Error('Choose an existing unlinked cel by frame and layer.');
  if (data.some(run => run.value >= doc.palette.length)) throw new Error('Choose indices from the observed palette.');
  return { operations: [{ kind: 'pixel.cel.region', spriteId: asset.id, celId: cel.id, expectedRevision: cel.revision,
    runs: data.map(({ value, ...run }) => ({ ...run, index: value })) }] };
}

export function planDraw(doc: AIDrawDocument, input: z.output<typeof drawInput>) {
  if (doc.kind !== 'illustration') throw new Error('Choose an illustration.');
  const layerId = input.layerId ?? doc.layerIds.find(id => doc.layers[id].type === 'vector' && !doc.layers[id].locked);
  if (!layerId || doc.layers[layerId]?.type !== 'vector' || doc.layers[layerId].locked) throw new Error('Choose an unlocked vector layer.');
  return input.shapes.map(({ type, name, x, y, width, height, fill, stroke, strokeWidth, path, text }, i) => {
    const shape = type === 'rectangle' || type === 'ellipse';
    if ((type === 'path') !== (path !== undefined) || (type === 'text') !== (text !== undefined)
      || (shape ? !width || !height : !!width || !!height) || (strokeWidth && !stroke) || (type === 'text' && stroke)) {
      throw new Error(`Check shapes[${i}]. Use width and height for rectangles or ellipses, path for paths, text for text. Only shapes and paths support strokes.`);
    }
    return { kind: 'illustration.object.add', object: {
      id: createId('object'), name: name ?? `${type} ${i + 1}`, layerId, transform: { x, y },
      ...(type === 'text' ? { type, text, ranges: [{ start: 0, end: text!.length, fontFamily: 'Arial', fontSize: 24, fontStyle: 'normal', fontWeight: 400, color: fill, letterSpacing: 0 }] } : type === 'path' ? { type, pathData: path, closed: /z\s*$/i.test(path!) }
        : { type: 'shape', shape: type, width, height }),
      ...(type !== 'text' ? { fill: { kind: 'solid', color: fill }, stroke: { opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [], paint: stroke ? { kind: 'solid', color: stroke } : { kind: 'none' }, width: strokeWidth ?? 1 } } : {}),
    } };
  });
}
