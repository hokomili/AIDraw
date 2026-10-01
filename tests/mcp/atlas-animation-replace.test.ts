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
import { atlasAnimationFixture, atlasOf } from '../support/atlas-animation-fixture';

function fixture(large = false) { const f = atlasAnimationFixture(large); return { ...f, operation: { kind: 'pixel.tileset.animation.replace' as const, tilesetId: f.tileset.id, tileId: 0, animation: [{ tileId: 3, durationMs: 250 }], expectedRevision: f.tileset.revision } }; }
function parse(text: string): { result?: Record<string, unknown>; error?: unknown } { return JSON.parse(text.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5).trim() ?? text); }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-animation-http-')); const traces = new TransactionTraceStore(join(root, 'traces')); const documents = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); documents.addDocument(document); const host = new McpHost(documents, 'test', join(root, 'port.json')); let sequence = 2;
  try {
    const started = await host.start('atlas-animation-test-token'); const initialHeaders = { authorization: 'Bearer atlas-animation-test-token', accept: 'application/json, text/event-stream', 'content-type': 'application/json' }; const initialized = await fetch(started.url, { method: 'POST', headers: initialHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Atlas animation source test', version: '1' } } }) }); expect(initialized.status).toBe(200); expect(parse(await initialized.text()).result?.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    const sessionId = initialized.headers.get('mcp-session-id'); if (!sessionId) throw new Error('Missing MCP session'); const headers = { ...initialHeaders, 'mcp-session-id': sessionId, 'mcp-protocol-version': LATEST_PROTOCOL_VERSION }; await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    const call = async (name: string, args: Record<string, unknown>) => { const response = await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: sequence++, method: 'tools/call', params: { name, arguments: args } }) }); const reply = parse(await response.text()); if (reply.error) throw new Error(JSON.stringify(reply.error)); const content = reply.result?.content as Array<{ text?: string }>; if (reply.result?.isError) return { isError: true, message: content[0]?.text }; return JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>; };
    return { documents, traces, call, close: async () => { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
  } catch (error) { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); throw error; }
}
function request(document: PixelDocument, operations: unknown[], key = createId('op')) { return { documentId: document.id, clientOperationId: key, label: 'Atlas animation', operations, playback: { mode: 'instant' } }; }
function human(document: PixelDocument, operations: CanvasTransaction['operations']): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Later human edit', createdAt: nowIso(), operations }; }

describe('authenticated compact atlas animation contract', () => {
  it.each([false, true])('large=%s retains exact atlas metadata, artwork and compact actor Undo/Redo', async large => {
    const f = fixture(large); const c = await context(f.document);
    try {
      const input = request(f.document, [f.operation]); expect(Buffer.byteLength(JSON.stringify(input))).toBeLessThan(2000); expect((await c.call('canvas_apply', input)).status).toBe('committed'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.tileset, tiles: { ...f.tileset.tiles, 0: { ...f.tileset.tiles[0], animation: f.operation.animation } }, revision: f.tileset.revision + 1, updatedAt: changed.updatedAt }); expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = atlasOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: f.tileset.revision + 2, updatedAt: undone.updatedAt }); expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const latest = c.documents.getDocument(f.document.id)! as PixelDocument; expect(atlasOf(latest)).toEqual({ ...changed, revision: f.tileset.revision + 3, updatedAt: atlasOf(latest).updatedAt }); for (const asset of [f.source, f.unrelated]) expect(latest.pixelAssets[asset.id]).toEqual(asset);
      const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.tileset.animation.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
    } finally { await c.close(); }
  });

  it.each(['missing-revision', 'unknown-frame', 'zero-duration', 'out-of-bounds-frame'] as const)('refuses %s with no state or dedupe footprint', async condition => {
    const f = fixture(); const c = await context(f.document); const operation: Record<string, unknown> = structuredClone(f.operation); if (condition === 'missing-revision') delete operation.expectedRevision; if (condition === 'unknown-frame') operation.animation = [{ tileId: 3, durationMs: 250, imageAssetId: f.source.id }]; if (condition === 'zero-duration') operation.animation = [{ tileId: 3, durationMs: 0 }]; if (condition === 'out-of-bounds-frame') operation.animation = [{ tileId: 16, durationMs: 100 }];
    try { const input = request(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, operation]); const before = c.documents.getDocument(f.document.id); const result = await c.call('canvas_apply', input); if (condition === 'out-of-bounds-frame') expect(result.status).toBe('conflict'); else expect(result.isError).toBe(true); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });

  it('serves the complete strict animation schema and current admission/history guidance', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const help = await c.call('aidraw_help', { topic: 'operations', operation: 'pixel.tileset.animation.replace' }); const operation = help.operation as { inputSchema: { required: string[]; additionalProperties: boolean; properties: Record<string, any> }; preconditions: string[] }; expect(operation.inputSchema.required).toEqual(expect.arrayContaining(['tilesetId', 'tileId', 'animation', 'expectedRevision'])); expect(operation.inputSchema.additionalProperties).toBe(false); const array = operation.inputSchema.properties.animation; expect(array.type).toBe('array'); expect(array.maxItems).toBe(1_048_576); expect(array.items.additionalProperties).toBe(false); expect(array.items.required).toEqual(['tileId', 'durationMs']); expect(array.items.properties.durationMs.minimum).toBe(1); expect(array.items.properties.durationMs.maximum).toBe(Number.MAX_SAFE_INTEGER); expect(operation.preconditions.join(' ')).toMatch(/existing tileId/); expect(operation.preconditions.join(' ')).toMatch(/asset-wide/); expect(operation.preconditions.join(' ')).toMatch(/object\/region locks/); }
    finally { await c.close(); }
  });

  it('retains caller revisions and exact retry after a human atlas lock', async () => {
    const f = fixture(); const c = await context(f.document);
    try {
      const input = request(f.document, [f.operation], 'atlas animation exact lock retry'); const lock = c.documents.acquireLock({ documentId: f.document.id, objectIds: [f.tileset.id] }); expect(lock.acquired).toBe(true); const before = c.documents.getDocument(f.document.id); expect((await c.call('canvas_apply', input)).status).toBe('locked'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); c.documents.releaseLock(lock.lockId!); expect((await c.call('canvas_apply', input)).status).toBe('committed'); expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); const stale = request(f.document, [f.operation], 'atlas animation revised intent retry'); const committed = c.documents.getDocument(f.document.id); expect((await c.call('canvas_apply', stale)).status).toBe('conflict'); expect(c.documents.getDocument(f.document.id)).toEqual(committed); const revised = { ...stale, operations: [{ ...f.operation, animation: [], expectedRevision: atlasOf(committed).revision }] }; expect((await c.call('canvas_apply', revised)).status).toBe('committed'); expect((await c.call('canvas_apply', revised)).status).toBe('duplicate');
    } finally { await c.close(); }
  });

  it('uses normal metadata preparation and restores ordered animation/name mixtures atomically', async () => {
    const f = fixture(); const c = await context(f.document);
    try {
      const sibling = { ...f.operation, tileId: 1, animation: [{ tileId: 2, durationMs: 200 }], expectedRevision: f.tileset.revision + 1 }; const operations = [f.operation, sibling, { kind: 'document.rename', name: 'Mixed atlas metadata' }]; expect(estimatePublicMutationSamples([f.operation])).toBe(256); expect(estimatePublicMutationSamples(operations)).toBe(768); expect(visibleOperations([f.operation], 0)).toEqual([]); expect(visibleOperations([f.operation], 0.5)).toEqual([f.operation]); expect((await c.call('canvas_apply', request(f.document, operations))).status).toBe('committed'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed.tiles[0].animation).toEqual(f.operation.animation); expect(changed.tiles[1].animation).toEqual(sibling.animation); expect(changed.revision).toBe(f.tileset.revision + 2); expect(c.documents.getDocument(f.document.id)?.name).toBe('Mixed atlas metadata');
      expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = atlasOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: f.tileset.revision + 4, updatedAt: undone.updatedAt }); expect(c.documents.getDocument(f.document.id)?.name).toBe(f.document.name); expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const redone = atlasOf(c.documents.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: f.tileset.revision + 6, updatedAt: redone.updatedAt }); expect(c.documents.getDocument(f.document.id)?.name).toBe('Mixed atlas metadata');
    } finally { await c.close(); }
  });

  it.each(['tileset-revision', 'human-lock'] as const)('rechecks prepared animation after later %s', async change => {
    const f = fixture(); const c = await context(f.document); let release = () => {}; let entered = () => {}; const gate = new Promise<void>(resolve => { release = resolve; }); const ready = new Promise<void>(resolve => { entered = resolve; }); const original = c.documents.apply.bind(c.documents); const spy = vi.spyOn(c.documents, 'apply').mockImplementation(async (transaction, options) => { if (transaction.actor.kind === 'agent') { entered(); await gate; } return original(transaction, options); }); let pending: Promise<Record<string, unknown>> | undefined;
    try {
      const input = request(f.document, [f.operation]); pending = c.call('canvas_apply', input); await ready; if (change === 'tileset-revision') expect((await original(human(f.document, [{ ...f.operation, tileId: 1 }]))).status).toBe('committed'); else expect(c.documents.acquireLock({ documentId: f.document.id, objectIds: [f.tileset.id] }).acquired).toBe(true); const before = c.documents.getDocument(f.document.id); release(); expect((await pending).status).toBe(change === 'tileset-revision' ? 'conflict' : 'locked'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); expect((await c.traces.list(f.document.id)).map(entry => entry.transaction.actor.kind)).toEqual(change === 'tileset-revision' ? ['human'] : []);
    } finally { release(); await pending; spy.mockRestore(); await c.close(); }
  });

  it('retains the public request cap for an oversized addressed array', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const input = request(f.document, [{ ...f.operation, animation: Array<{ tileId: number; durationMs: number }>(100_000).fill({ tileId: 0, durationMs: 100 }) }]); await expect(c.call('canvas_apply', input)).rejects.toThrow(/MCP request body exceeds 2 MiB/); expect(c.documents.getDocument(f.document.id)).toEqual(f.document); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });
});
