import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, nowIso, type PixelDocument, type PixelTilemap, type PixelTileset } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { replaceCustomProperty, setCustomProperty } from '../../src/renderer/custom-properties';
import { exportDocument } from '../../src/main/export-document';
import { importDocument } from '../../src/main/import-document';
import { readNativeDocument, writeNativeDocument } from '../../src/main/persistence';
import { TILED_PALETTE_CONVERSION_WARNING } from '../../src/common/import-warnings';

function fixture() {
  const document = createPixelDocument('project'); const sprite = createPixelSprite('Property pixels', 1, 1);
  const tileset = createPixelTileset('Property tiles', sprite.id, 1, 1, 1, 1); const map = createPixelTilemap('Property map');
  map.width = 1; map.height = 1; map.tileWidth = 1; map.tileHeight = 1; map.tilesetIds = [tileset.id];
  tileset.tiles[0] = { id: 0, sourceX: 0, sourceY: 0, probability: 1, animation: [], properties: {}, collisions: [{ id: 'property-collision', type: 'rectangle', x: 0, y: 0, width: 1, height: 1, properties: { name: '', class: '' } }] };
  document.pixelAssets = { [sprite.id]: sprite, [tileset.id]: tileset, [map.id]: map }; document.assetIds = [sprite.id, tileset.id, map.id]; document.activeAssetId = map.id;
  let properties = setCustomProperty({}, 'numberText', '123', 'string');
  properties = setCustomProperty(properties, 'booleanText', 'true', 'string');
  properties = setCustomProperty(properties, 'emptyText', '', 'string');
  properties = setCustomProperty(properties, 'numeric', '2.5', 'number');
  properties = setCustomProperty(properties, 'enabled', 'false', 'boolean');
  return { document, sprite, tileset, map, properties, collisionProperties: { ...properties, name: '', class: '' } };
}
function observed(document: PixelDocument) {
  const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const tileset = document.pixelAssets[map.tilesetIds[0]] as PixelTileset;
  return [map.properties, tileset.tiles[0].properties, tileset.tiles[0].collisions[0].properties];
}

