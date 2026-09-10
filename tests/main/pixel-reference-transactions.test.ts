import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, migrateDocument, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';

function fixture() {
  const document = createPixelDocument('project', 'Collection reference integrity');
  const source = createPixelSprite('Referenced source', 8, 8);
  const collection = createPixelTileset('Sparse collection', source.id, 8, 8, 1, 1);
  delete collection.spriteAssetId; collection.columns = 0; collection.rows = 0;
  collection.tiles = { 3: { id: 3, imageAssetId: source.id, sourceX: 0, sourceY: 0, probability: 1, animation: [], collisions: [], properties: {} } };
  document.assetIds.push(source.id, collection.id);
  document.pixelAssets[source.id] = source; document.pixelAssets[collection.id] = collection;
  expect(() => migrateDocument(document)).not.toThrow();
  return { document, source, collection };
}

function transaction(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction {
  return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Change collection assets', createdAt: nowIso(), operations };
}

function semantic(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(semantic);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !['revision', 'updatedAt', 'dirty', 'activity'].includes(key)).map(([key, entry]) => [key, semantic(entry)]));
}

describe('transactional image-collection source references', () => {
  it.each(['delete-source', 'replace-source-type', 'add-dangling-collection', 'replace-collection-reference'] as const)('refuses %s before any canonical/history change', (kind) => {
    const { document, source, collection } = fixture();
    let operation: CanvasOperation;
    if (kind === 'delete-source') operation = { kind: 'pixel.asset.delete', assetId: source.id, expectedRevision: source.revision };
    else if (kind === 'replace-source-type') operation = { kind: 'pixel.asset.replace', asset: { ...createPixelTilemap('Wrong source type'), id: source.id }, expectedRevision: source.revision };
    else {
      const changed = structuredClone(collection); changed.tiles[3].imageAssetId = 'missing-source';
      if (kind === 'add-dangling-collection') { changed.id = 'new-dangling-collection'; changed.firstGid = 100; operation = { kind: 'pixel.asset.add', asset: changed }; }
      else operation = { kind: 'pixel.asset.replace', asset: changed, expectedRevision: collection.revision };
    }
    const before = structuredClone(document);
    expect(() => applyTransaction(document, transaction(document, [{ kind: 'document.rename', name: 'Must not commit' }, operation]))).toThrow(/source sprite/);
    expect(document).toEqual(before);
  });

  it.each([false, true])('allows complete dependency removal in either operation order and reverses it (source first: %s)', (sourceFirst) => {
    const { document, source, collection } = fixture();
    const operations: CanvasOperation[] = [{ kind: 'pixel.asset.delete', assetId: source.id }, { kind: 'pixel.asset.delete', assetId: collection.id }];
    if (!sourceFirst) operations.reverse();
    const before = structuredClone(document);
    const applied = applyTransaction(document, transaction(document, operations));
    expect(() => migrateDocument(applied.document)).not.toThrow();
    const restored = applyTransaction(applied.document, applied.inverse);
    expect(semantic(restored.document)).toEqual(semantic(document));
    expect(() => migrateDocument(restored.document)).not.toThrow();
    const redone = applyTransaction(restored.document, restored.inverse);
    expect(semantic(redone.document)).toEqual(semantic(applied.document));
    expect(() => migrateDocument(redone.document)).not.toThrow();
    expect(document).toEqual(before);
  });

  it('allows a collection before its source within one complete transaction and preserves the inverse', () => {
    const { document, source, collection } = fixture();
    document.assetIds = document.assetIds.filter((id) => id !== source.id && id !== collection.id);
    delete document.pixelAssets[source.id]; delete document.pixelAssets[collection.id];
    const applied = applyTransaction(document, transaction(document, [{ kind: 'pixel.asset.add', asset: collection }, { kind: 'pixel.asset.add', asset: source }]));
    expect(() => migrateDocument(applied.document)).not.toThrow();
    const restored = applyTransaction(applied.document, applied.inverse);
    expect(semantic(restored.document)).toEqual(semantic(document));
    expect(() => migrateDocument(restored.document)).not.toThrow();
  });

  it('allows same-transaction source replacement by delete/add without changing the retained tile', () => {
    const { document, source, collection } = fixture();
    const replacement = { ...structuredClone(source), name: 'Replacement source' };
    const applied = applyTransaction(document, transaction(document, [{ kind: 'pixel.asset.delete', assetId: source.id }, { kind: 'pixel.asset.add', asset: replacement, index: document.assetIds.indexOf(source.id) }]));
    expect(() => migrateDocument(applied.document)).not.toThrow();
    if (applied.document.kind !== 'pixel') throw new Error('Expected pixel document');
    expect(applied.document.pixelAssets[collection.id]).toEqual(collection);
    const restored = applyTransaction(applied.document, applied.inverse);
    expect(semantic(restored.document)).toEqual(semantic(document));
  });

  it('keeps a refused deletion out of service history and recovery, while an unused deletion remains undoable', async () => {
    const { document, source, collection } = fixture();
    const unused = createPixelSprite('Unused source', 4, 4); document.assetIds.push(unused.id); document.pixelAssets[unused.id] = unused;
    const root = await mkdtemp(join(tmpdir(), 'aidraw-reference-recovery-'));
    const service = new DocumentService(new RecoveryJournal(root), 'test');
    try {
      service.addDocument(document); await service.flushRecovery();
      const rejected = transaction(document, [{ kind: 'pixel.asset.delete', assetId: source.id, expectedRevision: source.revision }]);
      const before = service.getDocument(document.id)!;
      await expect(service.apply(rejected)).resolves.toMatchObject({ status: 'conflict', message: expect.stringContaining('source sprite') });
      expect(service.getDocument(document.id)).toEqual(before);
      expect(service.getCommittedOperationResult(document.id, rejected.clientOperationId)).toBeUndefined();
      expect(service.getChanges(document.id, 0)).toEqual([]);
      await expect(service.undo(document.id)).resolves.toMatchObject({ status: 'conflict' });
      await expect(service.compactRecovery()).resolves.toBeUndefined();
      const recovered = new DocumentService(new RecoveryJournal(root), 'test');
      expect(await recovered.recover()).toBe(1);
      expect(recovered.getDocument(document.id)).toEqual(before);

      const accepted = transaction(document, [{ kind: 'pixel.asset.delete', assetId: unused.id, expectedRevision: unused.revision }]);
      await expect(service.apply(accepted)).resolves.toMatchObject({ status: 'committed', revision: 1 });
      await expect(service.undo(document.id)).resolves.toMatchObject({ status: 'committed', revision: 2 });
      await expect(service.redo(document.id)).resolves.toMatchObject({ status: 'committed', revision: 3 });
      const current = service.getDocument(document.id)!; if (current.kind !== 'pixel') throw new Error('Expected pixel document');
      expect(current.pixelAssets[unused.id]).toBeUndefined(); expect(current.pixelAssets[source.id]).toEqual(source); expect(current.pixelAssets[collection.id]).toEqual(collection);
      await expect(service.compactRecovery()).resolves.toBeUndefined();
      expect(() => migrateDocument(current)).not.toThrow();
    } finally { await service.flushRecovery(); await rm(root, { recursive: true, force: true }); }
  });
});
