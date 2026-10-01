import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import { HUMAN_ACTOR, createId, createPixelTilemap, nowIso, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { McpHost } from '@main/mcp-host';
import { TransactionTraceStore } from '@main/trace-store';
import { estimatePublicMutationSamples } from '@main/playback-scheduler';
import { atlasOf } from '../support/atlas-animation-fixture';
import { atlasWangFixture } from '../support/atlas-wang-fixture';

function fixture(large = false) { const f = atlasWangFixture(large); f.tileset.tiles[0].collisions = [{ id: 'path', type: 'polyline', x: -1.25, y: 2, points: [{ x: 0, y: 0 }, { x: 4, y: -2 }], properties: JSON.parse('{"enabled":false,"numericText":"00123","__proto__":"own"}') }, { id: 'box', type: 'rectangle', x: 1, y: 2, width: 4, height: 5, properties: { retained: true } }]; return f; }
function parse(text: string): { result?: Record<string, unknown>; error?: unknown } { return JSON.parse(text.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5).trim() ?? text); }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-collision-semantic-http-')); const traces = new TransactionTraceStore(join(root, 'traces')); const documents = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); documents.addDocument(document); const host = new McpHost(documents, 'test', join(root, 'port.json')); let sequence = 2;
  try {
    const started = await host.start('atlas-collision-semantic-test-token'); const initialHeaders = { authorization: 'Bearer atlas-collision-semantic-test-token', accept: 'application/json, text/event-stream', 'content-type': 'application/json' }; const initialized = await fetch(started.url, { method: 'POST', headers: initialHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Atlas collision source test', version: '1' } } }) }); expect(initialized.status).toBe(200); expect(parse(await initialized.text()).result?.protocolVersion).toBe(LATEST_PROTOCOL_VERSION); const sessionId = initialized.headers.get('mcp-session-id'); if (!sessionId) throw new Error('Missing MCP session'); const headers = { ...initialHeaders, 'mcp-session-id': sessionId, 'mcp-protocol-version': LATEST_PROTOCOL_VERSION }; await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    const call = async (name: string, args: Record<string, unknown>) => { const response = await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: sequence++, method: 'tools/call', params: { name, arguments: args } }) }); const reply = parse(await response.text()); if (reply.error) throw new Error(JSON.stringify(reply.error)); const content = reply.result?.content as Array<{ text?: string }>; if (reply.result?.isError) return { isError: true, message: content[0]?.text }; return JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>; };
    return { documents, traces, call, close: async () => { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
  } catch (error) { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); throw error; }
}
function request(document: PixelDocument, operations: unknown[], key = createId('op')) { return { documentId: document.id, clientOperationId: key, label: 'Atlas collision metadata', operations, playback: { mode: 'instant' } }; }
function human(document: PixelDocument, operations: CanvasTransaction['operations']): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Later human edit', createdAt: nowIso(), operations }; }

const actions = ['replace', 'append', 'delete'] as const;
function edit(f: ReturnType<typeof fixture>, action: typeof actions[number]) {
  const collisions = structuredClone(f.tileset.tiles[0].collisions); const common = { tilesetId: f.tileset.id, tileId: 0, expectedRevision: f.tileset.revision };
  let operation: Record<string, unknown>;
  if (action === 'delete') { collisions.shift(); operation = { kind: 'pixel.tileset-collision.delete', ...common, shapeId: 'path' }; }
  else { const shape = { id: action === 'replace' ? 'path' : 'new-shape', type: 'polygon' as const, x: 1.25, y: -2, points: [{ x: 0, y: 0 }, { x: 6, y: 1 }, { x: 2, y: 4 }], properties: JSON.parse('{"solid":true,"numericText":"0008","__proto__":"changed","  spaced  ":2.5,"":"empty"}') }; if (action === 'replace') collisions[0] = shape; else collisions.push(shape); operation = { kind: 'pixel.tileset-collision.upsert', ...common, shape }; }
  return { operation, collisions };
}

describe('authenticated semantic atlas collision edits avoid unrelated metadata', () => {
  it.each(actions)('retains ordinary scalar controls for %s', async action => {
    const f = fixture(); delete f.tileset.tiles[0].collisions[0].properties.__proto__; const next = edit(f, action); if ('shape' in next.operation) delete (next.operation.shape as { properties: Record<string, unknown> }).properties.__proto__; const c = await context(f.document);
    try { expect((await c.call('canvas_apply', request(f.document, [next.operation]))).status).toBe('committed'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.tileset, tiles: { ...f.tileset.tiles, 0: { ...f.tileset.tiles[0], collisions: next.collisions } }, revision: changed.revision, updatedAt: changed.updatedAt }); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = atlasOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: undone.revision, updatedAt: undone.updatedAt }); }
    finally { await c.close(); }
  });

  it('retains exact scalar own keys through the shared semantic map-shape parser', async () => {
    const f = fixture(); const map = createPixelTilemap('Semantic shapes'); const layer = map.layers[map.layerIds[0]]; layer.type = 'object'; layer.objects = []; delete layer.chunks; map.tilesetIds = [f.tileset.id]; f.document.pixelAssets[map.id] = map; f.document.assetIds.push(map.id); const shape = edit(f, 'append').operation.shape; const c = await context(f.document);
    try { expect((await c.call('canvas_apply', request(f.document, [{ kind: 'pixel.map-object.upsert', mapId: map.id, layerId: layer.id, object: shape, expectedRevision: map.revision }]))).status).toBe('committed'); const document = c.documents.getDocument(f.document.id)! as PixelDocument; const changed = document.pixelAssets[map.id]; if (changed.type !== 'tilemap') throw new Error('Missing map'); expect(changed.layers[layer.id].objects).toEqual([shape]); expect(document.pixelAssets[f.tileset.id]).toEqual(f.tileset); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = (c.documents.getDocument(f.document.id)! as PixelDocument).pixelAssets[map.id]; if (undone.type !== 'tilemap') throw new Error('Missing restored map'); expect(undone.layers[layer.id].objects).toEqual([]); }
    finally { await c.close(); }
  });

  for (const action of actions) it.each([false, true])(`${action} large=%s retains exact shape order/keys and artwork through Undo/Redo`, async large => {
    const f = fixture(large); const next = edit(f, action); const c = await context(f.document);
    try {
      const input = request(f.document, [next.operation]); const reply = await c.call('canvas_apply', input); expect(reply.status, JSON.stringify(reply)).toBe('committed'); expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.tileset, tiles: { ...f.tileset.tiles, 0: { ...f.tileset.tiles[0], collisions: next.collisions } }, revision: 1, updatedAt: changed.updatedAt }); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = atlasOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: undone.revision, updatedAt: undone.updatedAt }); expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const redone = atlasOf(c.documents.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: redone.revision, updatedAt: redone.updatedAt }); const document = c.documents.getDocument(f.document.id)! as PixelDocument; for (const asset of [f.source, f.unrelated]) expect(document.pixelAssets[asset.id]).toEqual(asset);
      const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); if (large) { expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.tileset.tile.metadata.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true); }
    } finally { await c.close(); }
  });
});

