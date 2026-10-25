import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import {
  createId, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset,
  readTileAt, writePixels, writeTiles, type Actor, type PixelDocument, type PixelSprite,
} from '@aidraw/core';
import { afterEach, describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { exportDocument } from '@main/export-document';
import { importDocument } from '@main/import-document';
import { RecoveryJournal } from '@main/journal';
import { McpHost } from '@main/mcp-host';
import { readNativeDocument } from '@main/persistence';
import { TransactionTraceStore } from '@main/trace-store';

const directories: string[] = [];
const services: DocumentService[] = [];
const hosts: McpHost[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map(host => host.stop()));
  await Promise.all(services.splice(0).map(service => service.flushRecovery()));
  const admitted = process.env.AIDRAW_FS_INTEGRATION_ROOT;
  const retain = process.env.AIDRAW_RC_RETAIN_OUTPUTS === '1' && admitted;
  await Promise.all(directories.splice(0).map(directory =>
    retain && directory.startsWith(resolve(admitted ?? '') + sep) ? undefined : rm(directory, { recursive: true, force: true })));
});

interface RpcMessage { result?: Record<string, unknown>; error?: unknown }
function parseRpc(text: string): RpcMessage {
  if (text.trimStart().startsWith('{')) return JSON.parse(text) as RpcMessage;
  const messages = text.split('\n').filter(line => line.startsWith('data:'))
    .map(line => JSON.parse(line.slice(5).trim()) as RpcMessage);
  const response = messages.find(message => message.result || message.error);
  if (!response) throw new Error('Missing MCP response.');
  return response;
}
function sprite(document: PixelDocument, id: string): PixelSprite {
  const asset = document.pixelAssets[id];
  if (asset?.type !== 'sprite') throw new Error('Expected the observed sprite.');
  return asset;
}

