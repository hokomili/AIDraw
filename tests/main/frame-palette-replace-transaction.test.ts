import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, createPixelDocument, migrateDocument, nowIso, writePixels, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { readNativeDocument, writeNativeDocument } from '@main/persistence';
import { renderPixelAsset } from '@main/render-document';
import { TransactionTraceStore } from '@main/trace-store';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';

function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const first = sprite.frameIds[0]; const second = 'palette-second'; const cel = Object.values(sprite.cels)[0];
  sprite.frameIds.push(second); sprite.frames[second] = { ...sprite.frames[first], id: second, name: 'Other frame' };
  sprite.cels['palette-second-cel'] = { ...cel, id: 'palette-second-cel', frameId: second, chunks: {} };
  sprite.paletteOverrides[first] = structuredClone(document.palette); sprite.paletteOverrides[first][1] = { ...sprite.paletteOverrides[first][1], name: 'Exact original name\n ', color: '#12345680' };
  const paletteOverride = structuredClone(document.palette); paletteOverride[1] = { ...paletteOverride[1], name: 'Exact new name\n ', color: '#abcdef80' };
  const operation = { kind: 'pixel.frame.palette.replace' as const, spriteId: sprite.id, frameId: first, paletteOverride, expectedRevision: sprite.revision };
  return { document, sprite, first, second, cel, operation };
}
function tx(document: PixelDocument, operations: CanvasTransaction['operations'], actor = HUMAN_ACTOR): CanvasTransaction { return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor, label: 'Frame palette', createdAt: nowIso(), operations }; }
function spriteOf(document: unknown): PixelSprite { const value = document as PixelDocument; return value.pixelAssets[value.activeAssetId] as PixelSprite; }

