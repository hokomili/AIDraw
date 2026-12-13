import { describe, expect, it, afterEach, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { McpHost } from '@main/mcp-host';
import { starterTiles } from '@common/starter-tiles';
import type { CaptureObservation } from '@main/capture-observation';
import { createIllustrationDocument, createPixelDocument, readPixel, readTileAt } from '@aidraw/core';
import { TILED_PALETTE_CONVERSION_WARNING } from '@common/import-warnings';

let root: string;
let host: McpHost;
afterEach(async () => {
  await host?.stop();
  if (root) await rm(root, { recursive: true, force: true });
});

async function connect(surface: 'v2' | 'studio' | 'legacy' = 'v2', capture?: CaptureObservation) {
  root = await mkdtemp(join(tmpdir(), 'aidraw-studio-'));
  const docs = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test');
  host = new McpHost(docs, 'test', join(root, 'port.json'), job => {
    docs.upsertJob({ ...job, status: 'completed', result: { output: { imported: ['example'], warnings: [TILED_PALETTE_CONVERSION_WARNING, 'private'] } } });
  }, undefined, capture);
  await host.grantLaunchFolderTrust([root]);
  const { url } = await host.start('studio-test');
  const headers: Record<string,string> = { authorization: 'Bearer studio-test', 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (surface === 'studio') headers['x-aidraw-surface'] = 'studio';
  let id = 0;
  async function request(method: string, params: Record<string, unknown>) {
    const response = await fetch(surface === 'v2' ? url + '/v2' : url, { method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const body = await response.text();
    const message = JSON.parse(body.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5) ?? body);
    expect(message.error).toBeUndefined();
    if (method === 'initialize') {
      headers['mcp-session-id'] = response.headers.get('mcp-session-id')!;
      headers['mcp-protocol-version'] = message.result.protocolVersion;
    }
    return message.result;
  }
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'artist', version: '1' } });
  async function call(name: string, args: Record<string, unknown>, rejected = false) {
    const response = await request('tools/call', { name, arguments: args });
    expect(response.structuredContent).toBeUndefined();
    const text = response.content[0].text;
    expect(!!response.isError, text.slice(0, 500)).toBe(rejected);
    return { data: JSON.parse(text), image: response.content[1], images: response.content.slice(1) };
  }
  return { docs, request, call };
}

