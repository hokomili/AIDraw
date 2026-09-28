import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, nowIso, type CanvasTransaction } from '@aidraw/core';
import { expect, it, vi } from 'vitest';
import { DocumentService } from '../../src/main/document-service';
import { RecoveryJournal } from '../../src/main/journal';

it('rechecks a relative-link path inside the mutation queue after Save As completes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-link-path-')); const journal = new RecoveryJournal(join(root, 'recovery'));
  const service = new DocumentService(journal, '1.0.0'); service.initialize();
  let release = () => {}; let saving: Promise<string> | undefined; let editing: ReturnType<typeof service.apply> | undefined;
  try {
    const document = service.create({ kind: 'sprite', width: 8, height: 8, name: 'Links' }).activeDocument!;
    const originalPath = join(root, 'old.aidraw'); await service.save(document.id, originalPath);
    let entered!: () => void; const enteredQueue = new Promise<void>((done) => { entered = done; }); const barrier = new Promise<void>((done) => { release = done; });
    const compact = journal.compact.bind(journal);
    vi.spyOn(journal, 'compact').mockImplementationOnce(async (...args) => { await compact(...args); entered(); await barrier; });
    saving = service.save(document.id, join(root, 'new.aidraw')); await enteredQueue;
    expect(service.getDocument(document.id)!.filePath).toBe(originalPath);
    const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, documentId: document.id, expectedDocumentRevision: document.revision, label: 'Relative link update', createdAt: nowIso(), operations: [{ kind: 'pixel.links.replace', linkedAssets: [] }] };
    editing = service.apply(transaction, { expectedDocumentIncarnationId: service.getDocumentIncarnation(document.id), expectedDocumentFilePath: originalPath });
    release(); await saving; await expect(editing).resolves.toMatchObject({ status: 'conflict', message: expect.stringContaining('another path') });
    expect(service.getDocument(document.id)!.revision).toBe(document.revision);
    const currentPath = service.getDocument(document.id)!.filePath;
    await expect(service.apply({ ...transaction, id: createId('tx'), clientOperationId: createId('op') }, { expectedDocumentFilePath: currentPath })).resolves.toMatchObject({ status: 'committed' });
  } finally {
    release(); await Promise.allSettled([saving, editing]); vi.restoreAllMocks();
    try { await service.flushRecovery(); } finally { await rm(root, { recursive: true, force: true }); }
  }
});
