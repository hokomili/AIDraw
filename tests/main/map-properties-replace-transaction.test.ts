import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { TransactionTraceStore } from '@main/trace-store';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';
import { mapOf, mapPropertyFixture } from '../support/map-property-fixture';

const AGENT = { id: 'map-property-agent', name: 'Map property agent', kind: 'agent' as const, color: '#123456' };
function tx(document: PixelDocument, operations: CanvasOperation[], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Map custom properties', createdAt: nowIso(), operations }; }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-map-properties-service-')); const journalPath = join(root, 'journal'); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(journalPath), 'test', traces); service.addDocument(document);
  return { root, journalPath, traces, service, close: async () => { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
}

describe('compact map custom property service', () => {
  it.each(['set', 'delete'] as const)('preserves exact large-map %s content through actor history, traces, native files and both recovery forms', async action => {
    const f = mapPropertyFixture(true); if (action === 'delete') delete f.operation.properties.speed; const original = structuredClone(f.document); expect(Buffer.byteLength(JSON.stringify(f.map))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES); const c = await context(f.document);
    try {
      const request = tx(f.document, [f.operation], AGENT); const intent = structuredClone(request); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(2000); expect((await c.service.apply(request)).status).toBe('committed'); const changed = mapOf(c.service.getDocument(f.document.id));
      expect(changed).toEqual({ ...f.map, properties: f.operation.properties, revision: f.map.revision + 1, updatedAt: changed.updatedAt }); expect(Object.keys(changed.properties)).toEqual(Object.keys(f.operation.properties)); expect(Object.hasOwn(changed.properties, '__proto__')).toBe(true);
      expect((await c.service.apply(request)).status).toBe('duplicate'); expect((await c.service.undo(f.document.id, AGENT)).status).toBe('committed'); const undone = mapOf(c.service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.map, revision: f.map.revision + 2, updatedAt: undone.updatedAt });
      expect((await c.service.redo(f.document.id, AGENT)).status).toBe('committed'); const latest = c.service.getDocument(f.document.id)! as PixelDocument; expect(mapOf(latest)).toEqual({ ...changed, revision: f.map.revision + 3, updatedAt: mapOf(latest).updatedAt });
      for (const asset of [f.source, f.tileset, f.unrelated]) expect(latest.pixelAssets[asset.id]).toEqual(asset); expect(latest.assetIds).toEqual(f.document.assetIds); expect(request).toEqual(intent); expect(f.document).toEqual(original);
      await c.service.flushRecovery(); const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.tilemap.properties.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
      const replayed = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(f.document.id)! as PixelDocument;
      expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...latest.pixelAssets, [f.map.id]: { ...mapOf(latest), updatedAt: mapOf(replay).updatedAt } } });
      const native = await writeNativeDocument(join(c.root, 'properties.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
      await c.service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await c.close(); }
  });

  it.each(['map', 'tile-layer', 'object-layer', 'group', 'map-region', 'unrelated-asset', 'unrelated-region'] as const)('handles human %s locks without failed-admission history or dedupe', async scope => {
    const f = mapPropertyFixture(); const c = await context(f.document);
    try {
      const id = scope === 'map' ? f.map.id : scope === 'tile-layer' ? f.layer.id : scope === 'object-layer' ? f.objects.id : scope === 'group' ? f.group.id : f.unrelated.id;
      const unrelated = scope.startsWith('unrelated'); const lock = c.service.acquireLock(scope.endsWith('region') ? { documentId: f.document.id, region: { kind: 'pixel', assetId: unrelated ? f.unrelated.id : f.map.id, x: 100, y: 100, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [id] }); expect(lock.acquired).toBe(true);
      const request = tx(f.document, [f.operation], AGENT); const before = c.service.getDocument(f.document.id);
      if (!unrelated) { expect((await c.service.apply(request)).status).toBe('locked'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await c.service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' }); c.service.releaseLock(lock.lockId!); }
      expect((await c.service.apply(request)).status).toBe('committed'); expect((await c.service.apply(request)).status).toBe('duplicate'); if (unrelated) c.service.releaseLock(lock.lockId!);
    } finally { await c.close(); }
  });

  it.each(['properties', 'tile-artwork', 'layer-metadata', 'map-objects', 'full-map', 'unrelated-asset'] as const)('retains asset-wide actor history after later %s', async target => {
    const f = mapPropertyFixture(); const c = await context(f.document);
    try {
      expect((await c.service.apply(tx(f.document, [f.operation], AGENT))).status).toBe('committed'); const current = mapOf(c.service.getDocument(f.document.id)); let operation: CanvasOperation;
      if (target === 'properties') operation = { ...f.operation, properties: { later: true }, expectedRevision: current.revision };
      else if (target === 'tile-artwork') operation = { kind: 'pixel.tilemap.set', mapId: current.id, layerId: f.layer.id, changes: [{ x: 0, y: 0, gid: 1 }], expectedRevision: current.layers[f.layer.id].revision };
      else if (target === 'layer-metadata') operation = { kind: 'pixel.layer.metadata.replace', assetId: current.id, layerId: f.layer.id, changes: { name: 'Later layer' }, expectedRevision: current.revision };
      else if (target === 'map-objects') operation = { kind: 'pixel.tilemap.objects.replace', mapId: current.id, layerId: f.objects.id, objects: [], expectedRevision: current.revision };
      else if (target === 'full-map') operation = { kind: 'pixel.asset.replace', asset: { ...current, name: 'Later map' }, expectedRevision: current.revision };
      else operation = { kind: 'pixel.layer.metadata.replace', assetId: f.unrelated.id, layerId: f.unrelated.layerIds[0], changes: { name: 'Later other sprite' }, expectedRevision: f.unrelated.revision };
      expect((await c.service.apply(tx(f.document, [operation]))).status).toBe('committed'); const before = c.service.getDocument(f.document.id)! as PixelDocument; expect((await c.service.undo(f.document.id, AGENT)).status).toBe(target === 'unrelated-asset' ? 'committed' : 'conflict');
      if (target !== 'unrelated-asset') expect(c.service.getDocument(f.document.id)).toEqual(before); else { expect(mapOf(c.service.getDocument(f.document.id)).properties).toEqual(f.map.properties); expect((c.service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.unrelated.id]).toEqual(before.pixelAssets[f.unrelated.id]); }
    } finally { await c.close(); }
  });

  it('retains document/map revision intent, permits human own-lock metadata edits and rejects stale artwork-era properties', async () => {
    const f = mapPropertyFixture(); const c = await context(f.document);
    try {
      const lock = c.service.acquireLock({ documentId: f.document.id, objectIds: [f.map.id, f.layer.id] }); expect(lock.acquired).toBe(true); expect((await c.service.apply(tx(f.document, [{ kind: 'document.rename', name: 'Later document' }]))).status).toBe('committed'); const before = c.service.getDocument(f.document.id);
      const old = { ...tx(f.document, [f.operation]), expectedDocumentRevision: f.document.revision }; expect((await c.service.apply(old)).status).toBe('conflict'); expect(c.service.getDocument(f.document.id)).toEqual(before);
      expect((await c.service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); c.service.releaseLock(lock.lockId!); const current = mapOf(c.service.getDocument(f.document.id)); const retained = tx(f.document, [{ ...f.operation, properties: { retained: true }, expectedRevision: current.revision }], AGENT);
      expect((await c.service.apply(tx(f.document, [{ kind: 'pixel.tilemap.set', mapId: current.id, layerId: f.layer.id, changes: [{ x: 1, y: 1, gid: 1 }], expectedRevision: current.layers[f.layer.id].revision }]))).status).toBe('committed'); const painted = c.service.getDocument(f.document.id);
      expect((await c.service.apply(retained)).status).toBe('conflict'); expect(c.service.getDocument(f.document.id)).toEqual(painted); expect(c.service.getCommittedOperationResult(f.document.id, retained.clientOperationId)).toBeUndefined();
    } finally { await c.close(); }
  });

  it('refuses invalid mixed property input atomically and permits corrected intent under the unreserved key', async () => {
    const f = mapPropertyFixture(); const c = await context(f.document);
    try {
      const invalid = { ...f.operation, properties: { nested: {} } } as unknown as CanvasOperation; const request = tx(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, invalid], AGENT); const before = c.service.getDocument(f.document.id);
      expect((await c.service.apply(request)).status).toBe('conflict'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await c.service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' });
      const corrected = { ...request, operations: [{ kind: 'document.rename' as const, name: 'Committed mixed intent' }, f.operation] }; expect((await c.service.apply(corrected)).status).toBe('committed'); expect((await c.service.apply(corrected)).status).toBe('duplicate'); expect(c.service.getDocument(f.document.id)?.name).toBe('Committed mixed intent'); expect(mapOf(c.service.getDocument(f.document.id)).properties).toEqual(f.operation.properties);
    } finally { await c.close(); }
  });

  it('retains the request limit for large addressed property values', async () => {
    const f = mapPropertyFixture(); const c = await context(f.document);
    try { const request = tx(f.document, [{ ...f.operation, properties: { huge: 'x'.repeat(MAX_TRANSACTION_SERIALIZED_BYTES) } }], AGENT); const before = c.service.getDocument(f.document.id); expect((await c.service.apply(request)).status).toBe('busy'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });

  it('restores an oversized strict prior property inverse with journal durability and the existing trace advisory', async () => {
    const f = mapPropertyFixture(); f.map.properties.huge = 'x'.repeat(MAX_TRANSACTION_SERIALIZED_BYTES); const c = await context(f.document); const errors: unknown[] = []; c.service.on('trace-error', error => errors.push(error));
    try {
      expect((await c.service.apply(tx(f.document, [f.operation], AGENT))).status).toBe('committed'); expect((await c.service.undo(f.document.id, AGENT)).status).toBe('committed'); const latest = c.service.getDocument(f.document.id)!; expect(mapOf(latest).properties).toEqual(f.map.properties); expect(errors).toHaveLength(1); expect(String(errors[0])).toMatch(/invalid entry/); expect((await c.traces.list(f.document.id)).map(entry => entry.outcome)).toEqual(['committed']);
      await c.service.flushRecovery(); const recovered = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await recovered.recover()).toBe(1); expect(mapOf(recovered.getDocument(f.document.id)).properties).toEqual(f.map.properties); expect(recovered.getDocument(f.document.id)?.revision).toBe(latest.revision);
    } finally { await c.close(); }
  });
});