describe('semantic collision admission and ownership', () => {
  it('retains exact implicit-tile creation and full-asset fallback restoration', async () => {
    const f = fixture(); delete f.tileset.tiles[0]; const shape = edit(fixture(), 'append').operation.shape; const c = await context(f.document);
    try { expect((await c.call('canvas_apply', request(f.document, [{ kind: 'pixel.tileset-collision.upsert', tilesetId: f.tileset.id, tileId: 0, shape, expectedRevision: 0 }]))).status).toBe('committed'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed.tiles[0]).toEqual({ id: 0, sourceX: 0, sourceY: 0, probability: 1, animation: [], collisions: [shape], properties: {} }); expect((await c.traces.list(f.document.id))[0].transaction.operations[0].kind).toBe('pixel.asset.replace'); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const restored = atlasOf(c.documents.getDocument(f.document.id)); expect(restored).toEqual({ ...f.tileset, revision: restored.revision, updatedAt: restored.updatedAt }); expect(Object.hasOwn(restored.tiles, '0')).toBe(false); }
    finally { await c.close(); }
  });

  it.each(['atlas', 'atlas-region', 'source-sprite', 'unrelated-region'] as const)('retains human %s locks and retry without failed dedupe/history', async scope => {
    const f = fixture(); const c = await context(f.document);
    try { const blocked = scope.startsWith('atlas'); const id = blocked ? f.tileset.id : scope === 'source-sprite' ? f.source.id : f.unrelated.id; const lock = c.documents.acquireLock(scope.endsWith('region') ? { documentId: f.document.id, region: { kind: 'pixel', assetId: id, x: 500, y: 500, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [id] }); expect(lock.acquired).toBe(true); const input = request(f.document, [edit(f, 'append').operation]); if (blocked) { expect((await c.call('canvas_apply', input)).status).toBe('locked'); expect(c.documents.getDocument(f.document.id)).toEqual(f.document); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('conflict'); c.documents.releaseLock(lock.lockId!); } expect((await c.call('canvas_apply', input)).status).toBe('committed'); expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); }
    finally { await c.close(); }
  });

  it.each(['missing-revision', 'outside-tile', 'unknown-shape-field', 'nested-properties', 'missing-shape', 'sprite-target', 'collection-target'] as const)('refuses semantic %s without mutating the document', async condition => {
    const f = fixture(); const operation = edit(f, 'append').operation;
    if (condition === 'missing-revision') delete operation.expectedRevision;
    if (condition === 'outside-tile') operation.tileId = 16;
    if (condition === 'unknown-shape-field') (operation.shape as Record<string, unknown>).rotation = 90;
    if (condition === 'nested-properties') (operation.shape as Record<string, unknown>).properties = { invalid: {} };
    if (condition === 'missing-shape') { operation.kind = 'pixel.tileset-collision.delete'; delete operation.shape; operation.shapeId = 'missing'; }
    if (condition === 'sprite-target') operation.tilesetId = f.source.id;
    if (condition === 'collection-target') { delete f.tileset.spriteAssetId; f.tileset.columns = 0; f.tileset.rows = 0; for (const tile of Object.values(f.tileset.tiles)) tile.imageAssetId = f.source.id; }
    const c = await context(f.document);
    try { const input = request(f.document, [operation]); expect((await c.call('canvas_apply', input)).isError).toBe(true); expect(c.documents.getDocument(f.document.id)).toEqual(f.document); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });

  it.each(['same-atlas-wang', 'source-sprite'] as const)('retains actor history after later %s', async target => {
    const f = fixture(); const c = await context(f.document);
    try { expect((await c.call('canvas_apply', request(f.document, [edit(f, 'append').operation]))).status).toBe('committed'); const operation: CanvasTransaction['operations'][number] = target === 'same-atlas-wang' ? { kind: 'pixel.tileset.wang.replace', tilesetId: f.tileset.id, wangSets: [], expectedRevision: 1 } : { kind: 'pixel.layer.metadata.replace', assetId: f.source.id, layerId: f.source.layerIds[0], changes: { name: 'Later source layer' }, expectedRevision: 0 }; expect((await c.documents.apply(human(f.document, [operation]))).status).toBe('committed'); const before = c.documents.getDocument(f.document.id); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe(target === 'same-atlas-wang' ? 'conflict' : 'committed'); if (target === 'same-atlas-wang') expect(c.documents.getDocument(f.document.id)).toEqual(before); else { const current = c.documents.getDocument(f.document.id)! as PixelDocument; expect(current.pixelAssets[f.source.id]).toEqual((before as PixelDocument).pixelAssets[f.source.id]); expect(atlasOf(current).tiles[0].collisions).toEqual(f.tileset.tiles[0].collisions); } }
    finally { await c.close(); }
  });

  it('retains the existing semantic collision mixture preparation budget', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const input = request(f.document, [edit(f, 'append').operation, edit(f, 'delete').operation, { kind: 'document.rename', name: 'Must remain unchanged' }]); expect(estimatePublicMutationSamples(input.operations)).toBe(1_000_001); const reply = await c.call('canvas_apply', input); expect(reply.status, JSON.stringify(reply)).toBe('conflict'); expect(reply.message).toMatch(/one-million-sample preparation limit/); expect(c.documents.getDocument(f.document.id)).toEqual(f.document); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });

  it('orders canonical collision guards, rolls back stale mixtures and restores exact arrays', async () => {
    const f = fixture(); const c = await context(f.document); const next = edit(f, 'append'); const collisions = [...f.tileset.tiles[0].collisions.slice(1), next.operation.shape];
    try { const add = { kind: 'pixel.tileset.tile.metadata.replace', tilesetId: f.tileset.id, tileId: 0, changes: { collisions: next.collisions }, expectedRevision: 0 }; const remove = { ...add, changes: { collisions } }; const input = request(f.document, [add, remove, { kind: 'document.rename', name: 'Mixed collisions' }]); expect(estimatePublicMutationSamples(input.operations)).toBe(768); expect((await c.call('canvas_apply', input)).status).toBe('conflict'); expect(c.documents.getDocument(f.document.id)).toEqual(f.document); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); expect((await c.call('canvas_apply', { ...input, operations: [add, { ...remove, expectedRevision: 1 }, { kind: 'document.rename', name: 'Mixed collisions' }] })).status).toBe('committed'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed.tiles[0].collisions).toEqual(collisions); expect(changed.revision).toBe(2); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = atlasOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: 4, updatedAt: undone.updatedAt }); expect(c.documents.getDocument(f.document.id)?.name).toBe(f.document.name); expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const redone = atlasOf(c.documents.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: 6, updatedAt: redone.updatedAt }); }
    finally { await c.close(); }
  });

  it.each(['tileset-revision', 'human-lock'] as const)('rechecks prepared collisions after later %s', async change => {
    const f = fixture(); const c = await context(f.document); let release = () => {}; let entered = () => {}; const gate = new Promise<void>(resolve => { release = resolve; }); const ready = new Promise<void>(resolve => { entered = resolve; }); const original = c.documents.apply.bind(c.documents); const spy = vi.spyOn(c.documents, 'apply').mockImplementation(async (transaction, options) => { if (transaction.actor.kind === 'agent') { entered(); await gate; } return original(transaction, options); }); let pending: Promise<Record<string, unknown>> | undefined;
    try { const input = request(f.document, [edit(f, 'append').operation]); pending = c.call('canvas_apply', input); await ready; if (change === 'tileset-revision') expect((await original(human(f.document, [{ kind: 'pixel.tileset.tile.metadata.replace', tilesetId: f.tileset.id, tileId: 1, changes: { probability: 0.25 }, expectedRevision: 0 }]))).status).toBe('committed'); else expect(c.documents.acquireLock({ documentId: f.document.id, objectIds: [f.tileset.id] }).acquired).toBe(true); const before = c.documents.getDocument(f.document.id); release(); expect((await pending).status).toBe(change === 'tileset-revision' ? 'conflict' : 'locked'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); }
    finally { release(); await pending; spy.mockRestore(); await c.close(); }
  });

  it.each(['upsert', 'delete'])('serves exact collision %s lowering and ownership preconditions', async action => {
    const f = fixture(); const c = await context(f.document);
    try { const help = await c.call('aidraw_help', { topic: 'operations', operation: `pixel.tileset-collision.${action}` }); const operation = help.operation as { preconditions: string[]; inputSchema: { required: string[] } }; expect(operation.inputSchema.required).toContain('expectedRevision'); expect(operation.preconditions.join(' ')).toMatch(/compact|collision-only/); expect(operation.preconditions.join(' ')).toMatch(/exact.*property|property.*exact/); expect(operation.preconditions.join(' ')).toMatch(/asset-wide/); }
    finally { await c.close(); }
  });

  it('preserves unaddressed imported Wang names and attached map chunks exactly', async () => {
    const f = fixture(); f.tileset.wangSets[1].name = ' Rocks '; f.tileset.wangSets[1].colors[0].name = ' Rock '; const map = createPixelTilemap('Attached collision map'); map.tilesetIds = [f.tileset.id]; const bytes = Buffer.alloc(4096); bytes.writeUInt32LE(f.tileset.firstGid); map.layers[map.layerIds[0]].chunks!['0,0'] = { x: 0, y: 0, width: 32, height: 32, data: bytes.toString('base64') }; f.document.pixelAssets[map.id] = map; f.document.assetIds.push(map.id); const c = await context(f.document);
    try { expect((await c.call('canvas_apply', request(f.document, [edit(f, 'append').operation]))).status).toBe('committed'); expect(atlasOf(c.documents.getDocument(f.document.id)).wangSets).toEqual(f.tileset.wangSets); expect((c.documents.getDocument(f.document.id)! as PixelDocument).pixelAssets[map.id]).toEqual(map); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); expect(atlasOf(c.documents.getDocument(f.document.id)).wangSets).toEqual(f.tileset.wangSets); expect((c.documents.getDocument(f.document.id)! as PixelDocument).pixelAssets[map.id]).toEqual(map); }
    finally { await c.close(); }
  });
});
