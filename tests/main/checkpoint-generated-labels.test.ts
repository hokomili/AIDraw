import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, migrateDocument, nowIso, type PixelDocument } from '@aidraw/core';
import { afterEach, describe, expect, it } from 'vitest';
import { DocumentService } from '../../src/main/document-service';
import { RecoveryJournal } from '../../src/main/journal';

const fixtures: Array<{ root: string; service: DocumentService }> = [];
afterEach(async () => {
  for (const { root, service } of fixtures.splice(0)) {
    try { await service.flushRecovery(); } finally { await rm(root, { recursive: true, force: true }); }
  }
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-checkpoint-label-'));
  const journal = new RecoveryJournal(root); const service = new DocumentService(journal, '1.0.0'); fixtures.push({ root, service });
  const document = service.create({ kind: 'sprite', name: 'Before', width: 1, height: 1 }).activeDocument!;
  const checkpoint = await service.createCheckpoint(document.id, 'C'.repeat(80));
  expect((await service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Branch', operations: [{ kind: 'document.rename', name: 'After' }] })).status).toBe('committed');
  return { journal, service, document, checkpoint };
}
async function restoreNext(f: Awaited<ReturnType<typeof fixture>>, checkpointId: string) {
  const ids = new Set(f.service.listCheckpoints(f.document.id).map((entry) => entry.id));
  const before = f.service.getDocument(f.document.id)!; const checkpoint = f.service.getCheckpoint(f.document.id, checkpointId)!;
  await expect(f.service.restoreCheckpoint(f.document.id, checkpointId)).resolves.toMatchObject({ status: 'committed' });
  const automatic = f.service.listCheckpoints(f.document.id).find((entry) => !ids.has(entry.id))!;
  expect(automatic.name).toBe(`Before restore · ${checkpoint.name}`);
  expect(f.service.getCheckpoint(f.document.id, automatic.id)?.document).toEqual(before);
  expect(() => migrateDocument(f.service.getDocument(f.document.id))).not.toThrow();
  return automatic;
}

describe('checkpoint generated labels', () => {
  it('restores repeated automatic branches while preserving complete names and recoverable activity', async () => {
    const f = await fixture(); let checkpoint = f.checkpoint;
    for (let index = 0; index < 10; index += 1) {
      checkpoint = await restoreNext(f, checkpoint.id);
      expect(f.service.getDocument(f.document.id)?.name).toBe(index % 2 ? 'After' : 'Before');
    }
    expect(checkpoint.name.length).toBeGreaterThan(200);
    const current = f.service.getDocument(f.document.id)!;
    expect(current.activity.every((entry) => entry.label.length <= 200)).toBe(true);
    await f.service.flushRecovery(); const recovered = await f.journal.recoverWorkspace();
    expect(recovered.documents.find((entry) => entry.id === current.id)).toEqual(JSON.parse(JSON.stringify(current)));
    expect(recovered.documentCheckpoints[current.id].find((entry) => entry.id === checkpoint.id)?.name).toBe(checkpoint.name);
  });

  it('merges a selection from a long automatic checkpoint name and retains exact Undo', async () => {
    const f = await fixture(); let checkpoint = f.checkpoint;
    for (let index = 0; index < 6; index += 1) checkpoint = await restoreNext(f, checkpoint.id);
    const candidate = f.service.listCheckpointMergeCandidates(f.document.id, checkpoint.id)[0];
    const before = f.service.getDocument(f.document.id) as PixelDocument;
    await expect(f.service.mergeCheckpoint(f.document.id, checkpoint.id, [candidate.id])).resolves.toMatchObject({ status: 'committed' });
    const merged = f.service.getDocument(f.document.id) as PixelDocument;
    expect(merged.assetIds.length).toBe(before.assetIds.length + 1); expect(merged.activity.at(-1)?.label.length).toBeLessThanOrEqual(200);
    expect(() => migrateDocument(merged)).not.toThrow();
    expect((await f.service.undo(f.document.id)).status).toBe('committed');
    const restored = f.service.getDocument(f.document.id) as PixelDocument;
    expect(restored.assetIds).toEqual(before.assetIds); expect(restored.pixelAssets).toEqual(before.pixelAssets);
    expect(f.service.getCheckpoint(f.document.id, checkpoint.id)?.name).toBe(checkpoint.name);
  });
});
