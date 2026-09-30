import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { HUMAN_ACTOR, createId, createPixelDocument, nowIso, writePixels, type Actor, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { TransactionTraceStore } from '@main/trace-store';
import type { ImageDecodeValidator } from '@main/transaction-policy';
import { createCanvas } from '@napi-rs/canvas';
import type { HumanLockRequest } from '../../src/common/contracts';

const agent: Actor = { id: 'frame-lock-agent', kind: 'agent', name: 'Frame lock agent', color: '#123456' };
const cases = (['add', 'replace', 'delete'] as const).flatMap((action) => (['asset', 'region'] as const).map((scope) => ({ action, scope })));
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite; const first = sprite.frames[sprite.frameIds[0]]; const cel = Object.values(sprite.cels)[0];
  writePixels(cel, [{ x: 2, y: 3, index: 7 }]);
  const frame = { ...first, id: 'second-frame', name: 'Second frame' }; sprite.frames[frame.id] = frame; sprite.frameIds.push(frame.id);
  sprite.cels['second-cel'] = { ...cel, id: 'second-cel', frameId: frame.id, chunks: {} };
  return { document, sprite, frame, cel };
}
function operation(f: ReturnType<typeof fixture>, action: 'add' | 'replace' | 'delete'): CanvasOperation {
  return action === 'add' ? { kind: 'pixel.frame.add', spriteId: f.sprite.id, frame: { ...f.frame, id: 'added-frame', name: 'Added frame' }, cels: [{ ...f.cel, id: 'added-cel', frameId: 'added-frame', chunks: {} }], index: 1, expectedRevision: f.sprite.revision }
    : action === 'replace' ? { kind: 'pixel.frame.replace', spriteId: f.sprite.id, frame: { ...f.frame, name: 'Edited frame', durationMs: 333 }, expectedRevision: f.frame.revision }
      : { kind: 'pixel.frame.delete', spriteId: f.sprite.id, frameId: f.frame.id, expectedRevision: f.sprite.revision };
}
function tx(document: PixelDocument, operations: CanvasTransaction['operations'], actor = agent): CanvasTransaction {
  return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Frame edit during human gesture', createdAt: nowIso(), operations };
}
function lockRequest(documentId: string, spriteId: string, scope: 'asset' | 'region'): HumanLockRequest {
  return scope === 'asset' ? { documentId, objectIds: [spriteId] } : { documentId, region: { kind: 'pixel', assetId: spriteId, x: 8, y: 8, width: 2, height: 2 } };
}
async function withService(check: (service: DocumentService, traces: TransactionTraceStore) => Promise<void>, imageDecoder?: ImageDecodeValidator) {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-frame-human-lock-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces, imageDecoder);
  try { await check(service, traces); } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
}

