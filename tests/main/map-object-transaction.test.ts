import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, createPixelTileset, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { TransactionTraceStore } from '@main/trace-store';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

const AGENT = { id: 'object-agent', kind: 'agent' as const, name: 'Object agent', color: '#123456' };
function fixture(large = false) {
  const document = createPixelDocument('tilemap'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const tile = map.layers[map.layerIds[0]];
  const shape = { id: 'shape', type: 'rectangle' as const, x: 1, y: 2, width: 3, height: 4, properties: { name: '入口', enabled: false, n: 0 } };
  const layer = { ...structuredClone(tile), id: 'objects', type: 'object' as const, parentId: 'group', objects: [shape] }; delete layer.chunks;
  const group = { ...structuredClone(tile), id: 'group', type: 'group' as const, childIds: [layer.id] }; delete group.chunks;
  map.layers[layer.id] = layer; map.layers[group.id] = group; map.layerIds.push(group.id);
  const source = createPixelSprite('Source', 16, 16); const tileset = createPixelTileset('Tiles', source.id, 16, 16, 1, 1); document.assetIds.push(source.id, tileset.id); document.pixelAssets[source.id] = source; document.pixelAssets[tileset.id] = tileset; map.tilesetIds = [tileset.id];
  if (large) { map.width = 704; map.height = 704; const bytes = Buffer.alloc(4096); for (let i = 0; i < 1024; i++) bytes.writeUInt32LE(1, i * 4); const data = bytes.toString('base64'); for (let y = 0; y < 22; y++) for (let x = 0; x < 22; x++) tile.chunks![`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  const operation = { kind: 'pixel.tilemap.objects.replace' as const, mapId: map.id, layerId: layer.id, objects: [{ ...shape, x: -24, properties: { name: 'changed', enabled: true, n: 3 } }], expectedRevision: map.revision };
  return { document, map, tile, layer, group, source, operation };
}
function tx(document: PixelDocument, operations: CanvasOperation[], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Replace map objects', createdAt: nowIso(), operations }; }
const mapOf = (document: unknown) => { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelTilemap; };

describe('compact map object service', () => {
  it('keeps large artwork exact through array-only traces, actor Undo/Redo, native files and both recovery forms', async () => {
    const f = fixture(true); expect(Buffer.byteLength(JSON.stringify(f.map))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    f.layer.objects[0].properties = JSON.parse('{"name":"入口","enabled":false,"n":0,"__proto__":"old","constructor":true,"  spaced  ":-2," ":"blank"}');
    f.operation.objects[0].properties = JSON.parse('{"name":"changed","enabled":true,"n":3,"__proto__":"new","constructor":false,"  spaced  ":0," ":"exact"}');
    const root = await mkdtemp(join(tmpdir(), 'aidraw-map-objects-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); const request = tx(f.document, [f.operation], AGENT);
      expect((await service.apply(request)).status).toBe('committed'); const changed = mapOf(service.getDocument(f.document.id));
      expect(changed).toEqual({ ...f.map, layers: { ...f.map.layers, [f.layer.id]: { ...f.layer, objects: f.operation.objects } }, revision: changed.revision, updatedAt: changed.updatedAt });
      expect(Object.hasOwn(changed.layers[f.layer.id].objects![0].properties, '__proto__')).toBe(true); expect(changed.layers[f.layer.id].objects![0].properties.__proto__).toBe('new');
      expect((await service.apply(request)).status).toBe('duplicate'); expect((await service.undo(f.document.id, AGENT)).status).toBe('committed'); const undone = mapOf(service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.map, revision: undone.revision, updatedAt: undone.updatedAt });
      expect((await service.redo(f.document.id, AGENT)).status).toBe('committed'); const latest = service.getDocument(f.document.id)!; expect(mapOf(latest)).toEqual({ ...changed, revision: mapOf(latest).revision, updatedAt: mapOf(latest).updatedAt });
      await service.flushRecovery(); const trace = await traces.list(f.document.id); expect(trace.map((entry) => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every((entry) => entry.transaction.operations.every((operation) => operation.kind === f.operation.kind))).toBe(true); expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
      const replayed = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(f.document.id)!;
      expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...(latest as PixelDocument).pixelAssets, [f.map.id]: { ...mapOf(latest), updatedAt: mapOf(replay).updatedAt } } });
      const native = await writeNativeDocument(join(root, 'objects.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
      await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
  it.each(['artwork', 'layer metadata', 'object records', 'unrelated asset'] as const)('keeps asset-wide structural history after later %s', async (target) => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-object-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); expect((await service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); const current = mapOf(service.getDocument(f.document.id)); let operation: CanvasOperation;
      if (target === 'artwork') operation = { kind: 'pixel.tilemap.set', mapId: current.id, layerId: f.tile.id, changes: [{ x: 0, y: 0, gid: 1 }], expectedRevision: current.layers[f.tile.id].revision };
      else if (target === 'layer metadata') operation = { kind: 'pixel.layer.metadata.replace', assetId: current.id, layerId: f.layer.id, changes: { name: 'Foreign edit' }, expectedRevision: current.revision };
      else if (target === 'object records') operation = { ...f.operation, objects: [], expectedRevision: current.revision };
      else operation = { kind: 'pixel.layer.metadata.replace', assetId: f.source.id, layerId: f.source.layerIds[0], changes: { name: 'Foreign edit' }, expectedRevision: f.source.revision };
      expect((await service.apply(tx(f.document, [operation], AGENT))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
      expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe(target === 'unrelated asset' ? 'committed' : 'conflict');
      if (target === 'unrelated asset') { expect(mapOf(service.getDocument(f.document.id)).layers).toEqual(f.map.layers); expect((service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.source.id]).toEqual((before as PixelDocument).pixelAssets[f.source.id]); }
      else expect(service.getDocument(f.document.id)).toEqual(before);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
  it.each(['asset', 'object layer', 'other layer', 'group', 'region', 'unrelated asset'] as const)('agent admission respects the human %s lock atomically and permits an exact retry after release', async (scope) => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-object-lock-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); const request = tx(f.document, [{ kind: 'document.rename', name: 'Atomic edit' }, f.operation], AGENT);
      const id = scope === 'asset' ? f.map.id : scope === 'object layer' ? f.layer.id : scope === 'other layer' ? f.tile.id : scope === 'group' ? f.group.id : f.source.id;
      const lock = service.acquireLock(scope === 'region' ? { documentId: f.document.id, region: { kind: 'tile', assetId: f.map.id, x: 0, y: 0, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [id] }); const before = service.getDocument(f.document.id)!; const traceBefore = await traces.list(f.document.id);
      const run = () => service.apply(request);
      if (scope !== 'unrelated asset') { expect((await run()).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before); expect(await traces.list(f.document.id)).toEqual(traceBefore); expect(service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' }); service.releaseLock(lock.lockId!); }
      expect((await run()).status).toBe('committed'); expect((await service.apply(request)).status).toBe('duplicate'); if (scope === 'unrelated asset') service.releaseLock(lock.lockId!);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
  it('honors the extra document revision guard and permits human edits under their own lock', async () => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-object-revision-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); const lock = service.acquireLock({ documentId: f.document.id, objectIds: [f.map.id, f.layer.id] }); expect((await service.apply(tx(f.document, [{ kind: 'document.rename', name: 'Newer' }]))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
      expect((await service.apply({ ...tx(f.document, [f.operation]), expectedDocumentRevision: f.document.revision })).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before);
      expect((await service.apply({ ...tx(f.document, [f.operation]), expectedDocumentRevision: before.revision })).status).toBe('committed'); service.releaseLock(lock.lockId!);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
  it.each(['absent array', 'legacy record', 'duplicate IDs', 'large legacy'] as const)('refuses a non-restorable %s prior array before mutation or retry reservation', async (condition) => {
    const f = fixture(condition === 'large legacy');
    if (condition === 'absent array') delete (f.layer as any).objects;
    else if (condition === 'duplicate IDs') f.layer.objects.push(structuredClone(f.layer.objects[0]));
    else (f.layer.objects[0] as any).legacy = { exact: true };
    const root = await mkdtemp(join(tmpdir(), 'aidraw-object-prior-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try { service.addDocument(f.document); const before = service.getDocument(f.document.id); const request = tx(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, { ...f.operation, objects: [] }]); expect((await service.apply(request)).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before); expect(service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await traces.list(f.document.id)).toEqual([]); }
    finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
