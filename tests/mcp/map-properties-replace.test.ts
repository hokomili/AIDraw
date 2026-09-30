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

function parse(text: string): { result?: Record<string, unknown>; error?: unknown } { return JSON.parse(text.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5).trim() ?? text); }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-map-properties-http-')); const traces = new TransactionTraceStore(join(root, 'traces')); const documents = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); documents.addDocument(document);
  const host = new McpHost(documents, 'test', join(root, 'port.json')); let sequence = 2;
  try {
    const started = await host.start('map-properties-test-token'); const initializeHeaders = { authorization: 'Bearer map-properties-test-token', accept: 'application/json, text/event-stream', 'content-type': 'application/json' };
    const initialized = await fetch(started.url, { method: 'POST', headers: initializeHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Map properties source test', version: '1' } } }) }); expect(initialized.status).toBe(200); expect(parse(await initialized.text()).result?.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    const sessionId = initialized.headers.get('mcp-session-id'); if (!sessionId) throw new Error('Missing MCP session'); const headers = { ...initializeHeaders, 'mcp-session-id': sessionId, 'mcp-protocol-version': LATEST_PROTOCOL_VERSION };
    await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    const call = async (name: string, args: Record<string, unknown>) => { const response = await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: sequence++, method: 'tools/call', params: { name, arguments: args } }) }); const reply = parse(await response.text()); if (reply.error) throw new Error(JSON.stringify(reply.error)); const content = reply.result?.content as Array<{ text?: string }>; if (reply.result?.isError) return { isError: true, message: content[0]?.text }; return JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>; };
    return { documents, traces, call, close: async () => { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
  } catch (error) { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); throw error; }
}
function request(document: PixelDocument, operations: unknown[], key = createId('op')) { return { documentId: document.id, clientOperationId: key, label: 'Map properties', operations, playback: { mode: 'instant' } }; }
function human(document: PixelDocument, operations: CanvasTransaction['operations']): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Later human edit', createdAt: nowIso(), operations }; }