describe('explicit authored property persistence and interchange', () => {
  it('imports exact XML property attributes and text bodies while preserving structural boolean and numeric fields', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-property-xml-'));
    const block = '<properties><property name="  key  " type="string" value="00123"/><property name="key" value="alias"/><property name="true" value="false"/><property name="__proto__" value="retained"/><property name="body" type="string">  first\nsecond  </property><property name="escaped" value=" &amp; &quot; &lt; &gt; "/><property name="numeric" type="float" value="2.5"/><property name="enabled" type="bool" value="false"/></properties>';
    const expected = { '  key  ': '00123', key: 'alias', true: 'false', ['__proto__']: 'retained', body: '  first\nsecond  ', escaped: ' & " < > ', numeric: 2.5, enabled: false };
    try {
      const target = join(root, 'properties.tmx');
      await writeFile(join(root, 'properties.tsx'), `<tileset name="Exact tile" tilewidth="1" tileheight="1" tilecount="1" columns="1"><tile id="0">${block}<objectgroup><object id="1" x="0" y="0" width="1" height="1">${block}</object></objectgroup></tile></tileset>`);
      await writeFile(target, `<map orientation="orthogonal" infinite="0" width="1" height="1" tilewidth="1" tileheight="1">${block}<tileset firstgid="1" source="properties.tsx"/><layer id="1" name="Cells" visible="0" width="1" height="1"><data encoding="csv">\n  0\n</data></layer><objectgroup id="2" name="Objects"><object id="2" x="0" y="0" width="1" height="1">${block}</object></objectgroup></map>`);
      const imported = await importDocument(target, true); const document = imported.documents[0] as PixelDocument;
      const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
      expect(observed(document)).toEqual([expected, expected, { name: '', class: '', ...expected }]);
      expect(map.infinite).toBe(false); expect(map.width).toBe(1); expect(map.layers[map.layerIds[0]].visible).toBe(false);
      expect(map.layers[map.layerIds[1]].objects?.[0].properties).toEqual({ name: '', class: '', ...expected });
      for (const properties of observed(document)) { expect(Object.hasOwn(properties, '__proto__')).toBe(true); expect(Object.getPrototypeOf(properties)).toBe(Object.prototype); }
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it.each(['tiled-json', 'tiled-xml'] as const)('replaces exact imported-looking whitespace keys without changing their aliases through native and %s storage', async (format) => {
    const f = fixture(); const original = { '  imported  ': '123', imported: 'distinct alias', newer: true, '00123': '00123', true: 'false', '': '  literal text  ', '   ': '', constructor: 'retained constructor', ['__proto__']: 'retained prototype key' };
    const properties = replaceCustomProperty(original, '  imported  ', 'true', 'string');
    expect(properties).toEqual({ ...original, '  imported  ': 'true' }); expect(original['  imported  ']).toBe('123');
    f.map.properties = properties; f.tileset.tiles[0].properties = properties; f.tileset.tiles[0].collisions[0].properties = { ...properties, name: '', class: '' };
    const expected = observed(f.document); const root = await mkdtemp(join(tmpdir(), 'aidraw-exact-property-'));
    try {
      const native = join(root, 'exact-properties.aidraw'); await writeNativeDocument(native, f.document, 'test');
      expect(observed((await readNativeDocument(native)).document as PixelDocument)).toEqual(expected);
      const artifact = await exportDocument(f.document, format); expect(artifact.report.warnings).toEqual([]);
      const target = join(root, format === 'tiled-json' ? 'exact-properties.tmj' : 'exact-properties.tmx'); await writeFile(target, artifact.data);
      for (const companion of artifact.companions ?? []) await writeFile(join(root, companion.name), companion.data);
      const imported = await importDocument(target, true); expect(imported.warnings.filter((warning) => warning !== TILED_PALETTE_CONVERSION_WARNING)).toEqual([]); expect(observed(imported.documents[0] as PixelDocument)).toEqual(expected);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it.each(['tiled-json', 'tiled-xml'] as const)('preserves authored types on maps, tiles and collisions through Undo/Redo, native save and %s round trip', async (format) => {
    const f = fixture(); const nextMap = { ...f.map, properties: f.properties }; const nextTileset = structuredClone(f.tileset);
    nextTileset.tiles[0].properties = f.properties; nextTileset.tiles[0].collisions[0].properties = f.collisionProperties;
    const expected = [f.properties, f.properties, f.collisionProperties];
    const result = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label: 'Author explicit property types', createdAt: nowIso(), expectedDocumentRevision: f.document.revision, operations: [{ kind: 'pixel.asset.replace', asset: nextMap, expectedRevision: f.map.revision }, { kind: 'pixel.asset.replace', asset: nextTileset, expectedRevision: f.tileset.revision }] });
    expect(observed(result.document as PixelDocument)).toEqual(expected);
    const undone = applyTransaction(result.document, result.inverse); expect(observed(undone.document as PixelDocument)).toEqual([{}, {}, { name: '', class: '' }]);
    const document = applyTransaction(undone.document, undone.inverse).document as PixelDocument;
    const root = await mkdtemp(join(tmpdir(), 'aidraw-explicit-property-'));
    try {
      const native = join(root, 'properties.aidraw'); await writeNativeDocument(native, document, 'test');
      expect(observed((await readNativeDocument(native)).document as PixelDocument)).toEqual(expected);
      const artifact = await exportDocument(document, format); expect(artifact.report.warnings).toEqual([]);
      if (format === 'tiled-json') {
        const data = JSON.parse(artifact.data.toString());
        expect(data.properties).toEqual(expect.arrayContaining([{ name: 'numberText', type: 'string', value: '123' }, { name: 'booleanText', type: 'string', value: 'true' }, { name: 'numeric', type: 'float', value: 2.5 }, { name: 'enabled', type: 'bool', value: false }]));
      }
      const target = join(root, format === 'tiled-json' ? 'properties.tmj' : 'properties.tmx');
      await writeFile(target, artifact.data);
      for (const companion of artifact.companions ?? []) await writeFile(join(root, companion.name), companion.data);
      const imported = await importDocument(target, true); expect(imported.warnings.filter((warning) => warning !== TILED_PALETTE_CONVERSION_WARNING)).toEqual([]);
      expect(observed(imported.documents[0] as PixelDocument)).toEqual(expected);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
