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
import { estimatePublicMutationSamples } from '@main/playback-scheduler';
import { atlasOf } from '../support/atlas-animation-fixture';
import { atlasWangFixture } from '../support/atlas-wang-fixture';

function fixture(large = false) { const f = atlasWangFixture(large); const wangSets = structuredClone(f.tileset.wangSets); wangSets[0].name = 'Meadow'; return { ...f, operation: { kind: 'pixel.tileset.wang.replace' as const, tilesetId: f.tileset.id, wangSets, expectedRevision: f.tileset.revision } }; }
function parse(text: string): { result?: Record<string, unknown>; error?: unknown } { return JSON.parse(text.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5).trim() ?? text); }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-wang-http-')); const traces = new TransactionTraceStore(join(root, 'traces')); const documents = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); documents.addDocument(document); const host = new McpHost(documents, 'test', join(root, 'port.json')); let sequence = 2;
  try {
    const started = await host.start('atlas-wang-test-token'); const initialHeaders = { authorization: 'Bearer atlas-wang-test-token', accept: 'application/json, text/event-stream', 'content-type': 'application/json' }; const initialized = await fetch(started.url, { method: 'POST', headers: initialHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Atlas Wang source test', version: '1' } } }) }); expect(initialized.status).toBe(200); expect(parse(await initialized.text()).result?.protocolVersion).toBe(LATEST_PROTOCOL_VERSION); const sessionId = initialized.headers.get('mcp-session-id'); if (!sessionId) throw new Error('Missing MCP session'); const headers = { ...initialHeaders, 'mcp-session-id': sessionId, 'mcp-protocol-version': LATEST_PROTOCOL_VERSION }; await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    const call = async (name: string, args: Record<string, unknown>) => { const response = await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: sequence++, method: 'tools/call', params: { name, arguments: args } }) }); const reply = parse(await response.text()); if (reply.error) throw new Error(JSON.stringify(reply.error)); const content = reply.result?.content as Array<{ text?: string }>; if (reply.result?.isError) return { isError: true, message: content[0]?.text }; return JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>; };
    return { documents, traces, call, close: async () => { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
  } catch (error) { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); throw error; }
}
function request(document: PixelDocument, operations: unknown[], key = createId('op')) { return { documentId: document.id, clientOperationId: key, label: 'Atlas Wang metadata', operations, playback: { mode: 'instant' } }; }
function human(document: PixelDocument, operations: CanvasTransaction['operations']): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Later human edit', createdAt: nowIso(), operations }; }

const semanticActions = ['set-upsert', 'set-delete', 'color-upsert', 'color-delete', 'tile-assign'] as const;
function semantic(f: ReturnType<typeof fixture>, action: typeof semanticActions[number]) {
  const wangSets = structuredClone(f.tileset.wangSets); const common = { tilesetId: f.tileset.id, expectedRevision: f.tileset.revision };
  let operation: Record<string, unknown>;
  if (action === 'set-upsert') { wangSets[0].name = 'Meadow'; operation = { kind: 'pixel.wang-set.upsert', ...common, wangSet: wangSets[0] }; }
  else if (action === 'set-delete') { wangSets.shift(); operation = { kind: 'pixel.wang-set.delete', ...common, wangSetId: 'grass' }; }
  else if (action === 'color-upsert') { const color = { id: 2, name: 'Moss', color: '#22446680', tileId: 0, probability: 0.25 }; wangSets[0].colors.push(color); operation = { kind: 'pixel.wang-color.upsert', ...common, wangSetId: 'grass', color }; }
  else if (action === 'color-delete') { wangSets[0].colors.shift(); wangSets[0].tiles.shift(); operation = { kind: 'pixel.wang-color.delete', ...common, wangSetId: 'grass', colorId: 1 }; }
  else { const tile = { tileId: 0, wangId: [3, 1, 0, 1, 3, 1, 0, 1] }; wangSets[0].tiles[0] = tile as typeof wangSets[0]['tiles'][number]; operation = { kind: 'pixel.wang-tile.assign', ...common, wangSetId: 'grass', tile }; }
  return { operation, wangSets };
}

describe('authenticated compact atlas Wang metadata', () => {
  for (const action of semanticActions) it.each([false, true])(`${action} large=%s lowers to Wang-only canonical history`, async large => {
    const f = fixture(large); const next = semantic(f, action); const c = await context(f.document);
    try {
      const input = request(f.document, [next.operation]); expect((await c.call('canvas_apply', input)).status).toBe('committed'); expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.tileset, wangSets: next.wangSets, revision: 1, updatedAt: changed.updatedAt }); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = atlasOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: 2, updatedAt: undone.updatedAt }); expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const redone = atlasOf(c.documents.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: 3, updatedAt: redone.updatedAt }); const document = c.documents.getDocument(f.document.id)! as PixelDocument; for (const asset of [f.source, f.unrelated]) expect(document.pixelAssets[asset.id]).toEqual(asset);
      const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.tileset.wang.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
    } finally { await c.close(); }
  });

  it('serves the strict canonical Wang shape and exact restoration preconditions', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const help = await c.call('aidraw_help', { topic: 'operations', operation: 'pixel.tileset.wang.replace' }); const operation = help.operation as { inputSchema: { required: string[]; properties: Record<string, any> }; preconditions: string[] }; expect(operation.inputSchema.required).toEqual(expect.arrayContaining(['tilesetId', 'wangSets', 'expectedRevision'])); const sets = operation.inputSchema.properties.wangSets; expect(sets.maxItems).toBe(1024); expect(sets.items.additionalProperties).toBe(false); expect(sets.items.properties.colors.maxItems).toBe(255); expect(sets.items.properties.tiles.maxItems).toBe(1_048_576); expect(operation.preconditions.join(' ')).toMatch(/complete prior\/resulting atlas/); expect(operation.preconditions.join(' ')).toMatch(/exactly restorable/); expect(operation.preconditions.join(' ')).toMatch(/asset-wide/); }
    finally { await c.close(); }
  });

  it('admits canonical Wang/animation/metadata mixtures with sequential guards and exact inverse rebasing', async () => {
    const f = fixture(true); const c = await context(f.document);
    try { const operations = [f.operation, { kind: 'pixel.tileset.animation.replace', tilesetId: f.tileset.id, tileId: 0, animation: [{ tileId: 2, durationMs: 250 }], expectedRevision: 1 }, { kind: 'pixel.tileset.tile.metadata.replace', tilesetId: f.tileset.id, tileId: 0, changes: { probability: 0.25 }, expectedRevision: 2 }]; expect(estimatePublicMutationSamples(operations)).toBe(768); expect((await c.call('canvas_apply', request(f.document, operations))).status).toBe('committed'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed.wangSets).toEqual(f.operation.wangSets); expect(changed.tiles[0]).toEqual({ ...f.tileset.tiles[0], animation: [{ tileId: 2, durationMs: 250 }], probability: 0.25 }); expect(changed.revision).toBe(3); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = atlasOf(c.documents.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: 6, updatedAt: undone.updatedAt }); expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const redone = atlasOf(c.documents.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: 9, updatedAt: redone.updatedAt }); }
    finally { await c.close(); }
  });

  it.each(['missing-revision', 'unknown-set-field', 'duplicate-color', 'out-of-range-tile'] as const)('refuses canonical public %s without mixed mutation or dedupe', async condition => {
    const f = fixture(); const c = await context(f.document); const operation: Record<string, any> = structuredClone(f.operation); if (condition === 'missing-revision') delete operation.expectedRevision; if (condition === 'unknown-set-field') operation.wangSets[0].properties = {}; if (condition === 'duplicate-color') operation.wangSets[0].colors.push(operation.wangSets[0].colors[0]); if (condition === 'out-of-range-tile') operation.wangSets[0].colors[0].tileId = 16;
    try { const input = request(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, operation]); const result = await c.call('canvas_apply', input); if (condition === 'out-of-range-tile') expect(result.status).toBe('conflict'); else expect(result.isError).toBe(true); expect(c.documents.getDocument(f.document.id)).toEqual(f.document); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });

  it('retains existing atlas semantic mixtures with unrelated canonical edits', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const next = semantic(f, 'set-upsert'); const input = request(f.document, [next.operation, { kind: 'document.rename', name: 'Mixed atlas edits' }]); expect((await c.call('canvas_apply', input)).status).toBe('committed'); expect(c.documents.getDocument(f.document.id)?.name).toBe('Mixed atlas edits'); const changed = atlasOf(c.documents.getDocument(f.document.id)); expect(changed).toEqual({ ...f.tileset, wangSets: next.wangSets, revision: 1, updatedAt: changed.updatedAt }); const trace = await c.traces.list(f.document.id); expect(trace).toHaveLength(1); expect(trace[0].transaction.operations.map(operation => operation.kind)).toEqual(['pixel.tileset.wang.replace', 'document.rename']); }
    finally { await c.close(); }
  });

  it('retains semantic caller revisions and exact lock retry without reserving refused keys', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const input = request(f.document, [semantic(f, 'set-upsert').operation], 'Wang lock retry'); const lock = c.documents.acquireLock({ documentId: f.document.id, objectIds: [f.tileset.id] }); expect(lock.acquired).toBe(true); expect((await c.call('canvas_apply', input)).status).toBe('locked'); expect(c.documents.getDocument(f.document.id)).toEqual(f.document); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); expect(await c.traces.list(f.document.id)).toEqual([]); c.documents.releaseLock(lock.lockId!); expect((await c.call('canvas_apply', input)).status).toBe('committed'); expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); const stale = request(f.document, [semantic(f, 'color-upsert').operation], 'Wang revision retry'); expect((await c.call('canvas_apply', stale)).status).toBe('conflict'); expect(c.documents.getCommittedOperationResult(f.document.id, stale.clientOperationId)).toBeUndefined(); expect((await c.call('canvas_apply', { ...stale, operations: [{ ...semantic(f, 'color-upsert').operation, expectedRevision: atlasOf(c.documents.getDocument(f.document.id)).revision }] })).status).toBe('committed'); }
    finally { await c.close(); }
  });

  it.each(['tileset-revision', 'human-lock'] as const)('rechecks prepared semantic Wang edits after later %s', async change => {
    const f = fixture(); const c = await context(f.document); let release = () => {}; let entered = () => {}; const gate = new Promise<void>(resolve => { release = resolve; }); const ready = new Promise<void>(resolve => { entered = resolve; }); const original = c.documents.apply.bind(c.documents); const spy = vi.spyOn(c.documents, 'apply').mockImplementation(async (transaction, options) => { if (transaction.actor.kind === 'agent') { entered(); await gate; } return original(transaction, options); }); let pending: Promise<Record<string, unknown>> | undefined;
    try { const input = request(f.document, [semantic(f, 'set-upsert').operation]); pending = c.call('canvas_apply', input); await ready; if (change === 'tileset-revision') expect((await original(human(f.document, [{ kind: 'pixel.tileset.animation.replace', tilesetId: f.tileset.id, tileId: 1, animation: [{ tileId: 2, durationMs: 200 }], expectedRevision: f.tileset.revision }]))).status).toBe('committed'); else expect(c.documents.acquireLock({ documentId: f.document.id, objectIds: [f.tileset.id] }).acquired).toBe(true); const before = c.documents.getDocument(f.document.id); release(); expect((await pending).status).toBe(change === 'tileset-revision' ? 'conflict' : 'locked'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); }
    finally { release(); await pending; spy.mockRestore(); await c.close(); }
  });
});
