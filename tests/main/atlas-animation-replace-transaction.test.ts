import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelTilemap, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { TransactionTraceStore } from '@main/trace-store';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';
import { atlasAnimationFixture, atlasOf } from '../support/atlas-animation-fixture';

const AGENT = { id: 'atlas-animation-agent', name: 'Atlas animation agent', kind: 'agent' as const, color: '#123456' };
function fixture(large = false) { const f = atlasAnimationFixture(large); return { ...f, operation: { kind: 'pixel.tileset.animation.replace' as const, tilesetId: f.tileset.id, tileId: 0, animation: [{ tileId: 3, durationMs: 250 }], expectedRevision: f.tileset.revision } }; }
function tx(document: PixelDocument, operations: CanvasOperation[], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Atlas animation', createdAt: nowIso(), operations }; }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-animation-service-')); const journalPath = join(root, 'journal'); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(journalPath), 'test', traces); service.addDocument(document);
  return { root, journalPath, traces, service, close: async () => { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
}

describe('compact atlas animation service', () => {
  it('preserves large-atlas metadata, artwork, compact history, archive traces and both recovery forms', async () => {
    const f = fixture(true); const map = createPixelTilemap('Attached animation map'); map.tilesetIds = [f.tileset.id]; const data = Buffer.alloc(4096); data.writeUInt32LE(f.tileset.firstGid); map.layers[map.layerIds[0]].chunks!['0,0'] = { x: 0, y: 0, width: 32, height: 32, data: data.toString('base64') }; f.document.pixelAssets[map.id] = map; f.document.assetIds.push(map.id); const original = structuredClone(f.document); expect(Buffer.byteLength(JSON.stringify(f.tileset))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES); const c = await context(f.document);
    try {
      const request = tx(f.document, [f.operation], AGENT); const intent = structuredClone(request); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(2000); expect((await c.service.apply(request)).status).toBe('committed'); const changed = atlasOf(c.service.getDocument(f.document.id)); expect(changed).toEqual({ ...f.tileset, tiles: { ...f.tileset.tiles, 0: { ...f.tileset.tiles[0], animation: f.operation.animation } }, revision: f.tileset.revision + 1, updatedAt: changed.updatedAt });
      expect((await c.service.apply(request)).status).toBe('duplicate'); expect((await c.service.undo(f.document.id, AGENT)).status).toBe('committed'); const undone = atlasOf(c.service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: f.tileset.revision + 2, updatedAt: undone.updatedAt }); expect((await c.service.redo(f.document.id, AGENT)).status).toBe('committed'); const latest = c.service.getDocument(f.document.id)! as PixelDocument; expect(atlasOf(latest)).toEqual({ ...changed, revision: f.tileset.revision + 3, updatedAt: atlasOf(latest).updatedAt }); for (const asset of [f.source, f.unrelated, map]) expect(latest.pixelAssets[asset.id]).toEqual(asset); expect(request).toEqual(intent); expect(f.document).toEqual(original);
      await c.service.flushRecovery(); const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.tileset.animation.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true);
      const replayed = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(f.document.id)! as PixelDocument; expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...latest.pixelAssets, [f.tileset.id]: { ...atlasOf(latest), updatedAt: atlasOf(replay).updatedAt } } });
      const native = await writeNativeDocument(join(c.root, 'animation.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]); await c.service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await c.close(); }
  });

  it.each(['atlas', 'atlas-region', 'source-sprite', 'source-region', 'unrelated-asset', 'unrelated-region'] as const)('respects human %s lock admission and exact retry without failed history or dedupe', async scope => {
    const f = fixture(); const c = await context(f.document);
    try {
      const blocked = scope.startsWith('atlas'); const id = blocked ? f.tileset.id : scope.startsWith('source') ? f.source.id : f.unrelated.id; const lock = c.service.acquireLock(scope.endsWith('region') ? { documentId: f.document.id, region: { kind: 'pixel', assetId: id, x: 500, y: 500, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [id] }); expect(lock.acquired).toBe(true); const request = tx(f.document, [f.operation], AGENT); const before = c.service.getDocument(f.document.id);
      if (blocked) { expect((await c.service.apply(request)).status).toBe('locked'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await c.service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' }); c.service.releaseLock(lock.lockId!); } expect((await c.service.apply(request)).status).toBe('committed'); expect((await c.service.apply(request)).status).toBe('duplicate'); if (!blocked) c.service.releaseLock(lock.lockId!);
    } finally { await c.close(); }
  });

  it.each(['sibling-animation', 'properties', 'probability', 'collisions', 'full-atlas', 'unrelated-asset'] as const)('keeps actor history asset-wide after later %s', async target => {
    const f = fixture(); const c = await context(f.document);
    try {
      expect((await c.service.apply(tx(f.document, [f.operation], AGENT))).status).toBe('committed'); const current = atlasOf(c.service.getDocument(f.document.id)); const asset = structuredClone(current); let operation: CanvasOperation;
      if (target === 'sibling-animation') operation = { ...f.operation, tileId: 1, animation: [{ tileId: 2, durationMs: 200 }], expectedRevision: current.revision };
      else if (target === 'unrelated-asset') operation = { kind: 'pixel.layer.metadata.replace', assetId: f.unrelated.id, layerId: f.unrelated.layerIds[0], changes: { name: 'Later other sprite' }, expectedRevision: f.unrelated.revision };
      else { if (target === 'properties') asset.tiles[1].properties.later = true; if (target === 'probability') asset.tiles[1].probability = 0.25; if (target === 'collisions') asset.tiles[1].collisions = [{ id: 'later-box', type: 'rectangle', x: 0, y: 0, width: 1, height: 1, properties: {} }]; if (target === 'full-atlas') asset.name = 'Later atlas'; operation = { kind: 'pixel.asset.replace', asset, expectedRevision: current.revision }; }
      expect((await c.service.apply(tx(f.document, [operation]))).status).toBe('committed'); const before = c.service.getDocument(f.document.id)! as PixelDocument; expect((await c.service.undo(f.document.id, AGENT)).status).toBe(target === 'unrelated-asset' ? 'committed' : 'conflict'); if (target !== 'unrelated-asset') expect(c.service.getDocument(f.document.id)).toEqual(before); else { const restored = atlasOf(c.service.getDocument(f.document.id)); expect(restored).toEqual({ ...f.tileset, revision: restored.revision, updatedAt: restored.updatedAt }); expect((c.service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.unrelated.id]).toEqual(before.pixelAssets[f.unrelated.id]); }
    } finally { await c.close(); }
  });

  it('retains native document/tileset guards and permits human metadata edits under their own atlas lock', async () => {
    const f = fixture(); const c = await context(f.document);
    try {
      const lock = c.service.acquireLock({ documentId: f.document.id, objectIds: [f.tileset.id] }); expect(lock.acquired).toBe(true); expect((await c.service.apply(tx(f.document, [{ kind: 'document.rename', name: 'Later document' }]))).status).toBe('committed'); const before = c.service.getDocument(f.document.id); expect((await c.service.apply({ ...tx(f.document, [f.operation]), expectedDocumentRevision: f.document.revision })).status).toBe('conflict'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect((await c.service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); c.service.releaseLock(lock.lockId!);
      const current = atlasOf(c.service.getDocument(f.document.id)); const retained = tx(f.document, [{ ...f.operation, expectedRevision: current.revision }], AGENT); expect((await c.service.apply(tx(f.document, [{ ...f.operation, tileId: 1, expectedRevision: current.revision }]))).status).toBe('committed'); const later = c.service.getDocument(f.document.id); expect((await c.service.apply(retained)).status).toBe('conflict'); expect(c.service.getDocument(f.document.id)).toEqual(later); expect(c.service.getCommittedOperationResult(f.document.id, retained.clientOperationId)).toBeUndefined();
    } finally { await c.close(); }
  });

  it('orders same-atlas tile guards, rolls back stale mixtures and rebases both Undo/Redo operations', async () => {
    const f = fixture(); const c = await context(f.document);
    try {
      const sibling = { ...f.operation, tileId: 1, animation: [{ tileId: 2, durationMs: 200 }] }; const request = tx(f.document, [f.operation, sibling], AGENT); const before = c.service.getDocument(f.document.id); expect((await c.service.apply(request)).status).toBe('conflict'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await c.service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' });
      expect((await c.service.apply({ ...request, operations: [f.operation, { ...sibling, expectedRevision: f.tileset.revision + 1 }] })).status).toBe('committed'); const changed = atlasOf(c.service.getDocument(f.document.id)); expect(changed.tiles[0].animation).toEqual(f.operation.animation); expect(changed.tiles[1].animation).toEqual(sibling.animation); expect(changed.revision).toBe(f.tileset.revision + 2); expect((await c.service.undo(f.document.id, AGENT)).status).toBe('committed'); const undone = atlasOf(c.service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: f.tileset.revision + 4, updatedAt: undone.updatedAt }); expect((await c.service.redo(f.document.id, AGENT)).status).toBe('committed'); const redone = atlasOf(c.service.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: f.tileset.revision + 6, updatedAt: redone.updatedAt });
    } finally { await c.close(); }
  });

  it('retains the request limit for a large addressed animation array without state, trace or dedupe effects', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const request = tx(f.document, [{ ...f.operation, animation: Array<{ tileId: number; durationMs: number }>(100_000).fill({ tileId: 0, durationMs: 100 }) }], AGENT); expect(Buffer.byteLength(JSON.stringify(request))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES); const before = c.service.getDocument(f.document.id); expect((await c.service.apply(request)).status).toBe('busy'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });

  it('restores an oversized strict prior animation with journal durability and the existing trace advisory', async () => {
    const f = fixture(); f.tileset.tiles[0].animation = Array<{ tileId: number; durationMs: number }>(100_000).fill({ tileId: 0, durationMs: 100 }); const c = await context(f.document); const errors: unknown[] = []; c.service.on('trace-error', error => errors.push(error));
    try {
      expect((await c.service.apply(tx(f.document, [f.operation], AGENT))).status).toBe('committed'); expect((await c.service.undo(f.document.id, AGENT)).status).toBe('committed'); const latest = c.service.getDocument(f.document.id)!; expect(atlasOf(latest).tiles[0].animation).toEqual(f.tileset.tiles[0].animation); expect(errors).toHaveLength(1); expect(String(errors[0])).toMatch(/invalid entry/); expect((await c.traces.list(f.document.id)).map(entry => entry.outcome)).toEqual(['committed']);
      await c.service.flushRecovery(); const recovered = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await recovered.recover()).toBe(1); expect(atlasOf(recovered.getDocument(f.document.id)).tiles[0].animation).toEqual(f.tileset.tiles[0].animation); expect(recovered.getDocument(f.document.id)?.revision).toBe(latest.revision);
    } finally { await c.close(); }
  });
});