describe('Studio MCP', () => {
  it.each(['v2', 'legacy'] as const)('exposes every %s tool and schema directly to local agents', async surface => {
    const { request } = await connect(surface);
    const { tools } = await request('tools/list', {});
    const local = host.createLocalSession(surface === 'v2');
    try {
      expect(local.tools.list().map(t => t.name).sort()).toEqual(tools.map((t: { name: string }) => t.name).sort());
      const listed = await request('resources/list', {});
      const templates = await request('resources/templates/list', {});
      expect(listed.resources).toMatchObject(local.resources);
      expect(templates.resourceTemplates).toMatchObject(local.resourceTemplates);
      for (const tool of tools) {
        const schema = local.tools.schema(tool.name).inputSchema;
        expect(Object.keys(schema.properties ?? {}).sort()).toEqual(Object.keys(tool.inputSchema.properties).sort());
        expect(schema.required ?? []).toEqual(tool.inputSchema.required ?? []);
      }
    } finally { local.close(); }
  });

  it('preserves the original protocol for unversioned clients', async () => {
    const { request } = await connect('legacy');
    const { tools } = await request('tools/list', {});
    expect(tools).toHaveLength(9);
    const reply = await request('tools/call', { name: 'document_manage', arguments: { action: 'list' } });
    expect(reply.structuredContent.documents).toEqual([]);
  });

  it('keeps an attached artist on their own tab for bridge-initiated work', async () => {
    const { docs, call } = await connect('studio');
    const original = createIllustrationDocument();
    docs.addDocument(original);
    docs.setEditorAttached(true);
    const { data } = await call('document_manage', { action: 'new', kind: 'illustration', name: 'Icon', width: 48, height: 48 });
    expect(data.documentId).not.toBe(original.id);
    expect(data.artboard.width).toBe(48);
    expect(docs.getActiveDocumentId()).toBe(original.id);
    await call('sprite_create', { name: 'Dot', colors: { o: '#fc0000' }, rows: ['o'] });
    expect(docs.getActiveDocumentId()).toBe(original.id);
    expect((await call('document_manage', { action: 'list' })).data.documents).toHaveLength(3);
  });

  it('finds advanced operations on demand and keeps job disclosures owner scoped', async () => {
    const { request, call } = await connect();
    const { tools } = await request('tools/list', {});
    const bytes = Buffer.byteLength(JSON.stringify(tools));
    expect(bytes).toBeLessThan(24000);
    for (const tool of tools) expect(JSON.stringify(tool.inputSchema).length).toBeLessThan(5000);
    const matches = (await call('aidraw_help', { query: 'terrain' })).data.operationKinds;
    expect(matches).toContain('pixel.wang-terrain.stroke');
    expect((await call('aidraw_help', { query: 'sprite sheets' })).data.tools).toContain('asset_import');
    expect((await call('aidraw_help', { operation: 'pixel.wang-terrain.stroke' })).data.inputSchema.properties).toHaveProperty('points');
    const { data } = await call('asset_import', { path: join(root, 'tiles.tsj') });
    expect(data).toMatchObject({ status: 'completed', documentIds: ['example'], warnings: [TILED_PALETTE_CONVERSION_WARNING] });
    expect(JSON.stringify(data)).not.toContain('private');
  });

  it('creates tagged frames, paints, refuses stale edits, then undoes one step', async () => {
    const { docs, call } = await connect();
    const { data, image } = await call('sprite_create', { name: 'Spark', colors: { x: '#f77730' }, rows: ['.x.', 'xxx'], frames: [{ rows: ['xxx','.x.'], durationMs: 80 }], tag: 'Flash' });
    expect(image).toMatchObject({ type: 'image', mimeType: 'image/png' });
    const { documentId, revision } = data;
    expect(data.png).toMatchObject({ width: 48, height: 32, scale: 16 });
    expect(data.document.assets[0].frames[1].durationMs).toBe(80);
    expect(data.document.assets[0].tags[0].name).toBe('Flash');
    const pixel = () => {
      const doc = docs.getDocument(documentId);
      if (doc?.kind !== 'pixel') throw new Error();
      const sprite = doc.pixelAssets[doc.activeAssetId];
      if (sprite.type !== 'sprite') throw new Error();
      return readPixel(Object.values(sprite.cels)[0], 0, 0);
    };
    expect(pixel()).toBe(0);
    const edit = { documentId, revision, rows: ['a'], legend: { a: 1 } };
    await call('paint_rows', edit);
    expect(pixel()).toBe(1);
    expect((await call('paint_rows', { ...edit, rows: ['.'] }, true)).data.status).toBe('conflict');
    await call('history_manage', { documentId, action: 'undo' });
    expect(pixel()).toBe(0);
    await call('history_manage', { documentId, action: 'undo' });
    expect((await call('canvas_observe', { documentId })).data.document.assets[0].frames).toHaveLength(1);
  });

  it('compiles an editable tile atlas and map, validates symbols before creating a document', async () => {
    const { docs, call } = await connect();
    const args = { name: 'Garden', colors: { x: '#11aa22' }, tiles: { a: ['xx','x.'], b: ['..','xx'] }, rows: ['ab','.a'] };
    await call('map_create', { ...args, rows: ['z'] }, true);
    expect(docs.snapshot().documents).toHaveLength(0);
    const { data, image } = await call('map_create', args);
    expect(image.type).toBe('image');
    const { documentId, revision, gids } = data;
    await call('paint_rows', { documentId, revision, rows: ['b'], legend: gids });
    const doc = docs.getDocument(documentId);
    if (doc?.kind !== 'pixel') throw new Error();
    const map = doc.pixelAssets[doc.activeAssetId];
    if (map.type !== 'tilemap') throw new Error();
    expect(readTileAt(map.layers[map.layerIds[0]].chunks!, 0, 0)).toBe(2);
    await call('history_manage', { documentId, action: 'undo' });
    await call('history_manage', { documentId, action: 'undo' });
    expect((await call('canvas_observe', { documentId })).data.document.assets).toHaveLength(1);
  });

  it('starts a transparent icon directly from shapes and pages large operation schemas', async () => {
    const { call } = await connect();
    const { data: { documentId }, image } = await call('draw', {
      newDocument: { name: 'Coin', width: 48, height: 48 },
      shapes: [{ type: 'ellipse', x: 4, y: 4, width: 40, height: 40, fill: '#ffbf44' }],
    });
    expect(image.type).toBe('image');
    const { data } = await call('canvas_observe', { documentId, includePng: false });
    expect(data.document.artboard).toMatchObject({ width: 48, height: 48, background: null });
    const query = { operation: 'illustration.object.add' };
    let page = (await call('aidraw_help', query)).data;
    let output = '';
    while (page.nextOffset) {
      output += page.part;
      page = (await call('aidraw_help', { ...query, offset: page.nextOffset })).data;
    }
    const schema = page.part ? JSON.parse(output + page.part) : page;
    expect(schema.kind).toBe(query.operation);
    expect(schema.inputSchema.anyOf[0].properties.object).toBeTruthy();
  });

  it('draws several editable objects as one guarded transaction and returns the selected record', async () => {
    const { docs, call } = await connect();
    const doc = createIllustrationDocument();
    docs.addDocument(doc);
    const documentId = doc.id;
    const input = { documentId, revision: 0, clientOperationId: 'icon', shapes: [
      { type: 'rectangle', width: 16, height: 18, fill: '#ee8800' },
      { type: 'path', path: 'M0 0 L8 4 L0 8 Z', fill: '#ccffee' },
      { type: 'text', text: 'Gold', x: 30, fill: '#333333' },
    ] };
    const { data } = await call('draw', input);
    expect(data.document.objects).toHaveLength(3);
    expect((await call('draw', input)).data.status).toBe('duplicate');
    const entityId = data.document.objects[0].id;
    const item = await call('canvas_observe', { documentId, entityId, includePng: false });
    expect(item.data.document.width).toBe(16);
    const response = await call('canvas_apply', { documentId, operations: [{ kind: 'illustration.object.delete', objectId: entityId, expectedRevision: item.data.document.revision }] });
    expect(response.data.document.objects).toHaveLength(2);
  });
});

