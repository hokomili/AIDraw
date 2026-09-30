import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import { HUMAN_ACTOR, createId, nowIso, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { McpHost } from '@main/mcp-host';
import { TransactionTraceStore } from '@main/trace-store';
import { estimatePublicMutationSamples, visibleOperations } from '@main/playback-scheduler';
import { mapOf, mapPropertyFixture } from '../support/map-property-fixture';

function fixture(large = false) { const f = mapPropertyFixture(large); return { ...f, operation: { kind: 'pixel.tilemap.geometry.replace' as const, mapId: f.map.id, changes: { width: 3, height: 4, tileWidth: 24, tileHeight: 8 }, expectedRevision: f.map.revision } }; }
function parse(text: string): { result?: Record<string, unknown>; error?: unknown } { return JSON.parse(text.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5).trim() ?? text); }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-map-geometry-http-')); const traces = new TransactionTraceStore(join(root, 'traces')); const documents = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); documents.addDocument(document); const host = new McpHost(documents, 'test', join(root, 'port.json')); let sequence = 2;
  try {
    const started = await host.start('map-geometry-test-token'); const initializeHeaders = { authorization: 'Bearer map-geometry-test-token', accept: 'application/json, text/event-stream', 'content-type': 'application/json' };
    const initialized = await fetch(started.url, { method: 'POST', headers: initializeHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Map geometry source test', version: '1' } } }) }); expect(initialized.status).toBe(200); expect(parse(await initialized.text()).result?.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    const sessionId = initialized.headers.get('mcp-session-id'); if (!sessionId) throw new Error('Missing MCP session'); const headers = { ...initializeHeaders, 'mcp-session-id': sessionId, 'mcp-protocol-version': LATEST_PROTOCOL_VERSION }; await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    const call = async (name: string, args: Record<string, unknown>) => { const response = await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: sequence++, method: 'tools/call', params: { name, arguments: args } }) }); const reply = parse(await response.text()); if (reply.error) throw new Error(JSON.stringify(reply.error)); const content = reply.result?.content as Array<{ text?: string }>; if (reply.result?.isError) return { isError: true, message: content[0]?.text }; return JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>; };
    return { documents, traces, call, close: async () => { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
  } catch (error) { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); throw error; }
}
function request(document: PixelDocument, operations: unknown[], key = createId('op')) { return { documentId: document.id, clientOperationId: key, label: 'Map geometry', operations, playback: { mode: 'instant' } }; }
function human(document: PixelDocument, operations: CanvasTransaction['operations']): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Later human edit', createdAt: nowIso(), operations }; }

describe('authenticated compact map geometry contract', () => {
  for (const infinite of [false, true]) it.each([false, true])(`infinite=${infinite} large=%s retains exact artwork and compact geometry actor Undo/Redo`, async large => {
    const f = fixture(large); f.map.infinite = infinite; f.map.orientation = infinite ? 'isometric' : 'orthogonal'; if (large) expect(Buffer.byteLength(JSON.stringify(f.map))).toBeGreaterThan(2 * 1024 * 1024); const c = await context(f.document);
    try {
      const input = request(f.document, [f.operation]); expect((await c.call('canvas_apply', input)).status).toBe('committed'); const changed = mapOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.map, ...f.operation.changes, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = mapOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt });
      expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const latest = c.documents.getDocument(f.document.id)! as PixelDocument; expect(mapOf(latest)).toEqual({ ...changed, revision: f.map.revision + 3, updatedAt: mapOf(latest).updatedAt }); for (const asset of [f.source, f.tileset, f.unrelated]) expect(latest.pixelAssets[asset.id]).toEqual(asset);
      const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.tilemap.geometry.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
    } finally { await c.close(); }
  });

  it.each(['missing-revision', 'empty', 'fraction', 'unknown-change', 'null'] as const)('refuses strict %s with protocol error text and no state/dedupe footprint', async condition => {
    const f = fixture(); const c = await context(f.document); const operation: Record<string, unknown> = structuredClone(f.operation); if (condition === 'missing-revision') delete operation.expectedRevision; if (condition === 'empty') operation.changes = {}; if (condition === 'fraction') operation.changes = { width: 1.5 }; if (condition === 'unknown-change') operation.changes = { width: 3, infinite: true }; if (condition === 'null') operation.changes = null;
    try { const input = request(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, operation]); const before = c.documents.getDocument(f.document.id); expect(await c.call('canvas_apply', input)).toMatchObject({ isError: true, message: expect.any(String) }); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); const corrected = { ...input, operations: [f.operation] }; expect((await c.call('canvas_apply', corrected)).status).toBe('committed'); expect((await c.call('canvas_apply', corrected)).status).toBe('duplicate'); }
    finally { await c.close(); }
  });

  it('serves strict nonempty geometry input, existing field limits and no-crop/history/lock preconditions', async () => {
    const f = fixture(); const c = await context(f.document);
    try {
      const help = await c.call('aidraw_help', { topic: 'operations', operation: 'pixel.tilemap.geometry.replace' }); const operation = help.operation as { inputSchema: { required: string[]; additionalProperties: boolean; properties: Record<string, any> }; preconditions: string[] }; expect(operation.inputSchema.required).toEqual(expect.arrayContaining(['mapId', 'changes', 'expectedRevision'])); expect(operation.inputSchema.additionalProperties).toBe(false); const changes = operation.inputSchema.properties.changes; expect(changes.minProperties).toBe(1); expect(changes.additionalProperties).toBe(false); expect(Object.keys(changes.properties)).toEqual(['width', 'height', 'tileWidth', 'tileHeight']); expect(changes.properties.width).toMatchObject({ type: 'integer', minimum: 1, maximum: 16_777_216 }); expect(changes.properties.tileWidth).toMatchObject({ type: 'integer', minimum: 1, maximum: 8192 }); expect(operation.preconditions.join(' ')).toMatch(/no crop\/resample/); expect(operation.preconditions.join(' ')).toMatch(/asset-wide/); expect(operation.preconditions.join(' ')).toMatch(/region locks/);
    } finally { await c.close(); }
  });

  it('keeps geometry metadata editable with painting layers hidden and locked', async () => {
    const f = fixture(); for (const layer of Object.values(f.map.layers)) { layer.locked = true; layer.visible = false; } const c = await context(f.document);
    try { expect((await c.call('canvas_apply', request(f.document, [f.operation]))).status).toBe('committed'); const changed = mapOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.map, ...f.operation.changes, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); }
    finally { await c.close(); }
  });

  it('preserves caller revisions and exact retry/dedupe after a same-map human region lock', async () => {
    const f = fixture(); const c = await context(f.document);
    try {
      const input = request(f.document, [f.operation], 'geometry exact region retry'); const lock = c.documents.acquireLock({ documentId: f.document.id, region: { kind: 'pixel', assetId: f.map.id, x: 500, y: 500, width: 1, height: 1 } }); expect(lock.acquired).toBe(true); const before = c.documents.getDocument(f.document.id); expect((await c.call('canvas_apply', input)).status).toBe('locked'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); c.documents.releaseLock(lock.lockId!); expect((await c.call('canvas_apply', input)).status).toBe('committed'); expect((await c.call('canvas_apply', input)).status).toBe('duplicate');
      const stale = request(f.document, [f.operation], 'geometry changed revision retry'); const committed = c.documents.getDocument(f.document.id); expect((await c.call('canvas_apply', stale)).status).toBe('conflict'); expect(c.documents.getDocument(f.document.id)).toEqual(committed); const revised = { ...stale, operations: [{ ...f.operation, changes: { width: 6 }, expectedRevision: mapOf(committed).revision }] }; expect((await c.call('canvas_apply', revised)).status).toBe('committed'); expect((await c.call('canvas_apply', revised)).status).toBe('duplicate');
    } finally { await c.close(); }
  });

  it('commits same-map geometry/property mixtures with sequential map guards and exact actor Undo/Redo', async () => {
    const f = fixture(); const c = await context(f.document);
    try {
      const properties = { kind: 'pixel.tilemap.properties.replace', mapId: f.map.id, properties: { mixed: false, numericText: '00123' }, expectedRevision: f.map.revision + 1 }; const input = request(f.document, [f.operation, properties]); expect((await c.call('canvas_apply', input)).status).toBe('committed'); const changed = mapOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.map, ...f.operation.changes, properties: properties.properties, revision: f.map.revision + 2, updatedAt: changed.updatedAt }); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = mapOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 4, updatedAt: undone.updatedAt }); expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const redone = mapOf(c.documents.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: f.map.revision + 6, updatedAt: redone.updatedAt });
    } finally { await c.close(); }
  });

  it('uses normal metadata preparation, permits mixtures and reveals the geometry change atomically', async () => {
    const f = fixture(); const c = await context(f.document);
    try { expect(estimatePublicMutationSamples([f.operation])).toBe(256); expect(estimatePublicMutationSamples([f.operation, { kind: 'document.rename', name: 'Mixed' }])).toBe(512); expect(visibleOperations([f.operation], 0)).toEqual([]); expect(visibleOperations([f.operation], 0.5)).toEqual([f.operation]); expect((await c.call('canvas_apply', request(f.document, [f.operation, { kind: 'document.rename', name: 'Mixed geometry' }]))).status).toBe('committed'); expect(c.documents.getDocument(f.document.id)?.name).toBe('Mixed geometry'); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); expect(c.documents.getDocument(f.document.id)?.name).toBe(f.document.name); const restored = mapOf(c.documents.getDocument(f.document.id)); expect(restored).toEqual({ ...f.map, revision: restored.revision, updatedAt: restored.updatedAt }); }
    finally { await c.close(); }
  });

  it.each(['map-revision', 'human-lock'] as const)('rechecks prepared geometry after later %s', async change => {
    const f = fixture(); const c = await context(f.document); let release = () => {}; let entered = () => {}; const gate = new Promise<void>(resolve => { release = resolve; }); const ready = new Promise<void>(resolve => { entered = resolve; }); const original = c.documents.apply.bind(c.documents); const spy = vi.spyOn(c.documents, 'apply').mockImplementation(async (transaction, options) => { if (transaction.actor.kind === 'agent') { entered(); await gate; } return original(transaction, options); }); let pending: Promise<Record<string, unknown>> | undefined;
    try {
      const input = request(f.document, [f.operation]); pending = c.call('canvas_apply', input); await ready; if (change === 'map-revision') expect((await original(human(f.document, [{ kind: 'pixel.tilemap.properties.replace', mapId: f.map.id, properties: { later: true }, expectedRevision: f.map.revision }]))).status).toBe('committed'); else expect(c.documents.acquireLock({ documentId: f.document.id, objectIds: [f.group.id] }).acquired).toBe(true); const before = c.documents.getDocument(f.document.id); release(); expect((await pending).status).toBe(change === 'map-revision' ? 'conflict' : 'locked'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); expect((await c.traces.list(f.document.id)).map(entry => entry.transaction.actor.kind)).toEqual(change === 'map-revision' ? ['human'] : []);
    } finally { release(); await pending; spy.mockRestore(); await c.close(); }
  });
});
