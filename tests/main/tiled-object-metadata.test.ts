import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, type CollisionShape, type PixelDocument, type PixelTilemap, type PixelTileset, type TilemapLayer } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { exportDocument } from '../../src/main/export-document';
import { importDocument } from '../../src/main/import-document';
import { readNativeDocument, writeNativeDocument } from '../../src/main/persistence';
import { TILED_PALETTE_CONVERSION_WARNING } from '../../src/common/import-warnings';

function fixture(name: string | number | boolean, className: string | number | boolean) {
  const document = createPixelDocument('project', 'Object metadata'); const sprite = createPixelSprite('Source', 1, 1); const tileset = createPixelTileset('Tile metadata', sprite.id, 1, 1, 1, 1); const map = createPixelTilemap('Map metadata');
  map.width = 2; map.height = 2; map.tileWidth = 1; map.tileHeight = 1; map.tilesetIds = [tileset.id];
  const shapes: CollisionShape[] = (['rectangle', 'ellipse', 'polygon', 'polyline'] as const).map((type) => ({ id: `shape-${type}`, type, x: -12.5, y: 3, width: 20, height: 30, points: type === 'polygon' || type === 'polyline' ? [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 4, y: 12 }] : undefined, properties: { name, class: className, retained: '00123', enabled: false, ['__proto__']: 'own' } }));
  tileset.tiles[0] = { id: 0, sourceX: 0, sourceY: 0, animation: [], probability: 1, properties: {}, collisions: structuredClone(shapes) };
  const layer: TilemapLayer = { ...map.layers[map.layerIds[0]], id: 'objects', name: 'Objects', type: 'object', objects: [...shapes, { id: 'tile-object', type: 'tile', gid: 1, x: 1, y: 1, width: 1, height: 1, rotation: 0, name: String(name), className: String(className), properties: { name, class: className } }] }; delete layer.chunks; map.layers[layer.id] = layer; map.layerIds.push(layer.id);
  document.pixelAssets = { [sprite.id]: sprite, [tileset.id]: tileset, [map.id]: map }; document.assetIds = [sprite.id, tileset.id, map.id]; document.activeAssetId = map.id;
  return { document, map, tileset, shapes };
}
function observed(document: PixelDocument) {
  const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const tileset = document.pixelAssets[map.tilesetIds[0]] as PixelTileset;
  const objects = map.layers[map.layerIds.find((id) => map.layers[id].type === 'object')!].objects!;
  return { shapes: objects.filter((object) => object.type !== 'tile').map((object) => ({ ...object, id: undefined })), collisions: tileset.tiles[0].collisions.map((object) => ({ ...object, id: undefined })), tile: { ...objects.find((object) => object.type === 'tile'), id: undefined } };
}
async function roundTrip(document: PixelDocument, format: 'tiled-json' | 'tiled-xml') {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-tiled-object-metadata-'));
  try {
    const native = await writeNativeDocument(join(root, 'metadata.aidraw'), document, 'test'); expect(observed((await readNativeDocument(native)).document as PixelDocument)).toEqual(observed(document));
    const artifact = await exportDocument(document, format); expect(artifact.report.warnings).toEqual([]);
    const target = join(root, format === 'tiled-json' ? 'metadata.tmj' : 'metadata.tmx'); await writeFile(target, artifact.data);
    for (const companion of artifact.companions ?? []) await writeFile(join(root, companion.name), companion.data);
    const imported = await importDocument(target, true); expect(imported.warnings.filter((warning) => warning !== TILED_PALETTE_CONVERSION_WARNING)).toEqual([]); expect(observed(imported.documents[0] as PixelDocument)).toEqual(observed(document));
  } finally { await rm(root, { recursive: true, force: true }); }
}

describe.each(['tiled-json', 'tiled-xml'] as const)('Tiled object metadata fidelity in %s', (format) => {
  it.each(['rectangle', 'ellipse', 'polygon', 'polyline'])('keeps the class %j separate from geometry on every map shape and tile collision', async (className) => { await roundTrip(fixture('Entrance', className).document, format); });
  it.each([{ name: true, className: 2.5 }, { name: 123, className: false }])('retains explicitly typed reserved properties $name / $className', async ({ name, className }) => { await roundTrip(fixture(name, className).document, format); });
  it.each([{ name: '00123', className: '00042' }, { name: '  & " literal  ', className: '  true  ' }, { name: 'false', className: '123' }])('retains exact literal names/classes $name / $className', async ({ name, className }) => { await roundTrip(fixture(name, className).document, format); });
});

