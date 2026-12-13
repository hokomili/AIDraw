import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { createCanvas } from '@napi-rs/canvas';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import {
  HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, createIllustrationDocument, nowIso,
  type Actor, type AsyncJob, type CanvasOperation, type CanvasTransaction,
  type GroupObject, type IllustrationDocument, type IllustrationLayer, type ShapeObject,
} from '@aidraw/core';
import { afterEach, describe, expect, it } from 'vitest';
import { EngineRuntime } from '@main/engine-runtime';
import { importDocument } from '@main/import-document';
import { runMcpStdioBridge } from '@main/mcp-stdio-bridge';

// Windows validates the profile before and after reading the engine connection.
// Match the bridge lifecycle fixture. A join also waits for the queued initialized
// notification, and the two-owner import case makes over 15 sequential calls.
const windows = process.platform === 'win32';
const discoveryTimeoutMs = windows ? 30_000 : 2_000;
const responseTimeoutMs = windows ? 10_000 : 5_000;

const WARNING = 'Tiled tileset artwork was mapped to the imported indexed palette; colors may change. Original source images remain embedded for reproducibility.';
const directories: string[] = [], runtimes: EngineRuntime[] = [];
interface Rpc { id?: number | string; result?: Record<string, unknown>; error?: unknown }
interface Wire {
  actor: Actor; headers: Array<{ method: string; session: string | null; version: string | null }>;
  call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}
