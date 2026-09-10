import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { HUMAN_ACTOR, createId, createIllustrationDocument, nowIso } from '@aidraw/core';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { writeNativeDocument } from '@main/persistence';

const fixtures: Array<{ root: string; service: DocumentService }> = [];
afterEach(async () => {
  for (const { root, service } of fixtures.splice(0)) {
    await service.flushRecovery();
    await rm(root, { recursive: true, force: true });
  }
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-native-open-job-'));
  const service = new DocumentService(new RecoveryJournal(join(root, 'recovery')), 'test');
  service.initialize(); fixtures.push({ root, service });
  const source = createIllustrationDocument('Valid source');
  const path = await writeNativeDocument(join(root, 'source.aidraw'), source, 'test');
  return { root, service, source, path };
}

async function rename(service: DocumentService, documentId: string) {
  await expect(service.apply({ id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label: 'Keep unsaved edit', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Unsaved canonical work' }] })).resolves.toMatchObject({ status: 'committed' });
}

describe('native open results for approved file jobs', () => {
  it.each(['missing', 'truncated', 'contradictory-manifest'] as const)('rejects %s input without replacing canonical work', async (kind) => {
    const { root, service, path } = await fixture();
    const target = join(root, `${kind}.aidraw`);
    if (kind === 'truncated') await writeFile(target, Buffer.from('PK\x03\x04truncated archive'));
    if (kind === 'contradictory-manifest') {
      const entries = unzipSync(await readFile(path));
      const manifest = JSON.parse(strFromU8(entries['manifest.json'])); manifest.name = 'Contradictory manifest name';
      entries['manifest.json'] = strToU8(JSON.stringify(manifest)); await writeFile(target, zipSync(entries));
    }
    const before = service.snapshot(); const canonical = service.getDocument(before.activeDocumentId!)!;
    const failure = await service.openForFileJob(target).then(() => undefined, (error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('Native document could not be opened:');
    expect((failure as Error).message).not.toContain(target);
    expect(service.getDocument(canonical.id)).toEqual(canonical);
    expect(service.snapshot()).toMatchObject({ activeDocumentId: before.activeDocumentId, documents: before.documents });
  });

  it('reports an actually opened native document as successful', async () => {
    const { service, source, path } = await fixture();
    await expect(service.openForFileJob(path)).resolves.toEqual({ opened: [path], warnings: [] });
    expect(service.getDocument(source.id)).toMatchObject({ id: source.id, filePath: path, dirty: false });
  });

  it('accepts already-open valid-path activation without replacing unsaved canonical content', async () => {
    const { service, source, path } = await fixture();
    await service.openForFileJob(path); await rename(service, source.id);
    const before = service.getDocument(source.id);
    service.create({ kind: 'illustration', name: 'Other active document' });
    await expect(service.openForFileJob(path)).resolves.toEqual({ opened: [], warnings: [] });
    expect(service.getDocument(source.id)).toEqual(before);
    expect(service.getActiveDocumentId()).toBe(source.id);
  });

  it('rejects a copied document identity without replacing the open dirty document', async () => {
    const { root, service, source, path } = await fixture();
    await service.openForFileJob(path); await rename(service, source.id);
    const before = service.getDocument(source.id);
    const copy = await writeNativeDocument(join(root, 'copy.aidraw'), { ...source, name: 'Conflicting copy' }, 'test');
    await expect(service.openForFileJob(copy)).rejects.toThrow(/already in use/);
    expect(service.getDocument(source.id)).toEqual(before);
  });

  it('rejects damaged bytes even when their path is already open', async () => {
    const { service, source, path } = await fixture();
    await service.openForFileJob(path); await rename(service, source.id);
    const before = service.getDocument(source.id);
    await writeFile(path, Buffer.from('damaged owned test file'));
    await expect(service.openForFileJob(path)).rejects.toThrow();
    expect(service.getDocument(source.id)).toEqual(before);
  });

  it('preserves advisory trace warnings on a successful native open', async () => {
    const { service, source, path } = await fixture();
    const entries = unzipSync(await readFile(path));
    entries['trace/transactions.jsonl'] = strToU8('{malformed advisory trace}\n');
    await writeFile(path, zipSync(entries));
    await expect(service.openForFileJob(path)).resolves.toEqual({ opened: [path], warnings: ['A malformed transaction trace entry was ignored.'] });
    expect(service.getDocument(source.id)).toMatchObject({ id: source.id, filePath: path, dirty: false });
  });

  it('retains native multi-file Open partial-success reporting', async () => {
    const { root, service, source, path } = await fixture();
    const missing = join(root, 'missing.aidraw');
    await expect(service.open([missing, path])).resolves.toEqual({ opened: [path], warnings: [expect.stringContaining(missing)] });
    expect(service.getActiveDocumentId()).toBe(source.id);
  });
});