it('preserves the predecessor canonical collision and map-object JSON extension without treating its geometry type as a class', async () => {
  const f = fixture('Legacy', 'kept class'); const artifact = await exportDocument(f.document, 'tiled-json'); const data = JSON.parse(artifact.data.toString());
  const tile = data.tilesets[0].tiles[0]; delete tile.objectgroup; tile.collisions = f.shapes;
  data.layers.find((layer: any) => layer.type === 'objectgroup').objects = f.shapes;
  const root = await mkdtemp(join(tmpdir(), 'aidraw-legacy-object-geometry-'));
  try {
    const target = join(root, 'legacy.tmj'); await writeFile(target, JSON.stringify(data));
    for (const companion of artifact.companions ?? []) await writeFile(join(root, companion.name), companion.data);
    const imported = await importDocument(target, true); const actual = observed(imported.documents[0] as PixelDocument); const expected = observed(f.document);
    expect(actual.shapes).toEqual(expected.shapes); expect(actual.collisions).toEqual(expected.collisions);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it.each(['tiled-json', 'tiled-xml'] as const)('reads standard classes and geometry without optional name/property fields in %s', async (format) => {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-standard-object-classes-'));
  const points = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 4, y: 12 }];
  const common = { x: 0, y: 0, width: 16, height: 16 };
  const objects = [{ ...common, id: 1, type: 'ellipse' }, { ...common, id: 2, class: 'polygon', type: 'rectangle', ellipse: true }, { ...common, id: 3, class: '00123', polygon: points }, { ...common, id: 4, class: '  true  ', polyline: points }];
  const xmlObjects = ['type="ellipse"/>', 'class="polygon" type="rectangle"><ellipse/></object>', 'class="00123"><polygon points="0,0 8,0 4,12"/></object>', 'class="  true  "><polyline points="0,0 8,0 4,12"/></object>'].map((suffix, index) => `<object id="${index + 1}" x="0" y="0" width="16" height="16" ${suffix}`).join('');
  try {
    const target = join(root, format === 'tiled-json' ? 'standard.tmj' : 'standard.tmx');
    await writeFile(target, format === 'tiled-json' ? JSON.stringify({ type: 'map', orientation: 'orthogonal', width: 1, height: 1, tilewidth: 16, tileheight: 16, tilesets: [], layers: [{ type: 'tilelayer', name: 'Ground', width: 1, height: 1, data: [0] }, { type: 'objectgroup', name: 'Objects', objects }] }) : `<map orientation="orthogonal" width="1" height="1" tilewidth="16" tileheight="16"><layer id="1" name="Ground" width="1" height="1"><data encoding="csv">0</data></layer><objectgroup id="2" name="Objects">${xmlObjects}</objectgroup></map>`);
    const imported = await importDocument(target, true); expect(imported.warnings.filter((warning) => warning !== TILED_PALETTE_CONVERSION_WARNING)).toEqual([]); const document = imported.documents[0] as PixelDocument; const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const shapes = Object.values(map.layers).find((layer) => layer.type === 'object')!.objects!;
    expect(shapes.map((shape) => ({ type: shape.type, properties: shape.properties }))).toEqual(['rectangle', 'ellipse', 'polygon', 'polyline'].map((type, index) => ({ type, properties: { name: '', class: ['ellipse', 'polygon', '00123', '  true  '][index] } })));
    expect(shapes.map((shape) => ({ x: shape.x, y: shape.y, width: shape.width, height: shape.height, points: 'points' in shape ? shape.points : undefined }))).toEqual(objects.map((object) => ({ ...common, points: 'polygon' in object ? object.polygon : 'polyline' in object ? object.polyline : undefined })));
  } finally { await rm(root, { recursive: true, force: true }); }
});