const wires: Wire[] = [];
afterEach(async () => {
  await Promise.all(wires.splice(0).map(wire => wire.close()));
  await Promise.all(runtimes.splice(0).map(runtime => runtime.stop()));
  const admitted = process.env.AIDRAW_FS_INTEGRATION_ROOT;
  await Promise.all(directories.splice(0).map(directory =>
    process.env.AIDRAW_RC_RETAIN_OUTPUTS === '1' && admitted && directory.startsWith(resolve(admitted) + sep)
      ? undefined : rm(directory, { recursive: true, force: true })));
});
async function start(root?: string, runner?: (runtime: EngineRuntime, job: AsyncJob) => Promise<void>) {
  const userDataPath = root ?? await realpath(await mkdtemp(join(tmpdir(), 'aidraw-rc4-repairs-')));
  if (!root) directories.push(userDataPath);
  const runtime: EngineRuntime = new EngineRuntime({ userDataPath, appVersion: 'rc4-focused-source',
    runApprovedFileJob: runner ? job => { void runner(runtime, job); } : undefined });
  runtimes.push(runtime); await runtime.start();
  expect(runtime.mcpHost.connection().url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  return { runtime, root: userDataPath };
}
async function connect(root: string, requested = LATEST_PROTOCOL_VERSION, expected = requested): Promise<Wire> {
  const input = new PassThrough(), output = new PassThrough(), messages: Rpc[] = [];
  const headers: Wire['headers'] = [];
  let pending = '', sequence = 0;
  output.on('data', (chunk: Buffer) => {
    pending += chunk.toString('utf8');
    for (;;) {
      const boundary = pending.indexOf('\n'); if (boundary < 0) break;
      const line = pending.slice(0, boundary).trim(); pending = pending.slice(boundary + 1);
      if (line) messages.push(JSON.parse(line) as Rpc);
    }
  });
  const running = runMcpStdioBridge({ input, output, userDataPath: root, readyTimeoutMs: discoveryTimeoutMs, pollIntervalMs: 10,
    fetch: async (url, init) => {
      const h = new Headers(init?.headers);
      headers.push({ method: init?.method ?? 'GET', session: h.get('mcp-session-id'), version: h.get('mcp-protocol-version') });
      return fetch(url, init);
    } });
  const request = async (method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    const id = ++sequence; input.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    await expect.poll(() => messages.some(message => message.id === id), { timeout: responseTimeoutMs, interval: 5 }).toBe(true);
    const response = messages.find(message => message.id === id)!;
    expect(response.error).toBeUndefined(); expect(response.result).toBeTruthy();
    return response.result!;
  };
  let closed = false;
  const wire: Wire = {
    actor: undefined as unknown as Actor, headers,
    call: async (name, args) => {
      const result = await request('tools/call', { name, arguments: args });
      const content = result.content as Array<{ text?: string }>;
      return JSON.parse(content.find(entry => typeof entry.text === 'string')!.text!) as Record<string, unknown>;
    },
    close: async () => { if (!closed) { closed = true; input.end(); } await running; },
  };
  wires.push(wire); // Failed initialization still owns cleanup.
  const initialized = await request('initialize', { protocolVersion: requested, capabilities: {}, clientInfo: { name: 'RC4 source regression', version: '1' } });
  expect(initialized.protocolVersion).toBe(expected);
  input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  wire.actor = (await wire.call('session_manage', { action: 'join', name: 'RC4 owner', color: '#4477cc' })).actor as Actor;
  expect(wire.actor.kind).toBe('agent');
  return wire;
}
function fixture(): IllustrationDocument {
  const document = createIllustrationDocument('RC4 lock fixture');
  const vector = Object.values(document.layers).find(layer => layer.type === 'vector')!;
  if (vector.type !== 'vector') throw new Error('Expected a vector layer');
  const time = nowIso();
  const base = (id: string) => ({
    id, name: id, revision: 0, createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id,
    visible: true, locked: false, opacity: 1, blendMode: 'normal' as const,
  });
  const shape = (id: string): ShapeObject => ({
    ...base(id), layerId: vector.id, transform: { ...IDENTITY_TRANSFORM }, type: 'shape',
    shape: 'rectangle', width: 12, height: 12, cornerRadius: 0, fill: { kind: 'solid', color: '#ff6b7a' },
    stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] },
  });
  document.objects['qa-other'] = shape('qa-other'); document.objects['qa-shape'] = shape('qa-shape');
  vector.objectIds = ['qa-other', 'qa-shape'];
  document.layers['qa-destination'] = { ...structuredClone(vector), id: 'qa-destination', name: 'Destination', objectIds: [] };
  document.layerIds.push('qa-destination');
  const sourceGroup: GroupObject = { ...base('qa-source-group'), layerId: vector.id, transform: { ...IDENTITY_TRANSFORM }, type: 'group', childIds: ['qa-shape'] };
  const destinationGroup: GroupObject = { ...base('qa-destination-group'), layerId: 'qa-destination', transform: { ...IDENTITY_TRANSFORM }, type: 'group', childIds: [] };
  document.objects[sourceGroup.id] = sourceGroup; document.objects[destinationGroup.id] = destinationGroup;
  vector.objectIds.push(sourceGroup.id); objectOrder(document, 'qa-destination').push(destinationGroup.id);
  return document;
}
function transaction(document: IllustrationDocument, actor: Actor, operations: CanvasOperation[]): CanvasTransaction {
  return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor,
    label: 'RC4 guarded structural edit', createdAt: nowIso(), operations, playback: { mode: 'instant', speed: 1 } };
}
function illustration(runtime: EngineRuntime, id: string): IllustrationDocument {
  const document = runtime.service.getDocument(id); if (document?.kind !== 'illustration') throw new Error('Expected illustration'); return document;
}
function objectOrder(document: IllustrationDocument, id: string): string[] {
  const layer = document.layers[id];
  if (layer?.type !== 'vector') throw new Error('Expected a vector layer');
  return layer.objectIds;
}

