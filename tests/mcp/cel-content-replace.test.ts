import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import { HUMAN_ACTOR, createId, createPixelDocument, nowIso, pixelCelContent, readPixel, resolvePixelCel, setPixelFrameCelsLinked, writePixels, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { McpHost } from '@main/mcp-host';
import { TransactionTraceStore } from '@main/trace-store';
import { estimatePublicMutationSamples, visibleOperations } from '@main/playback-scheduler';
import { planSpriteFrameCelLink } from '../../src/common/sprite-frame-cel-link';

function fixture(large = false, linked = false) {
  const document = createPixelDocument('sprite'); let sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const layer = sprite.layers[sprite.layerIds[0]]; const frame = Object.values(sprite.frames)[0]; const cel = Object.values(sprite.cels)[0];
  const group = { ...layer, id: 'group', type: 'group' as const, childIds: [layer.id] }; sprite.layers.group = group; layer.parentId = 'group'; sprite.layerIds = ['group'];
  sprite.frameIds = ['first', 'target', 'artwork']; sprite.frames = Object.fromEntries(sprite.frameIds.map(id => [id, { ...frame, id, name: id }]));
  sprite.cels = Object.fromEntries(sprite.frameIds.map((frameId, index) => [String(index), { ...cel, id: String(index), layerId: layer.id, frameId, chunks: {} }]));
  writePixels(sprite.cels['0'], [{ x: 2, y: 3, index: 5 }]);
  if (large) { sprite.width = 1280; sprite.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) sprite.cels['2'].chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  if (linked) { sprite = setPixelFrameCelsLinked(sprite, 'target', true); document.pixelAssets[sprite.id] = sprite; }
  return { document, sprite, layer, group, canonical: planSpriteFrameCelLink(sprite, 'target', !linked), semantic: { kind: 'pixel.frame.cels.link', spriteId: sprite.id, frameId: 'target', linked: !linked, expectedRevision: sprite.revision } };
}
function parse(text: string): { result?: Record<string, unknown>; error?: unknown } { return JSON.parse(text.split(/\r?\n/).find(line => line.startsWith('data:'))?.slice(5).trim() ?? text); }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-content-http-')); const traces = new TransactionTraceStore(join(root, 'traces')); const documents = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); documents.addDocument(document);
  const host = new McpHost(documents, 'test', join(root, 'port.json')); let sequence = 2;
  try {
    const started = await host.start('cel-content-test-token');
    const initializeHeaders = { authorization: 'Bearer cel-content-test-token', accept: 'application/json, text/event-stream', 'content-type': 'application/json' };
    const initialized = await fetch(started.url, { method: 'POST', headers: initializeHeaders, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Cel content source test', version: '1' } } }) });
    expect(initialized.status).toBe(200); expect(parse(await initialized.text()).result?.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
    const sessionId = initialized.headers.get('mcp-session-id'); if (!sessionId) throw new Error('Missing MCP session'); const headers = { ...initializeHeaders, 'mcp-session-id': sessionId, 'mcp-protocol-version': LATEST_PROTOCOL_VERSION };
    await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    const call = async (name: string, args: Record<string, unknown>) => { const response = await fetch(started.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: sequence++, method: 'tools/call', params: { name, arguments: args } }) }); const reply = parse(await response.text()); if (reply.error) throw new Error(JSON.stringify(reply.error)); const content = reply.result?.content as Array<{ text?: string }>; if (reply.result?.isError) return { isError: true, message: content[0]?.text }; return JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>; };
    return { root, traces, documents, call, close: async () => { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
  } catch (error) { await host.stop(); await documents.flushRecovery(); await rm(root, { recursive: true, force: true }); throw error; }
}
const spriteOf = (document: unknown) => { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; };
function request(document: PixelDocument, operations: unknown[], key = createId('op')) { return { documentId: document.id, clientOperationId: key, label: 'Cel linking', operations, playback: { mode: 'instant' } }; }
function human(document: PixelDocument, operations: CanvasTransaction['operations']): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Later human edit', createdAt: nowIso(), operations }; }

describe('authenticated compact cel content contract', () => {
  for (const mode of ['semantic', 'canonical'] as const) for (const linked of [false, true]) {
    it.each([false, true])(`${mode} ${linked ? 'unlink' : 'link'} large=%s preserves exact content and compact actor Undo/Redo`, async large => {
      const f = fixture(large, linked); if (large) expect(Buffer.byteLength(JSON.stringify(f.sprite))).toBeGreaterThan(2 * 1024 * 1024); const c = await context(f.document);
      try {
        const input = request(f.document, [f[mode]]); const reply = await c.call('canvas_apply', input); expect(reply, JSON.stringify(reply)).toMatchObject({ status: 'committed' }); const changed = spriteOf(c.documents.getDocument(f.document.id));
        expect(Boolean(changed.cels['1'].linkedToCelId)).toBe(!linked); expect(readPixel(resolvePixelCel(changed, '1')!, 2, 3)).toBe(5); expect(changed.cels['1'].revision).toBe(f.sprite.cels['1'].revision + 1);
        expect(changed.cels['0']).toEqual(f.sprite.cels['0']); expect(changed.cels['2']).toEqual(f.sprite.cels['2']); expect(changed.frames).toEqual(f.sprite.frames); expect(changed.layers).toEqual(f.sprite.layers);
        expect((await c.call('canvas_apply', input)).status).toBe('duplicate'); expect((await c.call('history_manage', { action: 'undo', documentId: f.document.id })).status).toBe('committed'); const undone = spriteOf(c.documents.getDocument(f.document.id)); expect(undone.cels['1']).toEqual({ ...f.sprite.cels['1'], revision: f.sprite.cels['1'].revision + 2, updatedAt: undone.cels['1'].updatedAt });
        expect((await c.call('history_manage', { action: 'redo', documentId: f.document.id })).status).toBe('committed'); const redone = spriteOf(c.documents.getDocument(f.document.id)); expect(pixelCelContent(redone.cels['1'])).toEqual(pixelCelContent(changed.cels['1'])); expect(redone.cels['1'].revision).toBe(f.sprite.cels['1'].revision + 3);
        const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.cels.content.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 8000)).toBe(true);
      } finally { await c.close(); }
    });
  }

  for (const linked of [false, true]) it.each(['locked-layer', 'hidden-layer', 'locked-group', 'hidden-group', 'detached-group', 'broken-membership'] as const)(`semantic ${linked ? 'unlink' : 'link'} refuses %s before any mutation`, async protection => {
    const f = fixture(false, linked); const currentLayer = f.sprite.layers[f.layer.id]; const currentGroup = f.sprite.layers.group;
    if (protection === 'locked-layer') currentLayer.locked = true; if (protection === 'hidden-layer') currentLayer.visible = false; if (protection === 'locked-group') currentGroup.locked = true; if (protection === 'hidden-group') currentGroup.visible = false; if (protection === 'detached-group') f.sprite.layerIds = []; if (protection === 'broken-membership') currentGroup.childIds = [];
    const c = await context(f.document);
    try { const before = c.documents.getDocument(f.document.id); const input = request(f.document, [f.semantic]); const reply = await c.call('canvas_apply', input); expect(reply).toMatchObject({ isError: true, message: expect.stringMatching(/Show and unlock/) }); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.documents.getCommittedOperationResult(f.document.id, input.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });

  it.each(['semantic', 'canonical'] as const)('%s retains caller revision intent, refuses mixtures and permits an exact retry after human locks', async mode => {
    const f = fixture(); const c = await context(f.document);
    try {
      const blocked = request(f.document, [f[mode]], 'exact cel lock retry'); const lock = c.documents.acquireLock({ documentId: f.document.id, objectIds: ['0'] }); expect(lock.acquired).toBe(true);
      expect((await c.call('canvas_apply', blocked)).status).toBe('locked'); c.documents.releaseLock(lock.lockId!); expect((await c.call('canvas_apply', blocked)).status).toBe('committed');
      const before = c.documents.getDocument(f.document.id); const stale = request(f.document, [f[mode]], 'changed intent after failed revision'); expect((await c.call('canvas_apply', stale)).status).toBe('conflict'); expect(c.documents.getDocument(f.document.id)).toEqual(before);
      const current = spriteOf(before); const revised = mode === 'semantic' ? { ...f.semantic, linked: false, expectedRevision: current.revision } : planSpriteFrameCelLink(current, 'target', false);
      const mixture = request(f.document, [revised, { kind: 'document.rename', name: 'Must not run' }]); expect(await c.call('canvas_apply', mixture)).toMatchObject({ status: 'conflict', message: expect.stringMatching(/preparation limit/) }); expect(c.documents.getDocument(f.document.id)).toEqual(before);
      expect((await c.call('canvas_apply', { ...stale, operations: [revised] })).status).toBe('committed'); expect((await c.call('canvas_apply', { ...stale, operations: [revised] })).status).toBe('duplicate');
      expect(estimatePublicMutationSamples([revised])).toBe(1_000_000); expect(visibleOperations([planSpriteFrameCelLink(spriteOf(c.documents.getDocument(f.document.id)), 'target', true)], 0)).toEqual([]);
    } finally { await c.close(); }
  });

  it('serves strict canonical cel schema and preparation/ownership preconditions', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const help = await c.call('aidraw_help', { topic: 'operations', operation: 'pixel.cels.content.replace' }); const operation = help.operation as { inputSchema: { required: string[]; additionalProperties: boolean }; preconditions: string[] }; expect(operation.inputSchema.required).toContain('expectedRevision'); expect(operation.inputSchema.required).toContain('cels'); expect(operation.inputSchema.additionalProperties).toBe(false); expect(operation.preconditions.join(' ')).toMatch(/cel revision advances/); expect(operation.preconditions.join(' ')).toMatch(/preparation budget/); }
    finally { await c.close(); }
  });

  it('rechecks a prepared semantic request after later parent protection and revision changes', async () => {
    const f = fixture(); const c = await context(f.document); let release = () => {}; let entered = () => {}; const gate = new Promise<void>(resolve => { release = resolve; }); const ready = new Promise<void>(resolve => { entered = resolve; }); const original = c.documents.apply.bind(c.documents);
    const spy = vi.spyOn(c.documents, 'apply').mockImplementation(async (transaction, options) => { if (transaction.actor.kind === 'agent') { entered(); await gate; } return original(transaction, options); }); let pending: Promise<Record<string, unknown>> | undefined;
    try {
      pending = c.call('canvas_apply', request(f.document, [f.semantic])); await ready;
      expect((await original(human(f.document, [{ kind: 'pixel.layer.metadata.replace', assetId: f.sprite.id, layerId: 'group', changes: { locked: true }, expectedRevision: f.sprite.revision }]))).status).toBe('committed'); const before = c.documents.getDocument(f.document.id);
      release(); expect((await pending).status).toBe('conflict'); expect(c.documents.getDocument(f.document.id)).toEqual(before); expect((await c.traces.list(f.document.id)).map(entry => entry.transaction.actor.kind)).toEqual(['human']);
    } finally { release(); await pending; spy.mockRestore(); await c.close(); }
  });
});
