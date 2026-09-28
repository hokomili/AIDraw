import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HUMAN_ACTOR, createId, nowIso } from '@aidraw/core';
import { expect, it } from 'vitest';
import { DocumentService } from '../../src/main/document-service';
import { RecoveryJournal } from '../../src/main/journal';

it('binds close confirmation to canonical edits, checkpoints and document incarnation while allowing a clean save', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-close-version-')); const service = new DocumentService(new RecoveryJournal(join(root, 'recovery')), '1.0.0'); service.initialize();
  try {
    const document = service.create({ kind: 'sprite', width: 16, height: 16, name: 'Close guard' }).activeDocument!;
    const before = service.getDocumentCloseVersion(document.id); expect(before).toBeTruthy();
    expect(await service.apply({ id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, documentId: document.id, label: 'Rename', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Changed' }] })).toMatchObject({ status: 'committed' });
    const edited = service.getDocumentCloseVersion(document.id); expect(edited).not.toBe(before);
    const revision = service.getDocument(document.id)!.revision; const checkpoint = await service.createCheckpoint(document.id, 'Retained work');
    const checkpointVersion = service.getDocumentCloseVersion(document.id); expect(checkpointVersion).not.toBe(edited); expect(service.getDocument(document.id)!.revision).toBe(revision);
    await service.deleteCheckpoint(document.id, checkpoint.id); expect(service.getDocumentCloseVersion(document.id)).toBe(edited);
    const path = join(root, 'drawing.aidraw'); await service.save(document.id, path); expect(service.getDocument(document.id)!.dirty).toBe(false); expect(service.getDocumentCloseVersion(document.id)).toBe(edited);
    await service.close(document.id); expect(service.getDocumentCloseVersion(document.id)).toBeUndefined(); await service.open([path]); expect(service.getDocument(document.id)?.revision).toBe(revision); expect(service.getDocumentCloseVersion(document.id)).not.toBe(edited);
  } finally {
    try { await service.flushRecovery(); } finally { await rm(root, { recursive: true, force: true }); }
  }
});
