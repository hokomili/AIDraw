import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, nowIso, writePixels, type AnimationTag, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { TransactionTraceStore } from '@main/trace-store';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frameIds[0]; const second = 'tag-second'; const cel = Object.values(sprite.cels)[0];
  writePixels(cel, [{ x: 2, y: 3, index: 1 }]); sprite.paletteOverrides[first] = structuredClone(document.palette);
  sprite.frameIds.push(second); sprite.frames[second] = { ...sprite.frames[first], id: second, name: 'Second frame' };
  sprite.cels['tag-second-cel'] = { ...cel, id: 'tag-second-cel', frameId: second, chunks: {}, linkedToCelId: cel.id };
  const tag: AnimationTag = { id: 'middle', name: 'Duplicate name', fromFrameId: first, toFrameId: second, direction: 'forward', color: '#12345680' };
  sprite.tags = [{ ...tag, id: 'first' }, { ...tag }, { ...tag, id: 'last' }];
  const operation = { kind: 'pixel.animation.tag.replace' as const, spriteId: sprite.id, tagId: tag.id, tag: { ...tag, name: 'Edited tag', direction: 'ping-pong' as const }, expectedRevision: sprite.revision };
  return { document, sprite, first, second, cel, tag, operation };
}
function tx(document: PixelDocument, operations: CanvasTransaction['operations'], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Tag metadata', createdAt: nowIso(), operations }; }
function spriteOf(document: unknown): PixelSprite { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; }

describe('compact animation tag service', () => {
  it.each(['add', 'edit', 'delete'] as const)('applies large-artwork %s with compact trace, exact Undo/Redo, native archives and recovery', async (action) => {
    const f = fixture(); f.sprite.width = 1280; f.sprite.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64');
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) f.cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
    expect(Buffer.byteLength(JSON.stringify(f.sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    const operation = action === 'delete' ? { ...f.operation, tag: undefined } : action === 'add' ? { ...f.operation, tagId: 'new-tag', tag: { ...f.operation.tag, id: 'new-tag' }, index: 1 } : f.operation;
    const root = await mkdtemp(join(tmpdir(), 'aidraw-tag-metadata-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); const request = tx(f.document, [operation]); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(2_000);
      expect((await service.apply(request)).status).toBe('committed'); const changed = spriteOf(service.getDocument(f.document.id));
      expect(changed.tags).toEqual(action === 'delete' ? [f.sprite.tags[0], f.sprite.tags[2]] : action === 'add' ? [f.sprite.tags[0], operation.tag, f.sprite.tags[1], f.sprite.tags[2]] : [f.sprite.tags[0], operation.tag, f.sprite.tags[2]]);
      expect(changed.cels).toEqual(f.sprite.cels); expect(changed.frames).toEqual(f.sprite.frames); expect(changed.frameIds).toEqual(f.sprite.frameIds);
      expect((await service.apply(request)).status).toBe('duplicate');
      expect((await service.undo(f.document.id)).status).toBe('committed'); expect(spriteOf(service.getDocument(f.document.id)).tags).toEqual(f.sprite.tags);
      expect((await service.redo(f.document.id)).status).toBe('committed'); const latest = service.getDocument(f.document.id)!;
      expect(spriteOf(latest).tags).toEqual(changed.tags); expect(spriteOf(latest).cels).toEqual(f.sprite.cels);
      await service.flushRecovery(); const trace = await traces.list(f.document.id); expect(trace).toHaveLength(3);
      expect(trace.every((entry) => entry.transaction.operations.every((operation) => operation.kind === 'pixel.animation.tag.replace'))).toBe(true);
      expect(trace.every((entry) => Buffer.byteLength(JSON.stringify(entry.transaction)) < 2_000)).toBe(true);
      const replayed = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await replayed.recover()).toBe(1); const replayedDocument = replayed.getDocument(f.document.id)!;
      // Recovery regenerates activity IDs/timestamps and touched update stamps.
      expect(replayedDocument).toEqual({ ...latest, updatedAt: replayedDocument.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replayedDocument.activity[index].id, timestamp: replayedDocument.activity[index].timestamp })), pixelAssets: { ...(latest as PixelDocument).pixelAssets, [f.sprite.id]: { ...spriteOf(latest), updatedAt: spriteOf(replayedDocument).updatedAt } } });
      const native = await writeNativeDocument(join(root, 'tags.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native);
      expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
      await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['cel', 'timing', 'override', 'same-tag', 'other-tag', 'order', 'asset', 'base-color', 'base-order'] as const)('preserves or refuses actor Undo around later foreign %s work', async (target) => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-tag-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    const agent = { id: 'tag-agent', kind: 'agent' as const, name: 'Tag agent', color: '#123456' };
    try {
      service.addDocument(f.document); expect((await service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); const current = spriteOf(service.getDocument(f.document.id));
      const palette = structuredClone(f.document.palette); palette[2].color = '#789abc'; const entryIds = palette.map((entry) => entry.id); [entryIds[1], entryIds[2]] = [entryIds[2], entryIds[1]];
      const operations: CanvasTransaction['operations'] = target === 'cel' ? [{ kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: f.cel.id, changes: [{ x: 1, y: 1, index: 7 }], expectedRevision: f.cel.revision }]
        : target === 'timing' ? [{ kind: 'pixel.frames.timing.replace', spriteId: f.sprite.id, frames: [{ frameId: f.first, durationMs: 333 }], expectedRevision: current.revision }]
          : target === 'override' ? [{ kind: 'pixel.frame.palette.replace', spriteId: f.sprite.id, frameId: f.first, paletteOverride: palette, expectedRevision: current.revision }]
            : target === 'order' ? [{ kind: 'pixel.frame.move', spriteId: f.sprite.id, frameId: f.first, direction: 'right', expectedRevision: current.revision }]
              : target === 'asset' ? [{ kind: 'pixel.asset.replace', asset: { ...current, name: 'Foreign sprite name' }, expectedRevision: current.revision }]
                : target === 'base-color' ? [{ kind: 'pixel.palette.replace', palette }]
                  : target === 'base-order' ? [{ kind: 'pixel.palette.reorder', entryIds, expectedRevision: service.getDocument(f.document.id)!.revision }]
                    : [{ ...f.operation, tagId: target === 'other-tag' ? 'last' : f.tag.id, tag: { ...f.tag, id: target === 'other-tag' ? 'last' : f.tag.id, name: 'Foreign tag' }, expectedRevision: current.revision }];
      expect((await service.apply(tx(f.document, operations, agent))).status).toBe('committed'); const beforeUndo = service.getDocument(f.document.id)!;
      const disjoint = target === 'cel' || target === 'timing' || target === 'override' || target === 'base-order'; expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe(disjoint ? 'committed' : 'conflict'); const latest = service.getDocument(f.document.id)!;
      if (!disjoint) expect(latest).toEqual(beforeUndo);
      else { const result = spriteOf(latest); expect(result).toEqual({ ...spriteOf(beforeUndo), tags: f.sprite.tags, revision: result.revision, updatedAt: result.updatedAt }); expect((latest as PixelDocument).palette).toEqual((beforeUndo as PixelDocument).palette); }
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['region', 'asset'] as const)('blocks agent tag changes during a human sprite %s lock', async (kind) => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-tag-lock-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); const lock = service.acquireLock(kind === 'region' ? { documentId: f.document.id, region: { kind: 'pixel', assetId: f.sprite.id, x: 0, y: 0, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [f.sprite.id] });
      const request = tx(f.document, [f.operation], { id: 'tag-agent', kind: 'agent', name: 'Tag agent', color: '#123456' }); const before = service.getDocument(f.document.id);
      expect((await service.apply(request)).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before);
      service.releaseLock(lock.lockId!); expect((await service.apply(request)).status).toBe('committed');
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