describe('Studio edit feedback', () => {
  it('uses the editor starter atlas, targets exact cells, and compares the same crop', async () => {
    const { request, call, docs } = await connect();
    const { tools } = await request('tools/list', {});
    expect(Buffer.byteLength(JSON.stringify(tools))).toBeLessThan(24000);
    const blank = createPixelDocument('tilemap');
    const map = blank.pixelAssets[blank.activeAssetId];
    if (map.type !== 'tilemap') throw new Error();
    const first = starterTiles(blank, map)[0];
    if (first.kind !== 'pixel.asset.add' || first.asset.type !== 'sprite') throw new Error();
    const { data, images } = await call('map_create', { name: 'Coast', rows: ['GGGGGGGG', 'GWSSRRRG', 'WWWWWWWW'], preview: 'none' });
    expect(images).toEqual([]);
    expect(data.gids).toEqual({ G: 1, W: 2, S: 3, R: 4 });
    const doc = docs.getDocument(data.documentId);
    if (doc?.kind !== 'pixel') throw new Error();
    const [sprite] = Object.values(doc.pixelAssets).filter(asset => asset.type === 'sprite');
    const atlas = Object.values(sprite.cels)[0];
    expect(atlas.chunks).toEqual(Object.values(first.asset.cels)[0].chunks);
    expect(atlas.createdBy).not.toBe(Object.values(first.asset.cels)[0].createdBy);
    const asset = doc.pixelAssets[doc.activeAssetId];
    if (asset.type !== 'tilemap') throw new Error();
    expect(readTileAt(asset.layers[asset.layerIds[0]].chunks!, 2, 1)).toBe(data.gids.S);
    expect(data.target).toEqual({ documentId: doc.id, assetId: asset.id, layerId: asset.layerIds[0], revision: 1 });
    const stroke = { ...data.target, legend: data.gids, x: 2, y: 1, rows: ['WR'], preview: 'compare', clientOperationId: 'inlet' };
    const painted = await call('paint_rows', stroke);
    expect(painted.data.affected).toEqual({ x: 2, y: 1, width: 2, height: 1, unit: 'tiles' });
    expect(painted.data.comparison).toMatchObject({ available: true, beforeRevision: 1, afterRevision: 2 });
    expect(painted.data.comparison.before.region).toEqual({ x: 16, y: 0, width: 64, height: 48 });
    expect(painted.data.comparison.before.region).toEqual(painted.data.comparison.after.region);
    expect(painted.images).toHaveLength(2);
    expect(painted.images[0].data).not.toEqual(painted.images[1].data);
    const next = painted.data.next;
    expect(next.arguments).toMatchObject({ ...data.target, revision: 2 });
    await call(next.tool, { ...next.arguments, rows: ['G'], legend: data.gids, preview: 'none' });
    const retry = await call('paint_rows', stroke);
    expect(retry.data).toMatchObject({ status: 'duplicate', revision: 2, currentRevision: 3, next: { tool: 'canvas_observe' } });
    expect(retry.images).toHaveLength(0);
    expect(retry.data.target).toBeUndefined();
  });

  it('attaches and paints a blank map in one undoable step, and rejects an invalid first stroke', async () => {
    const { call, docs } = await connect();
    const { data } = await call('document_manage', { action: 'new', kind: 'tilemap', width: 6, height: 4 });
    const { documentId, revision } = data;
    const input = { documentId, revision, legend: 'starter', x: 1, y: 1, clientOperationId: 'beach' };
    await call('paint_rows', { ...input, rows: ['X'] }, true);
    expect(docs.getDocument(documentId)?.revision).toBe(0);
    const stroke = { ...input, rows: ['GSW'] };
    const reply = await call('paint_rows', stroke);
    expect(reply.data.gids.W).toBe(2);
    expect(reply.data.target.revision).toBe(1);
    const retry = (await call('paint_rows', stroke)).data;
    expect(retry).toMatchObject({ status: 'duplicate', target: reply.data.target, gids: reply.data.gids });
    const undo = await call('history_manage', { action: 'undo', documentId, preview: 'none' });
    expect(undo.images).toHaveLength(0);
    expect(undo.data.document.assets).toHaveLength(1);
    expect(undo.data.document.assets[0].tilesetIds).toEqual([]);
  });

  it('keeps the committed revision if rendering fails and resolves a lost reply by its ID', async () => {
    const render = vi.fn(async () => { throw new Error('Image worker unavailable'); });
    const { call } = await connect('v2', render);
    const sprite = await call('sprite_create', {
      name: 'Blink', rows: ['....'], frames: [{ rows: ['....'] }], colors: { a: '#f77730' }, preview: 'none',
    });
    expect(render).not.toHaveBeenCalled();
    const frameId = sprite.data.document.assets[0].frames[1].id;
    const documentId = sprite.data.documentId;
    const clientOperationId = 'blink-second';
    const edit = await call('paint_rows', { ...sprite.data.target, frameId, x: 1, rows: ['aa'], legend: { a: 1 }, clientOperationId });
    expect(edit.data).toMatchObject({ status: 'committed', outcome: 'committed', revision: 2, target: { frameId, revision: 2 },
      affected: { x: 1, y: 0, width: 2, height: 1, unit: 'pixels' }, png: { error: 'preview_unavailable' } });
    expect(edit.data.references.celId).toBe(sprite.data.document.assets[0].cels[1].id);
    expect(render).toHaveBeenCalledOnce();
    const read = { documentId, includePng: false, clientOperationId };
    expect((await call('canvas_observe', read)).data.receipt).toEqual({
      outcome: 'committed', revision: 2, transactionId: edit.data.transactionId,
    });
    expect((await call('canvas_observe', { ...read, clientOperationId: 'absent' })).data.receipt.outcome).toBe('unknown');
    expect(render).toHaveBeenCalledOnce();
  });

  it('reports the committed prefix of interrupted playback and never recommends replaying the whole stroke', async () => {
    const { call, docs } = await connect();
    const { data } = await call('sprite_create', { name: 'Line', colors: { w: '#ffffff' }, rows: ['.'.repeat(64)], preview: 'none' });
    const { documentId, revision, references, target } = data;
    docs.on('event', event => {
      if (event.type === 'playback' && event.status === 'playing' && event.operations.length) {
        host.scheduler.cancelTransaction(event.transactionId);
      }
    });
    const input = { documentId, revision, clientOperationId: 'stripe', preview: 'none', playback: { mode: 'animated' },
      operations: [{ kind: 'pixel.cel.region', spriteId: target.assetId, celId: references.celId, expectedRevision: references.celRevision,
        runs: [{ x: 0, y: 0, length: 64, index: 1 }] }] };
    const interrupted = (await call('canvas_apply', input)).data;
    expect(interrupted).toMatchObject({ outcome: 'partial', revision: 2, next: { tool: 'canvas_observe' } });
    expect(interrupted.affected.width).toBeGreaterThan(0);
    expect(interrupted.affected.width).toBeLessThan(64);
    expect(interrupted.target).toBeUndefined();
    const read = (await call(interrupted.next.tool, interrupted.next.arguments)).data;
    expect(read.receipt.outcome).toBe('partial');
    const duplicate = (await call('canvas_apply', input)).data;
    expect(duplicate).toMatchObject({ status: 'duplicate', outcome: 'partial', affected: interrupted.affected });
  });

  it('returns entity revisions and a reusable target even when a scene is too large for its summary', async () => {
    const { call } = await connect();
    const created = await call('draw', { newDocument: { name: 'Dots', width: 64, height: 64 }, preview: 'none',
      shapes: Array.from({ length: 90 }, (_, x) => ({ type: 'ellipse', width: 1, height: 2, fill: '#ff0000', x: x % 45, y: x < 45 ? 1 : 5 })) });
    expect(created.data.document.truncated).toBe(true);
    expect(created.data.references.objects).toHaveLength(16);
    expect(created.data.references.objectCount).toBe(90);
    const added = await call('draw', { ...created.data.target, preview: 'compare',
      shapes: [{ type: 'rectangle', x: 9, y: 10, width: 15, height: 14, fill: '#ffaa44' }] });
    expect(added.images).toHaveLength(2);
    expect(added.data.affected).toMatchObject({ x: 9, y: 10, width: 15, height: 14, unit: 'pixels' });
    expect(added.data.references.objects[0].revision).toBe(0);
  });
});

it('retires the next-stroke target if another edit arrives while rendering', async () => {
  const { call } = await connect('v2', async () => {
    await advance();
    throw new Error('Render interrupted after the new edit');
  });
  const { data } = await call('sprite_create', { name: 'Shared', colors: { a: '#649af1' }, rows: ['....'], preview: 'none' });
  const advance = async () => {
    await call('paint_rows', { ...data.target, revision: 2, x: 3, rows: ['a'], legend: { a: 1 }, preview: 'none' });
  };
  const stroke = await call('paint_rows', { ...data.target, rows: ['a'], legend: { a: 1 } });
  expect(stroke.data).toMatchObject({ outcome: 'committed', revision: 2, currentRevision: 3, next: { tool: 'canvas_observe' } });
  expect(stroke.data.target).toBeUndefined();
});