describe('RC4 formal findings repairs', { timeout: windows ? 120_000 : 30_000 }, () => {
  it('R401 refuses occupied MCP reorder atomically and preserves retry, duplicate and actor history semantics', async () => {
    const { runtime, root } = await start(), wire = await connect(root), document = fixture();
    runtime.service.addDocument(document);
    const before = illustration(runtime, document.id), layerId = before.objects['qa-shape'].layerId;
    const request = { documentId: before.id, clientOperationId: 'rc4-reorder', label: 'Guarded reorder',
      playback: { mode: 'instant', speed: 1 }, operations: [
        { kind: 'illustration.object.replace', object: { ...before.objects['qa-other'], name: 'Must remain unchanged' }, expectedRevision: 0 },
        { kind: 'illustration.object.move', objectId: 'qa-shape', layerId, index: 0, expectedRevision: 0 },
      ] };
    const held = runtime.service.acquireLock({ documentId: before.id, objectIds: ['qa-shape'] });
    expect(held.acquired).toBe(true);
    expect(runtime.service.getHumanOccupancy(before.id)).toMatchObject({ active: true, locks: [{ objectIds: ['qa-shape'] }] });
    const history = runtime.service.snapshot().agentHistories;
    expect((await wire.call('canvas_apply', request)).status).toBe('locked');
    expect(illustration(runtime, before.id)).toEqual(before); expect(runtime.service.snapshot().agentHistories).toEqual(history);
    runtime.service.releaseLock(held.lockId!);
    expect(runtime.service.getHumanOccupancy(before.id).active).toBe(false);
    expect((await wire.call('canvas_apply', request)).status).toBe('committed');
    const changed = illustration(runtime, before.id);
    expect(changed.revision).toBe(before.revision + 1); expect(objectOrder(changed, layerId)[0]).toBe('qa-shape');
    expect(changed.activity.at(-1)?.actor.id).toBe(wire.actor.id);
    const again = runtime.service.acquireLock({ documentId: before.id, objectIds: ['qa-shape'] });
    expect((await wire.call('canvas_apply', request)).status).toBe('duplicate');
    const committedHistory = runtime.service.snapshot().agentHistories;
    expect((await wire.call('history_manage', { action: 'undo', documentId: before.id })).status).toBe('locked');
    expect(illustration(runtime, before.id)).toEqual(changed);
    expect(runtime.service.snapshot().agentHistories).toEqual(committedHistory);
    runtime.service.releaseLock(again.lockId!);
    expect((await wire.call('canvas_apply', { ...request, clientOperationId: 'rc4-stale-reorder' })).status).toBe('conflict');
    expect((await wire.call('history_manage', { action: 'undo', documentId: before.id })).status).toBe('committed');
    expect(objectOrder(illustration(runtime, before.id), layerId)).toEqual(objectOrder(before, layerId));
    const redoLock = runtime.service.acquireLock({ documentId: before.id, objectIds: ['qa-shape'] });
    const undone = illustration(runtime, before.id);
    expect((await wire.call('history_manage', { action: 'redo', documentId: before.id })).status).toBe('locked');
    expect(illustration(runtime, before.id)).toEqual(undone);
    runtime.service.releaseLock(redoLock.lockId!);
    expect((await wire.call('history_manage', { action: 'redo', documentId: before.id })).status).toBe('committed');
  });

  it('R402 protects persistent and occupied structural owners and subtrees without blocking unrelated objects', async () => {
    const { runtime } = await start();
    const actor: Actor = { id: 'rc4-structural-agent', kind: 'agent', name: 'Structural agent', color: '#4477cc' };
    const scenarios = [
      'object', 'source-layer', 'destination-layer', 'source-group', 'destination-group', 'ancestor-layer',
      'occupied-source-group', 'occupied-destination-group', 'occupied-moved-subtree', 'persistent-moved-subtree',
    ];
    for (const scenario of scenarios) {
      const document = fixture(), source = document.objects['qa-shape'].layerId;
      let operation: CanvasOperation = { kind: 'illustration.object.move', objectId: 'qa-shape', layerId: 'qa-destination', parentGroupId: 'qa-destination-group', expectedRevision: 0 };
      if (scenario === 'object') document.objects['qa-shape'].locked = true;
      if (scenario === 'source-layer') document.layers[source].locked = true;
      if (scenario === 'destination-layer') document.layers['qa-destination'].locked = true;
      if (scenario === 'source-group') document.objects['qa-source-group'].locked = true;
      if (scenario === 'destination-group') document.objects['qa-destination-group'].locked = true;
      if (scenario === 'ancestor-layer') {
        const base = document.layers[source];
        const parent: IllustrationLayer = { id: 'qa-layer-group', revision: 0, name: 'Ancestor', createdAt: base.createdAt, updatedAt: base.updatedAt, createdBy: HUMAN_ACTOR.id,
          type: 'group', visible: true, locked: true, opacity: 1, blendMode: 'normal', childIds: [source] };
        document.layers[parent.id] = parent; document.layers[source].parentId = parent.id;
        document.layerIds = document.layerIds.map(id => id === source ? parent.id : id);
      }
      if (scenario.endsWith('moved-subtree')) {
        operation = { kind: 'illustration.object.move', objectId: 'qa-source-group', layerId: source, index: 0, expectedRevision: 0 };
        if (scenario.startsWith('persistent')) document.objects['qa-shape'].locked = true;
      }
      runtime.service.addDocument(document);
      const heldId = scenario === 'occupied-source-group' ? 'qa-source-group'
        : scenario === 'occupied-destination-group' ? 'qa-destination-group' : 'qa-shape';
      const held = scenario.startsWith('occupied') ? runtime.service.acquireLock({ documentId: document.id, objectIds: [heldId] }) : undefined;
      if (held) expect(runtime.service.getHumanOccupancy(document.id).active).toBe(true);
      const before = illustration(runtime, document.id), history = runtime.service.snapshot().agentHistories;
      expect((await runtime.service.apply(transaction(before, actor, [operation]))).status, scenario).toBe('locked');
      expect(illustration(runtime, document.id), scenario).toEqual(before);
      expect(runtime.service.snapshot().agentHistories, scenario).toEqual(history);
      if (held) runtime.service.releaseLock(held.lockId!);
    }
    const document = fixture(); runtime.service.addDocument(document);
    const held = runtime.service.acquireLock({ documentId: document.id, objectIds: ['qa-shape'] });
    const before = illustration(runtime, document.id), other = before.objects['qa-other'];
    expect((await runtime.service.apply(transaction(before, actor, [{ kind: 'illustration.object.replace', object: { ...other, name: 'Unrelated edit' }, expectedRevision: other.revision }]))).status).toBe('committed');
    const current = illustration(runtime, document.id), currentShape = current.objects['qa-shape'];
    expect((await runtime.service.apply(transaction(current, HUMAN_ACTOR, [{ kind: 'illustration.object.replace', object: { ...currentShape, name: 'Human priority' }, expectedRevision: currentShape.revision }]))).status).toBe('committed');
    runtime.service.releaseLock(held.lockId!);
  });

  it('R403 binds older and current stdio lifetime, HTTP requests and cleanup to actual SDK negotiation', async () => {
    const { runtime, root } = await start();
    const old = await connect(root, '2025-03-26'), current = await connect(root, LATEST_PROTOCOL_VERSION);
    expect(old.actor.id).not.toBe(current.actor.id);
    for (const [wire, version] of [[old, '2025-03-26'], [current, LATEST_PROTOCOL_VERSION]] as const) {
      expect((await wire.call('document_manage', { action: 'list' })).documents).toBeDefined();
      const session = wire.headers.find(record => record.method === 'GET' && record.session)?.session;
      expect(session).toBeTruthy();
      const connection = runtime.mcpHost.connection();
      for (const invalid of [undefined, '1900-01-01', version === '2025-03-26' ? LATEST_PROTOCOL_VERSION : '2025-03-26']) {
        const h: Record<string, string> = { authorization: 'Bearer ' + connection.token, 'mcp-session-id': session!, accept: 'application/json, text/event-stream', 'content-type': 'application/json' };
        if (invalid !== undefined) h['mcp-protocol-version'] = invalid;
        const response = await fetch(connection.url!, { method: 'POST', headers: h, body: JSON.stringify({ jsonrpc: '2.0', id: 'bad-version', method: 'ping' }) });
        expect(response.status).toBe(400); expect(await response.json()).toMatchObject({ error: 'unsupported_protocol_version', protocolVersion: version });
      }
      const unauthorized = await fetch(connection.url!, { method: 'GET', headers: { authorization: 'Bearer invalid', 'mcp-session-id': session!, 'mcp-protocol-version': version } });
      expect(unauthorized.status).toBe(401); await unauthorized.text();
      await wire.close();
      const established = wire.headers.filter(record => record.session);
      expect(established.some(record => record.method === 'GET')).toBe(true);
      expect(established.some(record => record.method === 'DELETE')).toBe(true);
      expect(established.every(record => record.version === version)).toBe(true);
    }
    const fallback = await connect(root, '2099-01-01', LATEST_PROTOCOL_VERSION);
    await fallback.close();
    const sessions = (runtime.mcpHost as unknown as { sessions: Map<string, unknown> }).sessions;
    expect(sessions.size).toBe(0);
    const connection = runtime.mcpHost.connection();
    const invalid = await fetch(connection.url!, { method: 'POST', headers: { authorization: 'Bearer ' + connection.token, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'invalid-init', method: 'initialize', params: { protocolVersion: 123, capabilities: {}, clientInfo: { name: 'Invalid', version: '1' } } }) });
    await invalid.text(); expect(sessions.size).toBe(0);
  });

  it('R404 reconnects the older negotiated stdio client after engine restart without replaying mutations', async () => {
    const first = await start(), wire = await connect(first.root, '2025-03-26'), oldActor = wire.actor.id;
    const oldSession = wire.headers.find(record => record.session)?.session;
    await first.runtime.stop();
    const second = await start(first.root);
    const joined = await wire.call('session_manage', { action: 'join', name: 'Recovered older client', color: '#4477cc' });
    expect((joined.actor as Actor).id).not.toBe(oldActor);
    expect((await wire.call('document_manage', { action: 'list' })).documents).toBeDefined();
    const established = wire.headers.filter(record => record.session);
    expect(established.some(record => record.session !== oldSession)).toBe(true);
    expect(established.every(record => record.version === '2025-03-26')).toBe(true);
    await wire.close();
    expect((second.runtime.mcpHost as unknown as { sessions: Map<string, unknown> }).sessions.size).toBe(0);
  });

  it('R405 exposes one real atlas and collection conversion warning only to the owning terminal client', async () => {
    await verifyImportWarnings(true);
  });

  it('R406 retains metadata-only absence and filters arbitrary private import warnings', async () => {
    await verifyImportWarnings(false);
  });
});