describe('internal project agent source workflow', () => {
  it('authors animation and isometric assets, reopens the archive, and inspects real exported files', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'aidraw-internal-agent-workflow-')));
    directories.push(root);
    const traces = new TransactionTraceStore(join(root, 'traces'));
    const documents = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'internal-agent-maintainer', traces);
    services.push(documents);
    const initial = createPixelDocument('project', 'Internal agent project');
    documents.addDocument(initial);
    const host = new McpHost(documents, 'internal-agent-maintainer', join(root, 'port.json'));
    hosts.push(host);
    const token = 'isolated-source-workflow-token';
    const started = await host.start(token);
    const baseHeaders = { authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream', 'content-type': 'application/json' };
    const initialized = await fetch(started.url, {
      method: 'POST', headers: baseHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Internal source workflow', version: '1' } } }),
    });
    expect(initialized.status).toBe(200);
    expect(parseRpc(await initialized.text()).result?.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    const sessionId = initialized.headers.get('mcp-session-id');
    expect(sessionId).toBeTruthy();
    const headers = { ...baseHeaders, 'mcp-session-id': sessionId!, 'mcp-protocol-version': LATEST_PROTOCOL_VERSION };
    await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    let requestId = 2;
    const tool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const response = await fetch(started.url, { method: 'POST', headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: requestId++, method: 'tools/call', params: { name, arguments: args } }) });
      expect(response.status).toBe(200);
      const message = parseRpc(await response.text());
      expect(message.error).toBeUndefined();
      const content = message.result?.content as Array<{ text?: string }> | undefined;
      return JSON.parse(content?.[0]?.text ?? '{}') as Record<string, unknown>;
    };
    const joined = await tool('session_manage', { action: 'join', name: 'Internal RC asset author', color: '#4477cc' });
    const actor = joined.actor as Actor;
    expect(actor.kind).toBe('agent');
    const observe = async (): Promise<PixelDocument> => {
      const result = await tool('canvas_observe', { documentId: initial.id, includePng: false });
      const document = result.document as PixelDocument;
      expect(document.kind).toBe('pixel');
      expect(result.revision).toBe(document.revision);
      return document;
    };
    await observe();

    const hero = createPixelSprite('RC sprite', 2, 1);
    const firstFrame = hero.frames[hero.frameIds[0]], firstCel = Object.values(hero.cels)[0];
    hero.frames = {}; hero.cels = {}; hero.frameIds = [];
    [75, 125, 200].forEach((durationMs, index) => {
      const frameId = createId('frame'), celId = createId('cel');
      hero.frameIds.push(frameId);
      hero.frames[frameId] = { ...firstFrame, id: frameId, name: 'Pose ' + (index + 1), durationMs };
      hero.cels[celId] = { ...firstCel, id: celId, frameId, chunks: {} };
      writePixels(hero.cels[celId], [{ x: 0, y: 0, index: index + 1 }]);
    });
    hero.tags = [{ id: createId('tag'), name: 'Run', fromFrameId: hero.frameIds[0],
      toFrameId: hero.frameIds[2], direction: 'forward', color: '#4477cc' }];
    const atlas = createPixelSprite('RC tiles', 32, 16);
    writePixels(Object.values(atlas.cels)[0], [{ x: 0, y: 0, index: 1 }, { x: 16, y: 0, index: 2 }]);
    const tileset = createPixelTileset('RC terrain', atlas.id, 16, 16, 2, 1);
    const map = createPixelTilemap('RC isometric map');
    map.width = 2; map.height = 2; map.tileWidth = 16; map.tileHeight = 16;
    map.infinite = false; map.orientation = 'isometric'; map.tilesetIds = [tileset.id];
    map.properties = { purpose: 'internal-agent', count: 2 };
    const ground = map.layers[map.layerIds[0]];
    if (ground.type !== 'tile') throw new Error('Expected a tile layer.');
    writeTiles(ground.chunks!, [{ x: 0, y: 0, gid: 1 }, { x: 1, y: 0, gid: 2 },
      { x: 0, y: 1, gid: 2 }, { x: 1, y: 1, gid: 1 }]);
    const creation = { documentId: initial.id, clientOperationId: 'create-internal-asset-graph', label: 'Create internal agent assets',
      playback: { mode: 'instant', speed: 1 }, operations: [hero, atlas, tileset, map].map(asset => ({ kind: 'pixel.asset.add', asset })) };
    expect((await tool('canvas_apply', creation)).status).toBe('committed');
    const created = await observe();
    expect(created.assetIds).toEqual(expect.arrayContaining([hero.id, atlas.id, tileset.id, map.id]));
    expect(sprite(created, hero.id).createdBy).toBe(actor.id);
    expect(created.pixelAssets[map.id]).toMatchObject({ tilesetIds: [tileset.id], orientation: 'isometric' });
    expect((await tool('canvas_apply', creation)).status).toBe('duplicate');
    expect((await observe()).revision).toBe(created.revision);

    const beforeEdit = sprite(created, hero.id);
    const edit = { documentId: initial.id, clientOperationId: 'revise-internal-sprite', label: 'Revise internal sprite',
      playback: { mode: 'instant', speed: 1 },
      operations: [{ kind: 'pixel.asset.replace', asset: { ...beforeEdit, name: 'RC sprite revised' }, expectedRevision: beforeEdit.revision }] };
    expect((await tool('canvas_apply', edit)).status).toBe('committed');
    const revised = await observe();
    expect(sprite(revised, hero.id).name).toBe('RC sprite revised');
    expect((await tool('canvas_apply', { ...edit, clientOperationId: 'stale-internal-sprite-edit' })).status).toBe('conflict');
    expect((await observe()).revision).toBe(revised.revision);
    expect((await tool('history_manage', { action: 'undo', documentId: initial.id })).status).toBe('committed');
    expect(sprite(await observe(), hero.id).name).toBe('RC sprite');
    expect((await tool('history_manage', { action: 'redo', documentId: initial.id })).status).toBe('committed');
    const canonical = await observe();
    expect(sprite(canonical, hero.id).name).toBe('RC sprite revised');

    const archivePath = join(root, 'project.aidraw');
    expect(await documents.save(initial.id, archivePath)).toBe(archivePath);
    const native = await readNativeDocument(archivePath);
    expect(native.document.id).toBe(initial.id);
    if (native.document.kind !== 'pixel') throw new Error('Expected native pixel state.');
    expect(native.document.pixelAssets).toEqual(canonical.pixelAssets);
    expect(native.trace).toHaveLength(4);
    expect(native.trace.every(entry => entry.transaction.actor.id === actor.id)).toBe(true);
    const reopenedService = new DocumentService(new RecoveryJournal(join(root, 'reopened-journal')), 'internal-agent-maintainer');
    services.push(reopenedService);
    const opened = await reopenedService.open([archivePath]);
    expect(opened.warnings).toEqual([]);
    expect(opened.opened).toEqual([archivePath]);
    const reopened = reopenedService.getDocument(initial.id);
    if (reopened?.kind !== 'pixel') throw new Error('Expected reopened pixel state.');
    expect(reopened.id).toBe(initial.id);
    expect(reopened.pixelAssets).toEqual(canonical.pixelAssets);

    const imageDocument = { ...reopened, activeAssetId: hero.id };
    const png = await exportDocument(imageDocument, 'png', { scale: 1 });
    const pngPath = join(root, 'sprite-preview.png');
    await writeFile(pngPath, png.data);
    const image = await loadImage(await readFile(pngPath));
    expect([image.width, image.height]).toEqual([2, 1]);
    const inspected = createCanvas(2, 1); inspected.getContext('2d').drawImage(image, 0, 0);
    expect(inspected.getContext('2d').getImageData(0, 0, 1, 1).data[3]).toBeGreaterThan(0);

    const sheet = await exportDocument(imageDocument, 'sprite-sheet', { animationTagId: hero.tags[0].id });
    const metadata = JSON.parse(sheet.companion!.data.toString()) as {
      meta: { image: string; size: { w: number; h: number }; frameOrder: string[] };
      frames: Record<string, { duration: number; frame: { x: number; y: number; w: number; h: number } }>;
    };
    expect(basename(metadata.meta.image)).toBe(metadata.meta.image);
    const sheetPath = join(root, metadata.meta.image), metadataPath = join(root, 'sprite-sheet.json');
    await writeFile(sheetPath, sheet.data); await writeFile(metadataPath, sheet.companion!.data);
    const sheetImage = await loadImage(await readFile(sheetPath));
    expect([sheetImage.width, sheetImage.height]).toEqual([metadata.meta.size.w, metadata.meta.size.h]);
    expect(metadata.meta.frameOrder).toEqual(hero.frameIds);
    const entries = Object.values(metadata.frames);
    expect(entries.map(entry => entry.duration)).toEqual([75, 125, 200]);
    const sheetCanvas = createCanvas(sheetImage.width, sheetImage.height);
    const sheetContext = sheetCanvas.getContext('2d'); sheetContext.drawImage(sheetImage, 0, 0);
    const colors = entries.map(entry => Array.from(sheetContext.getImageData(entry.frame.x, entry.frame.y, 1, 1).data).join(','));
    expect(new Set(colors).size).toBe(3);
    for (const entry of entries) {
      expect(entry.frame.w).toBe(2); expect(entry.frame.h).toBe(1);
      expect(entry.frame.x + entry.frame.w).toBeLessThanOrEqual(sheetImage.width);
      expect(entry.frame.y + entry.frame.h).toBeLessThanOrEqual(sheetImage.height);
    }
    const importedSheet = (await importDocument(metadataPath, true)).documents[0];
    if (importedSheet.kind !== 'pixel') throw new Error('Expected reimported sprite sheet.');
    const importedSprite = sprite(importedSheet, importedSheet.activeAssetId);
    expect(importedSprite.frameIds).toHaveLength(3);
    expect(importedSprite.frameIds.map(id => importedSprite.frames[id].durationMs)).toEqual([75, 125, 200]);

    const tiled = await exportDocument({ ...reopened, activeAssetId: map.id }, 'tiled-json');
    const mapPath = join(root, 'isometric-map.tmj');
    await writeFile(mapPath, tiled.data);
    for (const companion of tiled.companions ?? []) {
      expect(basename(companion.name)).toBe(companion.name);
      await writeFile(join(root, companion.name), companion.data);
    }
    const mapJson = JSON.parse((await readFile(mapPath)).toString()) as { orientation: string; tilesets: Array<{ image?: string }> };
    expect(mapJson.orientation).toBe('isometric');
    for (const entry of mapJson.tilesets) if (entry.image) expect((await readFile(join(root, entry.image))).length).toBeGreaterThan(0);
    const importedMap = (await importDocument(mapPath, true)).documents[0];
    if (importedMap.kind !== 'pixel') throw new Error('Expected reimported map.');
    const restoredMap = importedMap.pixelAssets[importedMap.activeAssetId];
    if (restoredMap.type !== 'tilemap') throw new Error('Expected restored tilemap.');
    expect(restoredMap).toMatchObject({ width: 2, height: 2, orientation: 'isometric', properties: map.properties });
    const restoredGround = restoredMap.layers[restoredMap.layerIds[0]];
    expect([readTileAt(restoredGround.chunks!, 0, 0), readTileAt(restoredGround.chunks!, 1, 0),
      readTileAt(restoredGround.chunks!, 0, 1), readTileAt(restoredGround.chunks!, 1, 1)]).toEqual([1, 2, 2, 1]);

    const outputs = [archivePath, pngPath, sheetPath, metadataPath, mapPath, ...(tiled.companions ?? []).map(entry => join(root, entry.name))];
    const evidence = await Promise.all(outputs.map(async path => {
      const bytes = await readFile(path);
      return { name: basename(path), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    }));
    await writeFile(join(root, 'export-evidence.json'), JSON.stringify({ kind: 'source-maintainer-output-inspection',
      documentId: initial.id, sourceFrameIds: hero.frameIds, durationsMs: [75, 125, 200], files: evidence }, null, 2));
  });
});
