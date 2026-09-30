import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, createPixelSprite, nowIso, pixelCelContent, pixelRawCelForFrame, readPixel, resolvePixelCel, setPixelFrameCelsLinked, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { TransactionTraceStore } from '@main/trace-store';
import { planSpriteFrameCelLink } from '../../src/common/sprite-frame-cel-link';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

const AGENT = { id: 'cel-content-agent', name: 'Cel content agent', kind: 'agent' as const, color: '#123456' };
function fixture(large = false, linked = false) {
  const document = createPixelDocument('sprite'); let sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const layer = sprite.layers[sprite.layerIds[0]]; const frame = Object.values(sprite.frames)[0]; const cel = Object.values(sprite.cels)[0];
  sprite.layers.other = { ...layer, id: 'other', name: 'Other layer', parentId: 'group' }; layer.parentId = 'group';
  sprite.layers.group = { ...layer, id: 'group', name: 'Parent group', type: 'group', parentId: undefined, childIds: [layer.id, 'other'] }; sprite.layerIds = ['group'];
  sprite.frameIds = ['first', 'target', 'artwork']; sprite.frames = Object.fromEntries(sprite.frameIds.map(id => [id, { ...frame, id, name: id }]));
  sprite.cels = Object.fromEntries(sprite.frameIds.flatMap((frameId, frameIndex) => [layer.id, 'other'].map((layerId, index) => { const id = `cel-${frameIndex}-${index}`; return [id, { ...cel, id, frameId, layerId, chunks: {} }]; })));
  const first = pixelRawCelForFrame(sprite, layer.id, 'first')!; writePixels(first, [{ x: 2, y: 3, index: 5 }]);
  if (large) { sprite.width = 1280; sprite.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64'); const artwork = pixelRawCelForFrame(sprite, 'other', 'artwork')!; for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) artwork.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; }
  if (linked) { sprite = setPixelFrameCelsLinked(sprite, 'target', true); document.pixelAssets[sprite.id] = sprite; }
  const unrelated = createPixelSprite('Other sprite', 8, 8); document.assetIds.push(unrelated.id); document.pixelAssets[unrelated.id] = unrelated;
  return { document, sprite, first, layer, unrelated, operation: planSpriteFrameCelLink(sprite, 'target', !linked) };
}
function tx(document: PixelDocument, operations: CanvasOperation[], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Cel link', createdAt: nowIso(), operations }; }
function spriteOf(document: unknown): PixelSprite { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; }
function expectContent(actual: PixelSprite, expected: PixelSprite, revisionAdvance: number) {
  for (const [id, cel] of Object.entries(expected.cels)) {
    if (cel.frameId !== 'target') expect(actual.cels[id]).toEqual(cel);
    else expect(actual.cels[id]).toEqual({ ...cel, revision: cel.revision + revisionAdvance, updatedAt: actual.cels[id].updatedAt });
  }
  expect(actual.layers).toEqual(expected.layers); expect(actual.frames).toEqual(expected.frames); expect(actual.frameIds).toEqual(expected.frameIds); expect(actual.layerIds).toEqual(expected.layerIds);
}

describe('compact cel content service', () => {
  it('retains request limits when unlinking requires large addressed pixel data', async () => {
    const f = fixture(true); f.sprite.cels['cel-0-0'].chunks = structuredClone(f.sprite.cels['cel-2-1'].chunks); f.document.pixelAssets[f.sprite.id] = setPixelFrameCelsLinked(f.sprite, 'target', true);
    const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-content-large-unlink-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try { service.addDocument(f.document); const current = spriteOf(service.getDocument(f.document.id)); const request = tx(f.document, [planSpriteFrameCelLink(current, 'target', false)]); expect(Buffer.byteLength(JSON.stringify(request))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES); const before = service.getDocument(f.document.id); expect(await service.apply(request)).toMatchObject({ status: 'busy', message: 'Transaction exceeds the 2 MiB request limit.' }); expect(service.getDocument(f.document.id)).toEqual(before); expect(service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); }
    finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it('preserves oversized addressed inverse content and journal recovery with the existing trace advisory', async () => {
    const f = fixture(true); f.sprite.cels['cel-1-0'].chunks = structuredClone(f.sprite.cels['cel-2-1'].chunks); f.operation = planSpriteFrameCelLink(f.sprite, 'target', true);
    const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-content-large-inverse-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces); const errors: unknown[] = []; service.on('trace-error', error => errors.push(error));
    try {
      service.addDocument(f.document); expect((await service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); expect((await service.undo(f.document.id)).status).toBe('committed'); const latest = service.getDocument(f.document.id)!; expectContent(spriteOf(latest), f.sprite, 2);
      expect((await traces.list(f.document.id)).map(entry => entry.outcome)).toEqual(['committed']); expect(errors).toHaveLength(1); expect(String(errors[0])).toMatch(/invalid entry/);
      await service.flushRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await recovered.recover()).toBe(1); const replay = recovered.getDocument(f.document.id)!; expect(replay.revision).toBe(latest.revision); expectContent(spriteOf(replay), f.sprite, 2);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each([false, true])('retains exact large-artwork %s link content through traces, actor history, native files and both recovery forms', async linked => {
    const f = fixture(true, linked); expect(Buffer.byteLength(JSON.stringify(f.sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-content-durable-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); const request = tx(f.document, [f.operation], AGENT); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(8000);
      expect((await service.apply(request)).status).toBe('committed'); const changed = spriteOf(service.getDocument(f.document.id));
      for (const cel of Object.values(changed.cels).filter(cel => cel.frameId === 'target')) { expect(Boolean(cel.linkedToCelId)).toBe(!linked); expect(cel.revision).toBe(f.sprite.cels[cel.id].revision + 1); }
      expect(readPixel(resolvePixelCel(changed, 'cel-1-0')!, 2, 3)).toBe(5); expect(changed.cels['cel-2-1']).toEqual(f.sprite.cels['cel-2-1']);
      expect((await service.apply(request)).status).toBe('duplicate'); expect((await service.undo(f.document.id, AGENT)).status).toBe('committed'); expectContent(spriteOf(service.getDocument(f.document.id)), f.sprite, 2);
      expect((await service.redo(f.document.id, AGENT)).status).toBe('committed'); const latest = service.getDocument(f.document.id)! as PixelDocument; expectContent(spriteOf(latest), changed, 2);
      await service.flushRecovery(); const trace = await traces.list(f.document.id); expect(trace.map(entry => entry.outcome)).toEqual(['committed', 'undo', 'redo']);
      expect(trace.every(entry => entry.transaction.operations.every(operation => operation.kind === 'pixel.cels.content.replace'))).toBe(true); expect(trace.every(entry => Buffer.byteLength(JSON.stringify(entry.transaction)) < 8000)).toBe(true);
      const replayed = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(f.document.id)! as PixelDocument; const replaySprite = spriteOf(replay);
      expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...latest.pixelAssets, [f.sprite.id]: { ...spriteOf(latest), updatedAt: replaySprite.updatedAt, cels: Object.fromEntries(Object.entries(spriteOf(latest).cels).map(([id, cel]) => [id, cel.frameId === 'target' ? { ...cel, updatedAt: replaySprite.cels[id].updatedAt } : cel])) } } });
      const native = await writeNativeDocument(join(root, 'cels.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
      await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['sprite', 'leaf', 'other-leaf', 'group', 'frame', 'source-cel', 'target-cel', 'region', 'unrelated-sprite'] as const)('refuses the human %s lock and admits an exact retry after release', async scope => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-content-lock-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); const id = scope === 'sprite' ? f.sprite.id : scope === 'leaf' ? f.layer.id : scope === 'other-leaf' ? 'other' : scope === 'group' ? 'group' : scope === 'frame' ? 'artwork' : scope === 'source-cel' ? 'cel-0-0' : scope === 'target-cel' ? 'cel-1-0' : f.unrelated.id;
      const lock = service.acquireLock(scope === 'region' ? { documentId: f.document.id, region: { kind: 'pixel', assetId: f.sprite.id, x: 120, y: 120, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [id] }); expect(lock.acquired).toBe(true);
      const request = tx(f.document, [f.operation], AGENT); const before = service.getDocument(f.document.id);
      if (scope !== 'unrelated-sprite') { expect((await service.apply(request)).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before); expect(await traces.list(f.document.id)).toEqual([]); expect(service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined(); expect(await service.undo(f.document.id, AGENT)).toMatchObject({ status: 'conflict', message: 'Nothing to undo.' }); service.releaseLock(lock.lockId!); }
      expect((await service.apply(request)).status).toBe('committed'); expect((await service.apply(request)).status).toBe('duplicate'); if (scope === 'unrelated-sprite') service.releaseLock(lock.lockId!);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['source-pixels', 'other-pixels', 'frame-timing', 'layer-metadata', 'cel-links', 'unrelated-sprite'] as const)('keeps structural actor history asset-wide after later %s', async target => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-content-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); expect((await service.apply(tx(f.document, [f.operation], AGENT))).status).toBe('committed'); const current = spriteOf(service.getDocument(f.document.id)); let operation: CanvasOperation;
      if (target === 'source-pixels' || target === 'other-pixels') { const cel = current.cels[target === 'source-pixels' ? 'cel-0-0' : 'cel-2-1']; operation = { kind: 'pixel.cel.set', spriteId: current.id, celId: cel.id, changes: [{ x: 0, y: 0, index: 2 }], expectedRevision: cel.revision }; }
      else if (target === 'frame-timing') operation = { kind: 'pixel.frames.timing.replace', spriteId: current.id, frames: [{ frameId: 'artwork', durationMs: 123 }], expectedRevision: current.revision };
      else if (target === 'layer-metadata') operation = { kind: 'pixel.layer.metadata.replace', assetId: current.id, layerId: 'other', changes: { name: 'Later layer' }, expectedRevision: current.revision };
      else if (target === 'cel-links') operation = planSpriteFrameCelLink(current, 'target', false);
      else operation = { kind: 'pixel.layer.metadata.replace', assetId: f.unrelated.id, layerId: f.unrelated.layerIds[0], changes: { name: 'Later other sprite' }, expectedRevision: f.unrelated.revision };
      expect((await service.apply(tx(f.document, [operation]))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
      expect((await service.undo(f.document.id, AGENT)).status).toBe(target === 'unrelated-sprite' ? 'committed' : 'conflict'); if (target !== 'unrelated-sprite') expect(service.getDocument(f.document.id)).toEqual(before); else expect((service.getDocument(f.document.id)! as PixelDocument).pixelAssets[f.unrelated.id]).toEqual((before as PixelDocument).pixelAssets[f.unrelated.id]);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it('protects document and sprite revisions, permits human locks and invalidates pre-link cel writes after unlink', async () => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-content-revision-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); const lock = service.acquireLock({ documentId: f.document.id, objectIds: [f.sprite.id, 'cel-1-0'] }); const cel = f.sprite.cels['cel-1-0'];
      const stalePaint = tx(f.document, [{ kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: cel.id, changes: [{ x: 1, y: 1, index: 3 }], expectedRevision: cel.revision }]);
      expect((await service.apply(tx(f.document, [{ kind: 'document.rename', name: 'Later document' }]))).status).toBe('committed'); const before = service.getDocument(f.document.id)!;
      expect((await service.apply({ ...tx(f.document, [f.operation]), expectedDocumentRevision: f.document.revision })).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before);
      expect((await service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); expect((await service.apply(stalePaint)).status).toBe('conflict');
      expect((await service.undo(f.document.id)).status).toBe('committed'); const restored = service.getDocument(f.document.id)!;
      expect((await service.apply(stalePaint)).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(restored); expect(service.getCommittedOperationResult(f.document.id, stalePaint.clientOperationId)).toBeUndefined(); service.releaseLock(lock.lockId!);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it('refuses stale sprite intent and invalid mixed transactions without history, trace or dedupe mutation', async () => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-cel-content-atomic-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); const invalid = { kind: 'pixel.cels.content.replace' as const, spriteId: f.sprite.id, cels: [{ celId: 'cel-1-0', chunks: {}, linkedToCelId: 'missing' }], expectedRevision: f.sprite.revision };
      const request = tx(f.document, [{ kind: 'document.rename', name: 'Must roll back' }, invalid], AGENT); const before = service.getDocument(f.document.id);
      expect((await service.apply(request)).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(before); expect(await traces.list(f.document.id)).toEqual([]); expect(service.getCommittedOperationResult(f.document.id, request.clientOperationId)).toBeUndefined();
      expect((await service.apply(tx(f.document, [{ kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: f.first.id, changes: [{ x: 1, y: 1, index: 2 }], expectedRevision: f.first.revision }]))).status).toBe('committed'); const later = service.getDocument(f.document.id);
      expect((await service.apply(tx(f.document, [f.operation], AGENT))).status).toBe('conflict'); expect(service.getDocument(f.document.id)).toEqual(later);
      const current = spriteOf(later); const retried = { ...request, operations: [planSpriteFrameCelLink(current, 'target', true)] };
      expect((await service.apply(retried)).status).toBe('committed'); expect((await service.apply(retried)).status).toBe('duplicate'); expect(pixelCelContent(spriteOf(service.getDocument(f.document.id)).cels['cel-1-0']).linkedToCelId).toBe(f.first.id);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