async function verifyImportWarnings(artwork: boolean): Promise<void> {
  // The Node maintainer adapter performs the real importer and persisted native
  // report, using main.ts's job-result shape; packaged execution is a separate gate.
  const { runtime, root } = await start(undefined, async (engine, job) => {
    try {
      const request = (job.result as { request: { path: string } }).request;
      const imported = await importDocument(request.path);
      engine.service.addDocuments(imported.documents);
      const report = await engine.interchangeReports.record({ kind: 'import', status: 'completed', actor: job.actor,
        documentIds: imported.documents.map(document => document.id), documentNames: imported.documents.map(document => document.name),
        format: 'json', sourcePaths: [request.path], destinationPaths: [], warnings: imported.warnings, rasterized: [] });
      engine.service.upsertJob({ ...job, status: 'completed', progress: 1, updatedAt: nowIso(), message: 'Completed import.',
        result: { imported: imported.documents.map(document => document.id), warnings: imported.warnings, reportId: report.id } });
    } catch (error) {
      engine.service.upsertJob({ ...job, status: 'failed', updatedAt: nowIso(), error: { code: 'import_failed', message: error instanceof Error ? error.message : String(error), retryable: false } });
    }
  });
  await runtime.mcpHost.grantLaunchFolderTrust([root]);
  const owner = await connect(root), other = await connect(root);
  const canvas = createCanvas(2, 1), context = canvas.getContext('2d');
  context.fillStyle = '#1379a7'; context.fillRect(0, 0, 1, 1); context.fillStyle = '#bd4391'; context.fillRect(1, 0, 1, 1);
  const bytes = canvas.toBuffer('image/png'), digest = createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(root, 'art.png'), bytes, { flag: 'wx' });
  const tilesets = artwork ? [
    { firstgid: 1, name: 'Atlas', tilewidth: 1, tileheight: 1, tilecount: 2, columns: 2, image: 'art.png', imagewidth: 2, imageheight: 1 },
    { firstgid: 1, name: 'Collection', tilewidth: 2, tileheight: 1, tilecount: 2, columns: 0,
      tiles: [{ id: 0, image: 'art.png', imagewidth: 2, imageheight: 1 }, { id: 4, image: 'art.png', imagewidth: 2, imageheight: 1 }] },
  ] : [{ firstgid: 1, name: 'Metadata', tilewidth: 1, tileheight: 1, tilecount: 1, columns: 1 }];
  for (const [index, tileset] of tilesets.entries()) {
    const path = join(root, 'import-' + index + '.json');
    await writeFile(path, JSON.stringify({ type: 'map', orientation: 'orthogonal', width: 1, height: 1, tilewidth: 1, tileheight: 1,
      tilesets: [tileset], layers: [{ id: 1, type: 'tilelayer', name: 'Ground', width: 1, height: 1, data: [1] }] }), { flag: 'wx' });
    const started = await owner.call('asset_import', { path });
    // Studio waits for a fast job. Both the initial response and later queries must be owner-scoped.
    expect(started.status).toBe('completed'); expect(typeof started.jobId).toBe('string');
    expect(started.warnings).toEqual(artwork ? [WARNING] : []);
    expect(JSON.stringify(started)).not.toContain(path);
    expect(started).not.toHaveProperty('result'); expect(started).not.toHaveProperty('reportId');
    const jobId = String(started.jobId);
    const terminal = await owner.call('job_manage', { action: 'wait', jobId, timeoutMs: 5_000 });
    expect(terminal.status).toBe('completed'); expect(terminal.warnings).toEqual(artwork ? [WARNING] : []);
    const actualJob = runtime.service.getJob(jobId)!;
    const raw = actualJob.result as { imported: string[]; warnings: string[]; reportId: string };
    expect(raw.warnings).toEqual(artwork ? [WARNING] : []);
    const report = await runtime.interchangeReports.get(raw.reportId);
    expect(report?.warnings).toEqual(artwork ? [WARNING] : []);
    expect((await readFile(path)).length).toBeGreaterThan(0);
    if (artwork) {
      const document = runtime.service.getDocument(raw.imported[0])!;
      expect(Object.values(document.assets).some(asset => asset.sha256 === digest && asset.data === bytes.toString('base64'))).toBe(true);
    }
    expect(JSON.stringify(terminal)).not.toContain(path);
    expect(terminal).not.toHaveProperty('result'); expect(terminal).not.toHaveProperty('reportId');
    expect((await owner.call('job_manage', { action: 'inspect', jobId })).warnings).toEqual(artwork ? [WARNING] : []);
    expect((await other.call('job_manage', { action: 'wait', jobId, timeoutMs: 0 })).error).toBe('job_not_found');
    const otherJobs = (await other.call('job_manage', { action: 'list' })).jobs as Array<{ id: string }>;
    expect(otherJobs.some(job => job.id === jobId)).toBe(false);
    const jobs = (await owner.call('job_manage', { action: 'list' })).jobs as Array<{ id: string; warnings?: string[] }>;
    expect(jobs.find(job => job.id === jobId)?.warnings).toEqual(artwork ? [WARNING] : []);
    runtime.service.upsertJob({ ...actualJob, result: { ...raw, warnings: [WARNING, WARNING, '/private/do-not-disclose', { secret: 'private' }] } });
    const sanitized = await owner.call('job_manage', { action: 'inspect', jobId });
    expect(sanitized.warnings).toEqual([WARNING]); expect(JSON.stringify(sanitized)).not.toContain('do-not-disclose');
    expect((await runtime.interchangeReports.get(raw.reportId))?.warnings).toEqual(artwork ? [WARNING] : []);
  }
}
