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
import { atlasOf } from '../support/atlas-animation-fixture';
import { atlasWangFixture } from '../support/atlas-wang-fixture';

const AGENT = { id: 'atlas-wang-agent', name: 'Atlas Wang agent', kind: 'agent' as const, color: '#123456' };
function fixture(large = false) { const f = atlasWangFixture(large); const wangSets = structuredClone(f.tileset.wangSets); wangSets[0].name = 'Meadow'; wangSets[0].colors[0].probability = 0.25; return { ...f, operation: { kind: 'pixel.tileset.wang.replace' as const, tilesetId: f.tileset.id, wangSets, expectedRevision: f.tileset.revision } }; }
function tx(document: PixelDocument, operations: CanvasOperation[], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Atlas Wang metadata', createdAt: nowIso(), operations }; }
async function context(document: PixelDocument) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-atlas-wang-service-')); const journalPath = join(root, 'journal'); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(journalPath), 'test', traces); service.addDocument(document);
  return { root, journalPath, traces, service, close: async () => { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); } };
}

describe('compact atlas Wang metadata service', () => {
  it('preserves large-atlas animation/artwork, attached maps, compact history, archive traces and journal recovery', async () => {
    const f = fixture(true); const map = createPixelTilemap('Attached metadata map'); map.tilesetIds = [f.tileset.id]; const data = Buffer.alloc(4096); data.writeUInt32LE(f.tileset.firstGid); map.layers[map.layerIds[0]].chunks!['0,0'] = { x: 0, y: 0, width: 32, height: 32, data: data.toString('base64') }; f.document.pixelAssets[map.id] = map; f.document.assetIds.push(map.id); const original = structuredClone(f.document); const c = await context(f.document);
    try {
      const request = tx(f.document, [f.operation], AGENT); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(2000); expect((await c.service.apply(request)).status).toBe('committed'); const changed = atlasOf(c.service.getDocument(f.document.id)); expect(changed).toEqual({ ...f.tileset, wangSets: f.operation.wangSets, revision: f.tileset.revision + 1, updatedAt: changed.updatedAt }); expect((await c.service.apply(request)).status).toBe('duplicate'); expect((await c.service.undo(f.document.id, AGENT)).status).toBe('committed'); const undone = atlasOf(c.service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: f.tileset.revision + 2, updatedAt: undone.updatedAt }); expect((await c.service.redo(f.document.id, AGENT)).status).toBe('committed'); const latest = c.service.getDocument(f.document.id)! as PixelDocument; expect(atlasOf(latest)).toEqual({ ...changed, revision: f.tileset.revision + 3, updatedAt: atlasOf(latest).updatedAt }); for (const asset of [f.source, f.unrelated, map]) expect(latest.pixelAssets[asset.id]).toEqual(asset); expect(f.document).toEqual(original);
      await c.service.flushRecovery(); const trace = await c.traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']); expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.tileset.wang.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2000)).toBe(true); const replayed = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(f.document.id)! as PixelDocument; expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...latest.pixelAssets, [f.tileset.id]: { ...atlasOf(latest), updatedAt: atlasOf(replay).updatedAt } } });
      const path = await writeNativeDocument(join(c.root, 'metadata.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(path); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: path }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]); await c.service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await c.close(); }
  });

  it.each(['atlas', 'atlas-region', 'source-sprite', 'unrelated-region'] as const)('respects human %s locks and exact retry without failed history/dedupe', async scope => {
    const f = fixture(); const c = await context(f.document);
    try {
      const blocked = scope.startsWith('atlas'); const id = blocked ? f.tileset.id : scope === 'source-sprite' ? f.source.id : f.unrelated.id; const lock = c.service.acquireLock(scope.endsWith('region') ? { documentId: f.document.id, region: { kind: 'pixel', assetId: id, x: 500, y: 500, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [id] }); expect(lock.acquired).toBe(true); const request = tx(f.document, [f.operation], AGENT); const before = c.service.getDocument(f.document.id);
      if (blocked) { expect((await c.service.apply(request)).status).toBe('locked'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await c.service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' }); c.service.releaseLock(lock.lockId!); } expect((await c.service.apply(request)).status).toBe('committed'); expect((await c.service.apply(request)).status).toBe('duplicate');
    } finally { await c.close(); }
  });

  it.each(['same-animation', 'sibling-animation', 'sibling-metadata', 'later-wang', 'full-atlas', 'source-sprite', 'unrelated-asset'] as const)('keeps actor history asset-wide after later %s', async target => {
    const f = fixture(); const c = await context(f.document);
    try {
      expect((await c.service.apply(tx(f.document, [f.operation], AGENT))).status).toBe('committed'); const current = atlasOf(c.service.getDocument(f.document.id)); let operation: CanvasOperation;
      if (target === 'same-animation' || target === 'sibling-animation') operation = { kind: 'pixel.tileset.animation.replace', tilesetId: current.id, tileId: target === 'same-animation' ? 0 : 1, animation: [{ tileId: 2, durationMs: 200 }], expectedRevision: current.revision };
      else if (target === 'sibling-metadata') operation = { kind: 'pixel.tileset.tile.metadata.replace', tilesetId: current.id, tileId: 1, changes: { probability: 0.25 }, expectedRevision: current.revision };
      else if (target === 'later-wang') { const wangSets = structuredClone(current.wangSets); wangSets[1].name = 'Later rocks'; operation = { ...f.operation, wangSets, expectedRevision: current.revision }; }
      else if (target === 'full-atlas') operation = { kind: 'pixel.asset.replace', asset: { ...current, name: 'Later atlas' }, expectedRevision: current.revision };
      else { const sprite = target === 'source-sprite' ? f.source : f.unrelated; operation = { kind: 'pixel.layer.metadata.replace', assetId: sprite.id, layerId: sprite.layerIds[0], changes: { name: 'Later sprite layer' }, expectedRevision: sprite.revision }; }
      expect((await c.service.apply(tx(f.document, [operation]))).status).toBe('committed'); const before = c.service.getDocument(f.document.id)! as PixelDocument; const disjoint = target === 'source-sprite' || target === 'unrelated-asset'; expect((await c.service.undo(f.document.id, AGENT)).status).toBe(disjoint ? 'committed' : 'conflict'); if (!disjoint) expect(c.service.getDocument(f.document.id)).toEqual(before); else { const restored = atlasOf(c.service.getDocument(f.document.id)); expect(restored).toEqual({ ...f.tileset, revision: restored.revision, updatedAt: restored.updatedAt }); for (const sprite of [f.source, f.unrelated]) expect((c.service.getDocument(f.document.id)! as PixelDocument).pixelAssets[sprite.id]).toEqual(before.pixelAssets[sprite.id]); }
    } finally { await c.close(); }
  });
  it('retains the native document guard and human edits under their own tileset lock', async () => {
    const f = fixture(); const c = await context(f.document);
    try { const lock = c.service.acquireLock({ documentId: f.document.id, objectIds: [f.tileset.id] }); expect(lock.acquired).toBe(true); expect((await c.service.apply(tx(f.document, [{ kind: 'document.rename', name: 'Later document' }]))).status).toBe('committed'); const before = c.service.getDocument(f.document.id); const request = { ...tx(f.document, [f.operation]), expectedDocumentRevision: f.document.revision }; expect((await c.service.apply(request)).status).toBe('conflict'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect((await c.service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); }
    finally { await c.close(); }
  });

  it('orders Wang/animation guards, rolls back stale mixtures and rebases both inverses', async () => {
    const f = fixture(); const c = await context(f.document);
    try {
      const animation = { kind: 'pixel.tileset.animation.replace' as const, tilesetId: f.tileset.id, tileId: 0, animation: [{ tileId: 2, durationMs: 250 }], expectedRevision: f.tileset.revision }; const request = tx(f.document, [f.operation, animation], AGENT); const before = c.service.getDocument(f.document.id); expect((await c.service.apply(request)).status).toBe('conflict'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await c.service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' });
      expect((await c.service.apply({ ...request, operations: [f.operation, { ...animation, expectedRevision: f.tileset.revision + 1 }] })).status).toBe('committed'); const changed = atlasOf(c.service.getDocument(f.document.id)); expect(changed.wangSets).toEqual(f.operation.wangSets); expect(changed.tiles[0]).toEqual({ ...f.tileset.tiles[0], animation: animation.animation }); expect(changed.revision).toBe(f.tileset.revision + 2); expect((await c.service.undo(f.document.id, AGENT)).status).toBe('committed'); const undone = atlasOf(c.service.getDocument(f.document.id)); expect(undone).toEqual({ ...f.tileset, revision: f.tileset.revision + 4, updatedAt: undone.updatedAt }); expect((await c.service.redo(f.document.id, AGENT)).status).toBe('committed'); const redone = atlasOf(c.service.getDocument(f.document.id)); expect(redone).toEqual({ ...changed, revision: f.tileset.revision + 6, updatedAt: redone.updatedAt });
    } finally { await c.close(); }
  });

  it('retains the request cap for large addressed Wang arrays', async () => {
    const f = fixture(); f.tileset.columns = 200; f.tileset.rows = 100; const c = await context(f.document);
    try { const set = structuredClone(f.operation.wangSets[0]); set.tiles = Array.from({ length: 20_000 }, (_, tileId) => ({ tileId, wangId: [1, 0, 0, 0, 0, 0, 0, 0] })); const request = tx(f.document, [{ ...f.operation, wangSets: [set, { ...set, id: 'other' }, { ...set, id: 'third' }] }], AGENT); expect(Buffer.byteLength(JSON.stringify(request))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES); const before = c.service.getDocument(f.document.id); expect((await c.service.apply(request)).status).toBe('busy'); expect(c.service.getDocument(f.document.id)).toEqual(before); expect(await c.traces.list(f.document.id)).toEqual([]); expect(c.service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); }
    finally { await c.close(); }
  });

  it('restores oversized strict prior Wang arrays with journal durability and the existing trace advisory', async () => {
    const f = fixture(); f.tileset.columns = 200; f.tileset.rows = 100; const set = structuredClone(f.tileset.wangSets[0]); set.tiles = Array.from({ length: 20_000 }, (_, tileId) => ({ tileId, wangId: [1, 0, 0, 0, 0, 0, 0, 0] })); f.tileset.wangSets = [set, { ...set, id: 'other' }, { ...set, id: 'third' }]; f.operation.wangSets = []; const c = await context(f.document); const errors: unknown[] = []; c.service.on('trace-error', error => errors.push(error));
    try { expect((await c.service.apply(tx(f.document, [f.operation], AGENT))).status).toBe('committed'); expect((await c.service.undo(f.document.id, AGENT)).status).toBe('committed'); const latest = c.service.getDocument(f.document.id)!; expect(atlasOf(latest).wangSets).toEqual(f.tileset.wangSets); expect(errors).toHaveLength(1); expect(String(errors[0])).toMatch(/invalid entry/); expect((await c.traces.list(f.document.id)).map(entry => entry.outcome)).toEqual(['committed']); await c.service.flushRecovery(); const recovered = new DocumentService(new RecoveryJournal(c.journalPath), 'test'); expect(await recovered.recover()).toBe(1); expect(atlasOf(recovered.getDocument(f.document.id)).wangSets).toEqual(f.tileset.wangSets); expect(recovered.getDocument(f.document.id)?.revision).toBe(latest.revision); }
    finally { await c.close(); }
  });
});
