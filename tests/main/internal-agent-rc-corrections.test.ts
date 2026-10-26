import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { unzipSync } from 'fflate';
import UPNG from 'upng-js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CanvasTransactionSchema, HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite,
  createPixelTilemap, encodeTiledGid, nowIso, writePixels, writeTiles,
  type CanvasTransaction, type PixelDocument,
} from '@aidraw/core';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { TransactionTraceStore } from '@main/trace-store';
import { readNativeDocument } from '@main/persistence';
import { importDocument } from '@main/import-document';
import { exportDocument } from '@main/export-document';
import { renderSprite } from '@main/render-document';
import { runImportUtilityRequest } from '@main/utility-import';

const warning = 'Tiled tileset artwork was mapped to the imported indexed palette; colors may change. Original source images remain embedded for reproducibility.';
const directories: string[] = [];
const services: DocumentService[] = [];
afterEach(async () => {
  await Promise.all(services.splice(0).map(service => service.flushRecovery()));
  const admitted = process.env.AIDRAW_FS_INTEGRATION_ROOT;
  const retain = process.env.AIDRAW_RC_RETAIN_OUTPUTS === '1' && admitted;
  await Promise.all(directories.splice(0).map(directory =>
    retain && directory.startsWith(resolve(admitted ?? '') + sep) ? undefined : rm(directory, { recursive: true, force: true })));
});
async function root(label: string): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), label)));
  directories.push(directory);
  return directory;
}
function atlasPayload(spriteId: string): Record<string, unknown> {
  const timestamp = nowIso();
  return {
    id: createId('tileset'), revision: 0, name: 'Sparse atlas', createdAt: timestamp,
    updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, type: 'tileset',
    firstGid: 1, tileWidth: 2, tileHeight: 2, margin: 0, spacing: 0, columns: 1, rows: 1,
    spriteAssetId: spriteId,
    tiles: { '0': { id: 0, sourceX: 0, sourceY: 0, probability: 1, animation: [], collisions: [], properties: {} } },
    wangSets: [], transformations: { hFlip: true, vFlip: true, rotate: true },
  };
}
function transaction(documentId: string, operations: unknown[]) {
  return {
    id: createId('tx'), clientOperationId: createId('operation'), documentId,
    actor: HUMAN_ACTOR, label: 'RC3 sparse asset regression', createdAt: nowIso(),
    operations, playback: { mode: 'instant', speed: 1 },
  };
}
function pixelDocument(service: DocumentService, id: string): PixelDocument {
  const document = service.getDocument(id);
  if (document?.kind !== 'pixel') throw new Error('Expected canonical pixel document.');
  return document;
}
function tileset(document: PixelDocument, id: string) {
  const asset = document.pixelAssets[id];
  if (asset?.type !== 'tileset') throw new Error('Expected canonical tileset.');
  return asset;
}
async function rgba(bytes: Buffer) {
  const image = await loadImage(bytes);
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return { width: image.width, height: image.height,
    pixels: Array.from(canvas.getContext('2d').getImageData(0, 0, image.width, image.height).data) };
}
function png(width: number, height: number, pixels: number[]): Buffer {
  const bytes = Uint8Array.from(pixels);
  return Buffer.from(UPNG.encode([bytes.buffer as ArrayBuffer], width, height, 0));
}

