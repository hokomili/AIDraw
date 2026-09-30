import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, writePixels, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { TransactionTraceStore } from '@main/trace-store';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

function tx(document: PixelDocument, operations: CanvasTransaction['operations']): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Insert frame', createdAt: nowIso(), operations }; }
describe('blank and linked frame insertion history capacity', () => {
  it.each([{ linked: false, large: true }, { linked: true, large: true }, { linked: false, large: false }, { linked: true, large: false }])('keeps linked=$linked large=$large insertion, Undo/Redo and durable trace confirmed', async ({ linked, large }) => {
    const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite; const first = sprite.frameIds[0]; const source = Object.values(sprite.cels)[0];
    writePixels(source, [{ x: 2, y: 3, index: 7 }]); sprite.tags = [{ id: 'existing-tag', name: 'Existing tag', fromFrameId: first, toFrameId: first, direction: 'forward', color: '#123456' }];
    if (large) { sprite.width = 1280; sprite.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64'); for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) source.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data }; expect(Buffer.byteLength(JSON.stringify(sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES); }
    const frame = { ...sprite.frames[first], id: 'new-frame', name: 'Frame 2' }; const cel = { ...source, id: 'new-cel', name: 'New cel', frameId: frame.id, chunks: {}, ...(linked ? { linkedToCelId: source.id } : {}) };
    const request = tx(document, [{ kind: 'pixel.frame.add', spriteId: sprite.id, frame, cels: [cel], index: 1, expectedRevision: sprite.revision }]); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(4096);
    const root = await mkdtemp(join(tmpdir(), 'aidraw-frame-insert-redo-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(document); expect((await service.apply(request)).status).toBe('committed'); const addedDocument = service.getDocument(document.id) as PixelDocument; const added = addedDocument.pixelAssets[sprite.id] as PixelSprite;
      const timestamp = added.frames[frame.id].createdAt;
      expect(added.frames[frame.id]).toEqual({ ...frame, createdAt: timestamp, updatedAt: timestamp });
      expect(added.cels[source.id]).toEqual(source); expect(added.cels[cel.id]).toEqual({ ...cel, createdAt: timestamp, updatedAt: timestamp }); expect(added.tags).toEqual(sprite.tags);
      const removal = applyTransaction(addedDocument, tx(document, [{ kind: 'pixel.frame.delete', spriteId: sprite.id, frameId: frame.id, expectedRevision: added.revision }])); const redoBytes = Buffer.byteLength(JSON.stringify(removal.inverse));
      expect((await service.undo(document.id)).status).toBe('committed'); const undone = (service.getDocument(document.id) as PixelDocument).pixelAssets[sprite.id] as PixelSprite;
      expect(undone).toEqual({ ...sprite, revision: undone.revision, updatedAt: undone.updatedAt });
      expect((await service.redo(document.id)).status, `Redo inverse ${redoBytes} bytes`).toBe('committed');
      const restored = (service.getDocument(document.id) as PixelDocument).pixelAssets[sprite.id] as PixelSprite; expect(restored).toEqual({ ...added, revision: restored.revision, updatedAt: restored.updatedAt });
      const trace = await traces.list(document.id); expect(trace, `Redo inverse ${redoBytes} bytes`).toHaveLength(3); expect(trace.map((entry) => entry.outcome)).toEqual(['committed', 'undo', 'redo']);
      expect(redoBytes).toBeLessThan(4096); expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 4096)).toBe(true);
      await service.flushRecovery(); const latest = service.getDocument(document.id)!;
      const replayed = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await replayed.recover()).toBe(1); const replay = replayed.getDocument(document.id)!; const replaySprite = spriteOf(replay);
      expect(replay).toEqual({ ...latest, updatedAt: replay.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replay.activity[index].id, timestamp: replay.activity[index].timestamp })), pixelAssets: { ...(latest as PixelDocument).pixelAssets, [sprite.id]: { ...restored, updatedAt: replaySprite.updatedAt } } });
      const native = await writeNativeDocument(join(root, 'frames.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native); expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
      await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(document.id)).toEqual(latest);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});

function spriteOf(document: unknown): PixelSprite { const pixel = document as PixelDocument; return pixel.pixelAssets[pixel.activeAssetId] as PixelSprite; }