describe('authenticated compact map properties contract', () => {
  for (const action of ['set', 'delete'] as const) it.each([false, true])(`${action} large=%s preserves exact keys and compact actor Undo/Redo`, async large => {
    const f = mapPropertyFixture(large); if (action === 'delete') delete f.operation.properties.speed; if (large) expect(Buffer.byteLength(JSON.stringify(f.map))).toBeGreaterThan(2 * 1024 * 1024); const c = await context(f.document);
    try {
      const input = request(f.document, [f.operation]); expect(await c.call('canvas_apply', input)).toMatchObject({ status: 'committed' }); const changed = mapOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.map, properties: f.operation.properties, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); expect(Object.keys(changed.properties)).toEqual(Object.keys(f.operation.properties)); expect(Object.hasOwn(changed.properties, '__proto__')).toBe(true);
      expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = mapOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt });
      expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const latest = c.documents.getDocument(f.document.id)! as PixelDocument; expect(mapOf(latest)).toEqual({ ...changed, revision: f.map.revision + 3, updatedAt: mapOf(latest).updatedAt }); for (const asset of [f.source, f.tileset, f.unrelated]) expect(latest.pixelAssets[asset.id]).toEqual(asset);
      const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.tilemap.properties.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
    } finally { await c.close(); }
  });

  it('keeps map metadata editable with every painting layer hidden and locked', async () => {
    const f = mapPropertyFixture(); for (const layer of Object.values(f.map.layers)) { layer.locked = true; layer.visible = false; } const c = await context(f.document);
    try { expect((await c.call('canvas_apply', request(f.document, [f.operation]))).status).toBe('committed'); expect(mapOf(c.documents.getDocument(f.document.id)).layers).toEqual(f.map.layers); expect(mapOf(c.documents.getDocument(f.document.id)).properties).toEqual(f.operation.properties); }
    finally { await c.close(); }
  });

  it.each(['missing-revision', 'unknown-field', 'nested-prototype', 'array-record', 'null-record'] as const)('refuses strict %s with protocol error text and no mutation or dedupe footprint', async condition => {
    const f = mapPropertyFixture(); const c = await context(f.document); const operation: Record<string, unknown> = structuredClone(f.operation);
    if (condition === 'missing-revision') delete operation.expectedRevision; if (condition === 'unknown-field') operation.name = 'Cannot rename map'; if (condition === 'nested-prototype') operation.properties = JSON.parse('{"__proto__":{}}'); if (condition === 'array-record') operation.properties = []; if (condition === 'null-record') operation.properties = null;
    try {
      const input = request(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, operation]); const before = c.documents.getDocument(f.document.id); expect(await c.call('canvas_apply', input)).toMatchObject({ isError: true, message: expect.any(String) }); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined();
      const corrected = { ...input, operations: [f.operation] }; expect((await c.call('canvas_apply', corrected)).status).toBe('committed'); expect((await c.call('canvas_apply', corrected)).status).toBe('duplicate');
    } finally { await c.close(); }
  });

  it.each(['layer-object', 'map-region'] as const)('retains caller revisions and exact lock retry under %s', async scope => {
    const f = mapPropertyFixture(); const c = await context(f.document);
    try {
      const input = request(f.document, [f.operation], 'exact map property lock retry'); const lock = c.documents.acquireLock(scope === 'layer-object' ? { documentId: f.document.id, objectIds: [f.objects.id] } : { documentId: f.document.id, region: { kind: 'pixel', assetId: f.map.id, x: 500, y: 500, width: 1, height: 1 } }); expect(lock.acquired).toBe(true); const before = c.documents.getDocument(f.document.id);
      expect((await c.call('canvas_apply', input)).status).toBe('locked'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); c.documents.releaseLock(lock.lockId!); expect((await c.call('canvas_apply', input)).status).toBe('committed'); expect((await c.call('canvas_apply', input)).status).toBe('duplicate');
      const stale = request(f.document, [f.operation], 'retry revised map property intent'); const committed = c.documents.getDocument(f.document.id); expect((await c.call('canvas_apply', stale)).status).toBe('conflict'); expect(c.documents.getDocument(f.document.id)).toEqual(committed); expect(c.documents.getCommittedOperationResult(f.document.id, stale.clientOperationId)).toBeUndefined();
      const revised = { ...stale, operations: [{ ...f.operation, properties: {}, expectedRevision: mapOf(committed).revision }] }; expect((await c.call('canvas_apply', revised)).status).toBe('committed'); expect((await c.call('canvas_apply', revised)).status).toBe('duplicate');
    } finally { await c.close(); }
  });

  it('serves the strict scalar record schema and map revision/history/lock preconditions', async () => {
    const f = mapPropertyFixture(); const c = await context(f.document);
    try {
      const help = await c.call('aidraw_help', { topic: 'operations', operation: 'pixel.tilemap.properties.replace' }); const operation = help.operation as { inputSchema: { required: string[]; additionalProperties: boolean; properties: Record<string, any> }; preconditions: string[] };
      expect(operation.inputSchema.required).toEqual(expect.arrayContaining(['mapId', 'properties', 'expectedRevision'])); expect(operation.inputSchema.additionalProperties).toBe(false); expect(operation.inputSchema.properties.properties.type).toBe('object'); expect(operation.inputSchema.properties.properties.additionalProperties.anyOf.map((value: any) => value.type)).toEqual(['string', 'number', 'boolean']); expect(operation.preconditions.join(' ')).toMatch(/exact keys/); expect(operation.preconditions.join(' ')).toMatch(/asset-wide/); expect(operation.preconditions.join(' ')).toMatch(/region locks/);
    } finally { await c.close(); }
  });

  it('uses normal metadata preparation, permits valid mixtures and reveals the property record atomically', async () => {
    const f = mapPropertyFixture(); const c = await context(f.document);
    try {
      expect(estimatePublicMutationSamples([f.operation])).toBe(256); expect(estimatePublicMutationSamples([f.operation, { kind: 'document.rename', name: 'Mixed' }])).toBe(512); expect(visibleOperations([f.operation], 0)).toEqual([]); expect(visibleOperations([f.operation], 0.5)).toEqual([f.operation]);
      const input = request(f.document, [f.operation, { kind: 'document.rename', name: 'Mixed map metadata' }]); expect((await c.call('canvas_apply', input)).status).toBe('committed'); expect(c.documents.getDocument(f.document.id)?.name).toBe('Mixed map metadata'); expect(mapOf(c.documents.getDocument(f.document.id)).properties).toEqual(f.operation.properties);
      expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); expect(c.documents.getDocument(f.document.id)?.name).toBe(f.document.name); expect(mapOf(c.documents.getDocument(f.document.id)).properties).toEqual(f.map.properties);
    } finally { await c.close(); }
  });

  it.each(['map-revision', 'human-lock'] as const)('rechecks a prepared property request after later %s', async change => {
    const f = mapPropertyFixture(); const c = await context(f.document); let release = () => {}; let entered = () => {}; const gate = new Promise<void>(resolve => { release = resolve; }); const ready = new Promise<void>(resolve => { entered = resolve; }); const original = c.documents.apply.bind(c.documents);
    const spy = vi.spyOn(c.documents, 'apply').mockImplementation(async (transaction, options) => { if (transaction.actor.kind === 'agent') { entered(); await gate; } return original(transaction, options); }); let pending: Promise<Record<string, unknown>> | undefined;
    try {
      const input = request(f.document, [f.operation]); pending = c.call('canvas_apply', input); await ready;
      if (change === 'map-revision') expect((await original(human(f.document, [{ kind: 'pixel.layer.metadata.replace', assetId: f.map.id, layerId: f.group.id, changes: { name: 'Later group' }, expectedRevision: f.map.revision }]))).status).toBe('committed'); else expect(c.documents.acquireLock({ documentId: f.document.id, objectIds: [f.layer.id] }).acquired).toBe(true);
      const before = c.documents.getDocument(f.document.id); release(); expect((await pending).status).toBe(change === 'map-revision' ? 'conflict' : 'locked'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); expect((await c.traces.list(f.document.id)).map(entry => entry.transaction.actor.kind)).toEqual(change === 'map-revision' ? ['human'] : []);
    } finally { release(); await pending; spy.mockRestore(); await c.close(); }
  });
});