describe('canonical frame edits respect human sprite gestures', () => {
  it.each(cases)('blocks agent $action behind a human $scope lock without mutation, history, trace or dedupe', async ({ action, scope }) => {
    const f = fixture(); await withService(async (service, traces) => {
      service.addDocument(f.document); const lock = service.acquireLock(lockRequest(f.document.id, f.sprite.id, scope)); expect(lock.acquired).toBe(true);
      const request = tx(f.document, [operation(f, action)]); const before = service.getDocument(f.document.id)!;
      expect(await service.apply(request)).toMatchObject({ status: 'locked', conflict: { retryable: true } }); expect(service.getDocument(f.document.id)).toEqual(before);
      expect(service.snapshot(agent.id)).toMatchObject({ canUndo: false, canRedo: false }); expect(await traces.list(f.document.id)).toEqual([]);
      service.releaseLock(lock.lockId!); expect((await service.apply(request)).status).toBe('committed'); const committed = service.getDocument(f.document.id)!;
      expect((await service.apply(request)).status).toBe('duplicate'); expect(service.getDocument(f.document.id)).toEqual(committed); expect(await traces.list(f.document.id)).toHaveLength(1);
      expect((await service.undo(f.document.id, agent)).status).toBe('committed'); const restored = (service.getDocument(f.document.id) as PixelDocument).pixelAssets[f.sprite.id] as PixelSprite;
      const frames = action === 'replace' ? { ...f.sprite.frames, [f.frame.id]: { ...f.frame, revision: restored.frames[f.frame.id].revision, updatedAt: restored.frames[f.frame.id].updatedAt } } : f.sprite.frames;
      expect(restored).toEqual({ ...f.sprite, frames, revision: restored.revision, updatedAt: restored.updatedAt });
    });
  });

  it.each(cases)('allows the human $action through their held $scope lock', async ({ action, scope }) => {
    const f = fixture(); await withService(async (service, traces) => {
      service.addDocument(f.document); const lock = service.acquireLock(lockRequest(f.document.id, f.sprite.id, scope)); expect(lock.acquired).toBe(true);
      expect((await service.apply(tx(f.document, [operation(f, action)], HUMAN_ACTOR))).status).toBe('committed'); expect(await traces.list(f.document.id)).toHaveLength(1);
      expect(service.getHumanOccupancy(f.document.id)).toMatchObject({ active: true }); service.releaseLock(lock.lockId!);
    });
  });

  it.each(cases)('allows agent $action on another sprite while the human holds a $scope lock', async ({ action, scope }) => {
    const f = fixture(); const other = createPixelDocument('sprite'); const otherSprite = other.pixelAssets[other.activeAssetId] as PixelSprite;
    f.document.assetIds.push(otherSprite.id); f.document.pixelAssets[otherSprite.id] = otherSprite;
    await withService(async (service, traces) => {
      service.addDocument(f.document); const lock = service.acquireLock(lockRequest(f.document.id, otherSprite.id, scope)); expect(lock.acquired).toBe(true);
      expect((await service.apply(tx(f.document, [operation(f, action)]))).status).toBe('committed');
      expect((service.getDocument(f.document.id) as PixelDocument).pixelAssets[otherSprite.id]).toEqual(otherSprite); expect(await traces.list(f.document.id)).toHaveLength(1); service.releaseLock(lock.lockId!);
    });
  });

  it('refuses an entire mixed transaction when its frame deletion touches the held sprite', async () => {
    const f = fixture(); await withService(async (service, traces) => {
      service.addDocument(f.document); const lock = service.acquireLock(lockRequest(f.document.id, f.sprite.id, 'asset'));
      const request = tx(f.document, [{ kind: 'document.rename', name: 'Must stay atomic' }, operation(f, 'delete')]); const before = service.getDocument(f.document.id)!;
      expect((await service.apply(request)).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before); expect(await traces.list(f.document.id)).toEqual([]);
      service.releaseLock(lock.lockId!); expect((await service.apply(request)).status).toBe('committed'); expect(service.getDocument(f.document.id)).toMatchObject({ name: 'Must stay atomic', revision: before.revision + 1 });
    });
  });

  it('rechecks a newly acquired sprite lock after asynchronous asset preparation without partial mutation', async () => {
    const f = fixture(); let started!: () => void; let release!: () => void;
    const preparationStarted = new Promise<void>((resolve) => { started = resolve; }); const preparationRelease = new Promise<void>((resolve) => { release = resolve; });
    const bytes = createCanvas(1, 1).toBuffer('image/png'); const asset = { id: 'prepared-inline-image', name: 'Prepared inline image', mimeType: 'image/png' as const, byteLength: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), source: 'embedded' as const, data: bytes.toString('base64') };
    await withService(async (service, traces) => {
      service.addDocument(f.document); const before = service.getDocument(f.document.id)!; const request = tx(f.document, [{ kind: 'asset.add', asset }, operation(f, 'add')]); const pending = service.apply(request);
      try {
        await preparationStarted; const lock = service.acquireLock(lockRequest(f.document.id, f.sprite.id, 'region')); expect(lock.acquired).toBe(true); release();
        expect(await pending).toMatchObject({ status: 'locked', conflict: { retryable: true } }); expect(service.getDocument(f.document.id)).toEqual(before); expect(await traces.list(f.document.id)).toEqual([]);
        expect(service.snapshot(agent.id)).toMatchObject({ canUndo: false, canRedo: false }); service.releaseLock(lock.lockId!);
        expect((await service.apply(request)).status).toBe('committed'); expect(service.getDocument(f.document.id)).toMatchObject({ assets: { [asset.id]: asset } }); expect(await traces.list(f.document.id)).toHaveLength(1);
      } finally { release(); await pending; }
    }, async () => { started(); await preparationRelease; });
  });
});