describe('compact frame palette service', () => {
  it('renders changed, restored and cleared frame colors through the canonical service', async () => {
    const f = fixture(); f.sprite.width = 8; f.sprite.height = 8; writePixels(f.cel, [{ x: 2, y: 3, index: 1 }]);
    const root = await mkdtemp(join(tmpdir(), 'aidraw-frame-palette-rgba-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    const rgba = () => Array.from(renderPixelAsset(service.getDocument(f.document.id)! as PixelDocument, f.sprite.id, f.first).getContext('2d').getImageData(2, 3, 1, 1).data);
    try {
      service.addDocument(f.document); expect(rgba()).toEqual([18, 52, 86, 128]);
      expect((await service.apply(tx(f.document, [f.operation]))).status).toBe('committed'); expect(rgba()).toEqual([171, 205, 239, 128]);
      expect((await service.undo(f.document.id)).status).toBe('committed'); expect(rgba()).toEqual([18, 52, 86, 128]);
      expect((await service.redo(f.document.id)).status).toBe('committed'); expect(rgba()).toEqual([171, 205, 239, 128]);
      expect((await service.apply(tx(f.document, [{ ...f.operation, paletteOverride: undefined, expectedRevision: spriteOf(service.getDocument(f.document.id)).revision }]))).status).toBe('committed');
      const color = f.document.palette[1].color.slice(1); const expected = [0, 2, 4].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16)); expected.push(color.length === 8 ? Number.parseInt(color.slice(6), 16) : 255); expect(rgba()).toEqual(expected);
      expect((await service.undo(f.document.id)).status).toBe('committed'); expect(rgba()).toEqual([171, 205, 239, 128]);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it('edits large-artwork palettes through exact Undo/Redo, native archives and recovery', async () => {
    const f = fixture(); f.sprite.width = 1280; f.sprite.height = 1280; const data = Buffer.alloc(1024, 7).toString('base64');
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) f.cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
    expect(Buffer.byteLength(JSON.stringify(f.sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES); expect(() => migrateDocument(structuredClone(f.document))).not.toThrow();
    const root = await mkdtemp(join(tmpdir(), 'aidraw-compact-frame-palette-')); const traces = new TransactionTraceStore(join(root, 'traces')); const service = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test', traces);
    try {
      service.addDocument(f.document); const request = tx(f.document, [f.operation]); expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(MAX_TRANSACTION_SERIALIZED_BYTES);
      expect((await service.apply(request)).status).toBe('committed'); const changed = spriteOf(service.getDocument(f.document.id));
      expect(changed.paletteOverrides[f.first]).toEqual(f.operation.paletteOverride); expect(changed.cels).toEqual(f.sprite.cels); expect(changed.frames).toEqual(f.sprite.frames);
      expect((await service.undo(f.document.id)).status).toBe('committed'); expect(spriteOf(service.getDocument(f.document.id)).paletteOverrides).toEqual(f.sprite.paletteOverrides);
      expect((await service.redo(f.document.id)).status).toBe('committed'); const latest = service.getDocument(f.document.id)!;
      expect(spriteOf(latest).paletteOverrides).toEqual(changed.paletteOverrides); expect(spriteOf(latest).cels).toEqual(f.sprite.cels);
      await service.flushRecovery(); const trace = await traces.list(f.document.id); expect(trace).toHaveLength(3); expect(trace.every((entry) => entry.transaction.operations.every((operation) => operation.kind === 'pixel.frame.palette.replace'))).toBe(true);
      const replayed = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test'); expect(await replayed.recover()).toBe(1); const replayedDocument = replayed.getDocument(f.document.id)!;
      // Journal replay regenerates activity IDs/timestamps and touched update stamps.
      expect(replayedDocument).toEqual({ ...latest, updatedAt: replayedDocument.updatedAt, activity: latest.activity.map((entry, index) => ({ ...entry, id: replayedDocument.activity[index].id, timestamp: replayedDocument.activity[index].timestamp })), pixelAssets: { ...(latest as PixelDocument).pixelAssets, [f.sprite.id]: { ...spriteOf(latest), updatedAt: spriteOf(replayedDocument).updatedAt } } });
      const native = await writeNativeDocument(join(root, 'palette.aidraw'), latest, 'test', undefined, trace); const loaded = await readNativeDocument(native);
      expect(loaded.document).toEqual({ ...latest, dirty: false, filePath: native }); expect(loaded.trace).toEqual(trace); expect(loaded.warnings).toEqual([]);
      await service.compactRecovery(); const recovered = new DocumentService(new RecoveryJournal(join(root, 'journal')), 'test');
      expect(await recovered.recover()).toBe(1); expect(recovered.getDocument(f.document.id)).toEqual(latest);
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['cel', 'timing', 'override', 'base-color', 'base-order', 'asset', 'other-override'] as const)('preserves or refuses actor Undo around later foreign %s work', async (target) => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-frame-palette-history-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    const agent = { id: 'palette-agent', kind: 'agent' as const, name: 'Palette agent', color: '#123456' };
    try {
      service.addDocument(f.document); expect((await service.apply(tx(f.document, [f.operation]))).status).toBe('committed');
      const current = spriteOf(service.getDocument(f.document.id)); const palette = structuredClone(f.document.palette); palette[2].color = '#789abc'; const entryIds = palette.map((entry) => entry.id); [entryIds[1], entryIds[2]] = [entryIds[2], entryIds[1]];
      const operations: CanvasTransaction['operations'] = target === 'cel' ? [{ kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: f.cel.id, changes: [{ x: 1, y: 1, index: 7 }], expectedRevision: f.cel.revision }]
        : target === 'timing' ? [{ kind: 'pixel.frames.timing.replace', spriteId: f.sprite.id, frames: [{ frameId: f.first, durationMs: 333 }], expectedRevision: current.revision }]
          : target === 'base-color' ? [{ kind: 'pixel.palette.replace', palette }]
            : target === 'base-order' ? [{ kind: 'pixel.palette.reorder', entryIds, expectedRevision: service.getDocument(f.document.id)!.revision }]
              : target === 'asset' ? [{ kind: 'pixel.asset.replace', asset: { ...current, name: 'Foreign sprite name' }, expectedRevision: current.revision }]
                : [{ ...f.operation, frameId: target === 'other-override' ? f.second : f.first, paletteOverride: palette, expectedRevision: current.revision }];
      expect((await service.apply(tx(f.document, operations, agent))).status).toBe('committed'); const beforeUndo = service.getDocument(f.document.id)!;
      const disjoint = target === 'cel' || target === 'timing'; expect((await service.undo(f.document.id, HUMAN_ACTOR)).status).toBe(disjoint ? 'committed' : 'conflict');
      const latest = service.getDocument(f.document.id)!;
      if (!disjoint) expect(latest).toEqual(beforeUndo);
      else { const result = spriteOf(latest); expect(result.paletteOverrides).toEqual(f.sprite.paletteOverrides); expect(result.cels).toEqual(spriteOf(beforeUndo).cels); expect(result.frames).toEqual(spriteOf(beforeUndo).frames); }
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });

  it.each(['region', 'asset'] as const)('blocks agent palette edits during a human sprite %s lock', async (kind) => {
    const f = fixture(); const root = await mkdtemp(join(tmpdir(), 'aidraw-frame-palette-lock-')); const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(f.document); const lock = service.acquireLock(kind === 'region' ? { documentId: f.document.id, region: { kind: 'pixel', assetId: f.sprite.id, x: 0, y: 0, width: 2, height: 2 } } : { documentId: f.document.id, objectIds: [f.sprite.id] });
      const request = tx(f.document, [f.operation], { id: 'palette-agent', kind: 'agent', name: 'Palette agent', color: '#123456' });
      const before = service.getDocument(f.document.id); expect((await service.apply(request)).status).toBe('locked'); expect(service.getDocument(f.document.id)).toEqual(before);
      service.releaseLock(lock.lockId!); expect((await service.apply(request)).status).toBe('committed');
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