describe('internal-agent RC3 corrections', () => {
  it('materializes sparse atlas defaults through outer add and replace transaction schemas without mutating input', () => {
    for (const kind of ['pixel.asset.add', 'pixel.asset.replace'] as const) {
      const asset = atlasPayload('schema-source');
      expect(asset).not.toHaveProperty('tileOffset');
      expect(asset).not.toHaveProperty('objectAlignment');
      const operation = kind === 'pixel.asset.add' ? { kind, asset } : { kind, asset, expectedRevision: 0 };
      const input = transaction('schema-document', [operation]);
      const before = structuredClone(input);
      const parsed = CanvasTransactionSchema.parse(input).operations[0];
      if (parsed.kind !== 'pixel.asset.add' && parsed.kind !== 'pixel.asset.replace') throw new Error('Expected asset operation.');
      expect(parsed.asset).toMatchObject({ type: 'tileset', tileOffset: { x: 0, y: 0 }, objectAlignment: 'unspecified' });
      expect(input).toEqual(before);
    }
  });

  it('preserves explicit atlas fields and still refuses malformed sparse-asset overrides at outer admission', () => {
    for (const kind of ['pixel.asset.add', 'pixel.asset.replace'] as const) {
      const asset = { ...atlasPayload('schema-source'), tileOffset: { x: -3, y: 7 }, objectAlignment: 'bottomright' };
      const operation = { kind, asset, ...(kind === 'pixel.asset.replace' ? { expectedRevision: 0 } : {}) };
      const parsed = CanvasTransactionSchema.parse(transaction('schema-document', [operation])).operations[0];
      if (parsed.kind !== 'pixel.asset.add' && parsed.kind !== 'pixel.asset.replace') throw new Error('Expected asset operation.');
      expect(parsed.asset).toMatchObject({ tileOffset: { x: -3, y: 7 }, objectAlignment: 'bottomright' });
      for (const invalid of [
        { tileOffset: null }, { tileOffset: { x: 0 } },
        { objectAlignment: 'baseline' }, { unexpectedAssetField: true },
      ]) {
        expect(CanvasTransactionSchema.safeParse(transaction('schema-document', [{ ...operation, asset: { ...asset, ...invalid } }])).success).toBe(false);
      }
    }
  });

  it('renders and saves sparse atlas tile objects through real service add replace undo and native reopen', async () => {
    const directory = await root('aidraw-rc3-sparse-save-');
    const traces = new TransactionTraceStore(join(directory, 'traces'));
    const service = new DocumentService(new RecoveryJournal(join(directory, 'journal')), 'rc3-maintainer', traces);
    services.push(service);
    const initial = createPixelDocument('project', 'Sparse atlas native save');
    initial.palette[1] = { ...initial.palette[1], color: '#ee1133' };
    service.addDocument(initial);
    const sprite = createPixelSprite('Pink atlas source', 2, 2);
    writePixels(Object.values(sprite.cels)[0], [
      { x: 0, y: 0, index: 1 }, { x: 1, y: 0, index: 1 },
      { x: 0, y: 1, index: 1 }, { x: 1, y: 1, index: 1 },
    ]);
    const sparse = atlasPayload(sprite.id);
    const atlasId = sparse.id as string;
    const map = createPixelTilemap('Sparse isometric map');
    map.orientation = 'isometric'; map.width = 2; map.height = 1; map.tileWidth = 2; map.tileHeight = 2;
    map.tilesetIds = [atlasId];
    writeTiles(map.layers[map.layerIds[0]].chunks!, [{ x: 0, y: 0, gid: 1 }, { x: 1, y: 0, gid: 1 }]);
    const objectLayerId = createId('object-layer'), timestamp = nowIso();
    map.layerIds.push(objectLayerId);
    map.layers[objectLayerId] = {
      id: objectLayerId, revision: 0, name: 'Atlas object', createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id,
      type: 'object', visible: true, locked: false, opacity: 1, offsetX: 0, offsetY: 0, parallaxX: 1, parallaxY: 1,
      objects: [{ id: createId('tile-object'), type: 'tile', name: 'Atlas marker', className: '', gid: 1, x: 1, y: 1, width: 2, height: 2, rotation: 0, properties: {} }],
    };
    const creation = transaction(initial.id, [
      { kind: 'pixel.asset.add', asset: sprite }, { kind: 'pixel.asset.add', asset: sparse },
      { kind: 'pixel.asset.add', asset: map }, { kind: 'pixel.active-asset.set', assetId: map.id },
    ]);
    const originalCreation = structuredClone(creation);
    expect((await service.apply(creation as CanvasTransaction)).status).toBe('committed');
    expect(creation).toEqual(originalCreation);
    const added = pixelDocument(service, initial.id);
    expect(tileset(added, atlasId)).toMatchObject({ tileOffset: { x: 0, y: 0 }, objectAlignment: 'unspecified' });
    expect((await service.apply(creation as CanvasTransaction)).status).toBe('duplicate');
    expect(pixelDocument(service, initial.id).revision).toBe(added.revision);
    const firstPath = join(directory, 'sparse-v1.aidraw');
    expect(await service.save(initial.id, firstPath)).toBe(firstPath);
    const first = await readNativeDocument(firstPath);
    expect(first.document.kind).toBe('pixel');
    if (first.document.kind !== 'pixel') throw new Error('Expected native pixels.');
    expect(first.document.pixelAssets).toEqual(added.pixelAssets);
    const preview = await rgba(Buffer.from(unzipSync(await readFile(firstPath))['preview.png']));
    expect([preview.width, preview.height]).toEqual([3, 3]);
    expect(preview.pixels.some((value, index) => index % 4 === 0 && value === 238 && preview.pixels[index + 1] === 17 && preview.pixels[index + 2] === 51 && preview.pixels[index + 3] > 0)).toBe(true);
    const reopened = new DocumentService(new RecoveryJournal(join(directory, 'v1-reopened')), 'rc3-maintainer');
    services.push(reopened);
    expect((await reopened.open([firstPath])).warnings).toEqual([]);
    expect(pixelDocument(reopened, initial.id).pixelAssets).toEqual(added.pixelAssets);

    const explicit = transaction(initial.id, [{ kind: 'pixel.asset.replace',
      asset: { ...tileset(pixelDocument(service, initial.id), atlasId), tileOffset: { x: 1, y: -1 }, objectAlignment: 'center' }, expectedRevision: 0 }]);
    expect((await service.apply(explicit as CanvasTransaction)).status).toBe('committed');
    const current = tileset(pixelDocument(service, initial.id), atlasId);
    expect(current).toMatchObject({ tileOffset: { x: 1, y: -1 }, objectAlignment: 'center' });
    const sparseReplacement = JSON.parse(JSON.stringify(current)) as Record<string, unknown>;
    delete sparseReplacement.tileOffset; delete sparseReplacement.objectAlignment;
    sparseReplacement.name = 'Replaced sparse atlas';
    const replacement = transaction(initial.id, [{ kind: 'pixel.asset.replace', asset: sparseReplacement, expectedRevision: current.revision }]);
    const originalReplacement = structuredClone(replacement);
    expect((await service.apply(replacement as CanvasTransaction)).status).toBe('committed');
    expect(replacement).toEqual(originalReplacement);
    const replaced = pixelDocument(service, initial.id);
    expect(tileset(replaced, atlasId)).toMatchObject({ tileOffset: { x: 0, y: 0 }, objectAlignment: 'unspecified' });
    const stale = transaction(initial.id, [{ kind: 'pixel.asset.replace', asset: { ...sparseReplacement, name: 'Must not apply' }, expectedRevision: current.revision }]);
    expect((await service.apply(stale as CanvasTransaction)).status).toBe('conflict');
    expect(pixelDocument(service, initial.id)).toEqual(replaced);
    expect((await service.undo(initial.id, HUMAN_ACTOR)).status).toBe('committed');
    expect(tileset(pixelDocument(service, initial.id), atlasId)).toMatchObject({ tileOffset: { x: 1, y: -1 }, objectAlignment: 'center' });
    expect((await service.redo(initial.id, HUMAN_ACTOR)).status).toBe('committed');
    const final = pixelDocument(service, initial.id);
    expect(tileset(final, atlasId)).toMatchObject({ tileOffset: { x: 0, y: 0 }, objectAlignment: 'unspecified' });
    const secondPath = join(directory, 'sparse-v2.aidraw');
    expect(await service.save(initial.id, secondPath)).toBe(secondPath);
    const second = await readNativeDocument(secondPath);
    if (second.document.kind !== 'pixel') throw new Error('Expected native pixels.');
    expect(second.document.pixelAssets).toEqual(final.pixelAssets);
    const recorded = second.trace.flatMap(entry => entry.transaction.operations).find(operation => operation.kind === 'pixel.asset.add' && operation.asset.id === atlasId);
    expect(recorded).toMatchObject({ asset: { tileOffset: { x: 0, y: 0 }, objectAlignment: 'unspecified' } });
    const finalReopen = new DocumentService(new RecoveryJournal(join(directory, 'v2-reopened')), 'rc3-maintainer');
    services.push(finalReopen);
    expect((await finalReopen.open([secondPath])).warnings).toEqual([]);
    expect(pixelDocument(finalReopen, initial.id).pixelAssets).toEqual(final.pixelAssets);
    expect((await rgba(Buffer.from(unzipSync(await readFile(secondPath))['preview.png']))).pixels).toEqual(preview.pixels);
  });

  it('reports atlas palette mapping through import and utility results while retaining source bytes and map semantics', async () => {
    const directory = await root('aidraw-rc3-atlas-warning-');
    const pixels = [18, 52, 86, 255, 101, 67, 33, 255], image = png(2, 1, pixels);
    const imagePath = join(directory, 'custom-atlas.png'), mapPath = join(directory, 'custom-map.tmj');
    const gid = encodeTiledGid(6, { hFlip: true });
    await writeFile(imagePath, image, { flag: 'wx' });
    await writeFile(mapPath, JSON.stringify({
      type: 'map', orientation: 'isometric', renderorder: 'right-down', infinite: false, width: 2, height: 1, tilewidth: 2, tileheight: 1,
      properties: [{ name: 'chapter', type: 'int', value: 3 }],
      tilesets: [{ firstgid: 5, name: 'Custom atlas', type: 'tileset', tilewidth: 1, tileheight: 1, columns: 2, tilecount: 2,
        image: 'custom-atlas.png', imagewidth: 2, imageheight: 1, tiles: [{ id: 0, properties: [{ name: 'role', type: 'string', value: 'path' }] }] }],
      layers: [
        { id: 1, name: 'Ground', type: 'tilelayer', width: 2, height: 1, data: [5, gid] },
        { id: 2, name: 'Objects', type: 'objectgroup', objects: [{ id: 1, name: 'Marker', gid: 6, x: 1, y: 1, width: 1, height: 1, rotation: 0 }] },
      ],
    }), { flag: 'wx' });
    const imported = await importDocument(mapPath, true);
    expect(imported.warnings).toEqual([warning]);
    const document = imported.documents[0];
    if (document.kind !== 'pixel') throw new Error('Expected imported pixel map.');
    const map = document.pixelAssets[document.activeAssetId];
    if (map.type !== 'tilemap') throw new Error('Expected imported map.');
    const atlas = tileset(document, map.tilesetIds[0]), source = document.pixelAssets[atlas.spriteAssetId!];
    if (source.type !== 'sprite') throw new Error('Expected imported sprite.');
    const mapped = await rgba((await renderSprite(document, source)).toBuffer('image/png'));
    expect([mapped.width, mapped.height]).toEqual([2, 1]);
    expect(mapped.pixels).not.toEqual(pixels);
    const originalSha = createHash('sha256').update(image).digest('hex');
    expect(Object.values(document.assets).some(asset => asset.sha256 === originalSha && asset.data === image.toString('base64'))).toBe(true);
    const exported = await exportDocument(document, 'tiled-json');
    const metadata = JSON.parse(exported.data.toString());
    expect(metadata).toMatchObject({ orientation: 'isometric', width: 2, height: 1, tilewidth: 2, tileheight: 1 });
    expect(metadata.layers.find((layer: { type: string }) => layer.type === 'tilelayer').data).toEqual([5, gid]);
    expect(metadata.layers.find((layer: { type: string }) => layer.type === 'objectgroup').objects[0]).toMatchObject({ gid: 6, x: 1, y: 1 });
    expect(metadata.properties).toContainEqual({ name: 'chapter', type: 'int', value: 3 });
    expect(metadata.tilesets[0].tiles[0].properties).toContainEqual({ name: 'role', type: 'string', value: 'path' });

    const service = new DocumentService(new RecoveryJournal(join(directory, 'journal')), 'rc3-maintainer');
    services.push(service);
    const utilityResult = await runImportUtilityRequest({ id: 'rc3-tiled-import', kind: 'import-document', filePath: mapPath, pixelMode: true });
    expect(utilityResult.warnings).toEqual([warning]);
    const loaded = utilityResult.documents[0];
    if (loaded.kind !== 'pixel') throw new Error('Expected utility-imported map.');
    service.addDocument(loaded);
    const nativePath = join(directory, 'imported.aidraw');
    await service.save(loaded.id, nativePath);
    const native = await readNativeDocument(nativePath);
    expect(Object.values(native.document.assets).some(asset => asset.sha256 === originalSha && asset.data === image.toString('base64'))).toBe(true);
  });

  it('aggregates image-collection palette warnings and stays silent when no artwork is converted', async () => {
    const directory = await root('aidraw-rc3-collection-warning-');
    const images = [png(1, 1, [18, 52, 86, 255]), png(1, 1, [101, 67, 33, 255])];
    await writeFile(join(directory, 'one.png'), images[0], { flag: 'wx' });
    await writeFile(join(directory, 'two.png'), images[1], { flag: 'wx' });
    const collectionPath = join(directory, 'collection.tsj');
    await writeFile(collectionPath, JSON.stringify({ type: 'tileset', name: 'Sparse collection', tilewidth: 1, tileheight: 1, columns: 2, tilecount: 2,
      tiles: [{ id: 0, image: 'one.png', imagewidth: 1, imageheight: 1 }, { id: 3, image: 'two.png', imagewidth: 1, imageheight: 1 }] }), { flag: 'wx' });
    const imported = await importDocument(collectionPath, true);
    expect(imported.warnings).toEqual([warning]);
    const document = imported.documents[0];
    if (document.kind !== 'pixel') throw new Error('Expected collection pixels.');
    const collection = tileset(document, document.activeAssetId);
    expect(Object.keys(collection.tiles)).toEqual(['0', '3']);
    for (const image of images) {
      const sha = createHash('sha256').update(image).digest('hex');
      expect(Object.values(document.assets).some(asset => asset.sha256 === sha && asset.data === image.toString('base64'))).toBe(true);
    }
    for (const tile of Object.values(collection.tiles)) {
      const source = document.pixelAssets[tile.imageAssetId!];
      if (source.type !== 'sprite') throw new Error('Expected collection source.');
      const decoded = await rgba((await renderSprite(document, source)).toBuffer('image/png'));
      expect(decoded.pixels).not.toEqual(tile.id === 0 ? [18, 52, 86, 255] : [101, 67, 33, 255]);
    }
    const metadataPath = join(directory, 'metadata-only.tsj');
    await writeFile(metadataPath, JSON.stringify({ type: 'tileset', name: 'Metadata only', tilewidth: 1, tileheight: 1, columns: 1, tilecount: 1 }), { flag: 'wx' });
    expect((await importDocument(metadataPath, true)).warnings).toEqual([]);
  });
});
