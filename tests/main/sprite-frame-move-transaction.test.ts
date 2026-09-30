import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, migrateDocument, nowIso, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

function fixture(frameCount = 3) {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frames[sprite.frameIds[0]]; const cel = Object.values(sprite.cels)[0];
  for (let index = 1; index < frameCount; index++) {
    const id = `move-frame-${index}`; sprite.frameIds.push(id); sprite.frames[id] = { ...first, id, name: `Frame ${index + 1}` };
    const celId = `move-cel-${index}`; sprite.cels[celId] = { ...cel, id: celId, frameId: id, name: `Pixels · Frame ${index + 1}`, chunks: {} };
  }
  sprite.tags = [{ id: 'move-tag', name: 'Endpoint range', fromFrameId: sprite.frameIds[0], toFrameId: sprite.frameIds[1], color: '#abcdef', direction: 'forward' }];
  return { document, sprite, cel };
}
function tx(document: PixelDocument, operations: CanvasTransaction['operations'], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Move frame', createdAt: nowIso(), operations }; }
function spriteOf(document: unknown): PixelSprite { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; }

describe('compact frame movement service', () => {
  it('moves large-artwork frames through Undo/Redo, native archives and recovery without resending pixels', async () => {
    const f = fixture(300); f.sprite.width = 1280; f.sprite.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64');
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) f.cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
    expect(Buffer.byteLength(JSON.stringify(f.sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES); expect(() => migrateDocument(structuredClone(f.document))).not.toThrow();
    const root = await mkdtemp(join(tmpdir(), 'aidraw-compact-frame-move-')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test');
    try {
      service.addDocument(f.document); const request = tx(f.document, [{ kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId: f.sprite.frameIds[0], direction: 'right', expectedRevision: f.sprite.revision }]);
      expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(MAX_TRANSACTION_SERIALIZED_BYTES); expect((await service.apply(request)).status).toBe('committed');
      const changed = spriteOf(service.getDocument(f.document.id)); expect(changed.frameIds.slice(0, 3)).toEqual([f.sprite.frameIds[1], f.sprite.frameIds[0], f.sprite.frameIds[2]]);
      expect(changed.cels).toEqual(f.sprite.cels); expect(changed.frames).toEqual(f.sprite.frames); expect(changed.paletteOverrides).toEqual(f.sprite.paletteOverrides);
      expect((await service.undo(f.document.id)).status).toBe('committed'); expect(spriteOf(service.getDocument(f.document.id)).frameIds).toEqual(f.sprite.frameIds);
      expect((await service.redo(f.document.id)).status).toBe('committed'); const latest = service.getDocument(f.document.id)!;
      const native = await writeNativeDocument(join(root, 'moved.aidraw'), latest, 'test'); expect((await readNativeDocument(native)).document).toEqual({ ...latest, dirty: false, filePath: native });
      await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test');
      expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['cel', 'timing', 'order'] as const)('preserves actor history around later foreign %s work', async (target) => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-frame-move-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    const agent = { id: 'move-agent', kind: 'agent' as const, name: 'Move agent', color: '#123456' }; const frameId = f.sprite.frameIds[0];
    try {
      service.addDocument(f.document); expect((await service.apply(tx(f.document, [{ kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId, direction: 'right', expectedRevision: 0 }]))).status).toBe('committed');
      const current = spriteOf(service.getDocument(f.document.id));
      const foreign = tx(f.document, target === 'cel' ? [{ kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: f.cel.id, changes: [{ x: 1, y: 1, index: 7 }], expectedRevision: f.cel.revision }]
        : target === 'timing' ? [{ kind: 'pixel.frames.timing.replace', spriteId: f.sprite.id, frames: [{ frameId, durationMs: 333 }], expectedRevision: current.revision }]
          : [{ kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId, direction: 'right', expectedRevision: current.revision }], agent);
      expect((await service.apply(foreign)).status).toBe('committed'); const beforeUndo = service.getDocument(f.document.id)!;
      expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe(target === 'order' ? 'conflict' : 'committed');
      const latest = service.getDocument(f.document.id)!; const result = spriteOf(latest);
      if (target === 'order') expect(latest).toEqual(beforeUndo);
      else { expect(result.frameIds).toEqual(f.sprite.frameIds); expect(result.cels).toEqual(spriteOf(beforeUndo).cels); expect(result.frames).toEqual(spriteOf(beforeUndo).frames); expect(result.tags).toEqual(f.sprite.tags); }
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['region', 'asset'] as const)('blocks agent moves during a human sprite %s lock', async (kind) => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-frame-move-lock-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); const lock = service.acquireLock(kind === 'region' ? { documentId: f.document.id, region: { kind: 'pixel', assetId: f.sprite.id, x: 0, y: 0, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [f.sprite.id] });
      const request = tx(f.document, [{ kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId: f.sprite.frameIds[0], direction: 'right', expectedRevision: 0 }], { id: 'move-agent', kind: 'agent', name: 'Move agent', color: '#123456' });
      const before = service.getDocument(f.document.id); expect((await service.apply(request)).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before);
      service.releaseLock(lock.lockId!); expect((await service.apply(request)).status).toBe('committed');
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
