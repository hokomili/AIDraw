import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, migrateDocument, nowIso, type CanvasTransaction, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { captureSpriteFrameRangeTiming, planSpriteFrameRangeTiming } from '../../src/common/sprite-frame-range-timing';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

describe('sprite range timing transaction capacity', () => {
  it('retimes 300 frames on artwork larger than the request limit without resending its pixels, and recovers the edit', async () => {
    const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
    sprite.width = 1280; sprite.height = 1280;
    const first = sprite.frames[sprite.frameIds[0]]; const cel = Object.values(sprite.cels)[0];
    for (let index = 1; index < 300; index++) {
      const id = `frame-${index}`; sprite.frameIds.push(id); sprite.frames[id] = { ...first, id, name: `Frame ${index + 1}` };
      const celId = `cel-${index}`; sprite.cels[celId] = { ...cel, id: celId, frameId: id, name: `Pixels · Frame ${index + 1}`, chunks: {} };
    }
    const data = Buffer.alloc(1024, 7).toString('base64');
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
    expect(Buffer.byteLength(JSON.stringify(sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    expect(() => migrateDocument(structuredClone(document))).not.toThrow();
    const root = await mkdtemp(join(tmpdir(), 'aidraw-range-timing-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(document);
      const plan = planSpriteFrameRangeTiming(document, captureSpriteFrameRangeTiming(sprite), { fromIndex: 0, toIndex: 299, durationMs: 125 });
      const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Range timing', createdAt: nowIso(), operations: [plan.operation!], expectedDocumentRevision: plan.expectedDocumentRevision };
      expect(Buffer.byteLength(JSON.stringify(transaction))).toBeLessThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      await expect(service.apply(transaction)).resolves.toMatchObject({ status: 'committed' });
      const changed = service.getDocument(document.id)!;
      if (changed.kind !== 'pixel') throw new Error('Expected pixel document');
      const changedSprite = changed.pixelAssets[sprite.id] as PixelSprite;
      expect(changedSprite.frameIds.every((id) => changedSprite.frames[id].durationMs === 125)).toBe(true);
      expect(changedSprite.cels).toEqual(sprite.cels);
      await expect(service.undo(document.id)).resolves.toMatchObject({ status: 'committed' });
      await expect(service.redo(document.id)).resolves.toMatchObject({ status: 'committed' });
      await service.compactRecovery();
      const recovered = new DocumentService(new RecoveryJournal(root), 'test'); expect(await recovered.recover()).toBe(1);
      expect(recovered.getDocument(document.id)).toEqual(service.getDocument(document.id));
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['cel', 'frame'] as const)('respects actor history when later foreign work targets a %s', async (foreignTarget) => {
    const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
    const frameId = sprite.frameIds[0]; const cel = Object.values(sprite.cels)[0];
    const root = await mkdtemp(join(tmpdir(), 'aidraw-timing-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    const agent = { id: 'timing-agent', kind: 'agent' as const, name: 'Timing agent', color: '#123456' };
    const transaction = (actor = HUMAN_ACTOR): CanvasTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Timing', createdAt: nowIso(), operations: [] });
    try {
      service.addDocument(document);
      const retime = transaction(); retime.operations = [{ kind: 'pixel.frames.timing.replace', spriteId: sprite.id, frames: [{ frameId, durationMs: 200 }], expectedRevision: sprite.revision }];
      expect((await service.apply(retime)).status).toBe('committed');
      const foreign = { ...transaction(), actor: agent };
      foreign.operations = foreignTarget === 'cel' ? [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: [{ x: 1, y: 1, index: 7 }], expectedRevision: cel.revision }]
        : [{ kind: 'pixel.frames.timing.replace', spriteId: sprite.id, frames: [{ frameId, durationMs: 333 }], expectedRevision: sprite.revision + 1 }];
      expect((await service.apply(foreign)).status).toBe('committed');
      const beforeUndo = service.getDocument(document.id)!;
      const undone = await service.undo(document.id, HUMAN_ACTOR);
      expect(undone.status).toBe(foreignTarget === 'cel' ? 'committed' : 'conflict');
      const latest = service.getDocument(document.id)!; if (latest.kind !== 'pixel') throw new Error('Expected pixel document');
      const current = latest.pixelAssets[sprite.id] as PixelSprite;
      expect(current.frames[frameId].durationMs).toBe(foreignTarget === 'cel' ? 100 : 333);
      if (foreignTarget === 'cel') expect(current.cels[cel.id]).toEqual((beforeUndo.kind === 'pixel' ? beforeUndo.pixelAssets[sprite.id] as PixelSprite : sprite).cels[cel.id]);
      else expect(latest).toEqual(beforeUndo);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['region', 'asset'] as const)('keeps an agent timing edit behind an existing human sprite %s lock', async (kind) => {
    const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
    const root = await mkdtemp(join(tmpdir(), 'aidraw-timing-lock-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(document); const lock = service.acquireLock(kind === 'region' ? { documentId: document.id, region: { kind: 'pixel', assetId: sprite.id, x: 0, y: 0, width: 2, height: 2 } } : { documentId: document.id, objectIds: [sprite.id] });
      const tx: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: { id: 'agent', kind: 'agent', name: 'Agent', color: '#123456' }, label: 'Timing', createdAt: nowIso(), operations: [{ kind: 'pixel.frames.timing.replace', spriteId: sprite.id, frames: [{ frameId: sprite.frameIds[0], durationMs: 200 }], expectedRevision: sprite.revision }] };
      const before = service.getDocument(document.id); expect((await service.apply(tx)).status).toBe('locked'); expect(service.getDocument(document.id)).toEqual(before);
      service.releaseLock(lock.lockId!); expect((await service.apply(tx)).status).toBe('committed');
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
