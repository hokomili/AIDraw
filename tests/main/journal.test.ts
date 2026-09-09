import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, createId, createIllustrationDocument, createPixelDocument, nowIso, writePixels, type CanvasTransaction, type IllustrationDocument, type PathObject } from '@aidraw/core';
import { RecoveryJournal } from '@main/journal';
import type { DocumentCheckpointRecord } from '@common/contracts';

const temporaryPaths: string[] = [];
afterEach(async () => { await Promise.all(temporaryPaths.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

function journalPath(root: string, documentId: string): string {
  return join(root, `document-${createHash('sha256').update(documentId).digest('hex')}.jsonl`);
}

function pathTransaction(document: IllustrationDocument, id: string, pathData: string): CanvasTransaction {
  const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const timestamp = nowIso();
  const object: PathObject = {
    id, revision: 0, name: id, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id,
    layerId: layer.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: IDENTITY_TRANSFORM,
    type: 'path', pathData, closed: false, fillRule: 'nonzero', fill: { kind: 'none' },
    stroke: { paint: { kind: 'solid', color: '#000000' }, width: 1, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] },
  };
  return {
    id: `tx-${id}`, clientOperationId: `operation-${id}`, documentId: document.id, actor: HUMAN_ACTOR,
    label: id, createdAt: timestamp, operations: [{ kind: 'illustration.object.add', object }], playback: { mode: 'instant', speed: 1 },
  };
}

describe('crash recovery journal', () => {
  it('captures validated checkpoints with a snapshot and retains them through contiguous transaction replay', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-checkpoints-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Checkpoint source');
    const checkpoint: DocumentCheckpointRecord = { id: 'checkpoint-retained', documentId: document.id, name: 'Exact checkpoint', createdAt: nowIso(), createdBy: HUMAN_ACTOR, sourceRevision: document.revision, kind: 'manual', document: structuredClone(document) };
    const expected = structuredClone(checkpoint);
    const compact = journal.compact(document, undefined, [checkpoint]);
    checkpoint.name = 'Caller changed its copy';
    checkpoint.document.name = 'Caller changed artwork';
    await compact;
    await journal.append(document.id, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Newer artwork', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Current edited document' }] });
    await appendFile(journalPath(root, document.id), '{incomplete\n');
    const recovered = await journal.recoverWorkspace();
    expect(recovered.documents[0]).toMatchObject({ name: 'Current edited document', revision: 1 });
    expect(recovered.documentCheckpoints[document.id]).toEqual([expected]);
    expect(recovered.checkpointRecoveryWarnings).toEqual([]);
  });

  it('refuses invalid checkpoint compaction without replacing the last good journal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-checkpoint-refusals-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Checkpoint source');
    const checkpoint: DocumentCheckpointRecord = { id: 'checkpoint-good', documentId: document.id, name: 'Good', createdAt: nowIso(), createdBy: HUMAN_ACTOR, sourceRevision: 0, kind: 'manual', document: structuredClone(document) };
    await journal.compact(document, undefined, [checkpoint]);
    const original = await readFile(journalPath(root, document.id), 'utf8');
    for (const bad of [
      [checkpoint, checkpoint],
      [{ ...checkpoint, documentId: 'different-document' }],
      [{ ...checkpoint, sourceRevision: 1 }],
      [{ ...checkpoint, document: { ...document, revision: 1 } }],
      [{ ...checkpoint, unexpected: true }],
      Array.from({ length: 33 }, (_, index) => ({ ...checkpoint, id: `checkpoint-${index}` })),
    ]) {
      await expect(journal.compact(document, undefined, bad)).rejects.toThrow('Recovery checkpoints');
      expect(await readFile(journalPath(root, document.id), 'utf8')).toBe(original);
    }
  });

  it('preserves a native-archive checkpoint whose source revision belongs to another captured branch', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-checkpoint-branch-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Current branch');
    const captured = { ...structuredClone(document), revision: 7, name: 'Captured branch' };
    const checkpoint: DocumentCheckpointRecord = { id: 'checkpoint-captured-branch', documentId: document.id, name: 'Captured branch', createdAt: nowIso(), createdBy: HUMAN_ACTOR, sourceRevision: 7, kind: 'manual', document: captured };
    await journal.compact(document, undefined, [checkpoint]);
    const recovered = await journal.recoverWorkspace();
    expect(recovered.documents).toEqual([document]);
    expect(recovered.documentCheckpoints[document.id]).toEqual([checkpoint]);
    expect(recovered.checkpointRecoveryWarnings).toEqual([]);
  });

  it('isolates corrupt checkpoint records from valid checkpoints and recoverable artwork', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-checkpoint-corruption-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Preserved artwork');
    const checkpoint: DocumentCheckpointRecord = { id: 'checkpoint-good', documentId: document.id, name: 'Good', createdAt: nowIso(), createdBy: HUMAN_ACTOR, sourceRevision: 0, kind: 'manual', document: structuredClone(document) };
    await journal.compact(document, undefined, [checkpoint]);
    const snapshot = JSON.parse(await readFile(journalPath(root, document.id), 'utf8')) as Record<string, unknown>;
    for (const corrupt of [[checkpoint, { ...checkpoint, id: 'checkpoint-bad', document: { ...document, revision: 1 } }], [checkpoint, checkpoint], 'invalid-index']) {
      await writeFile(journalPath(root, document.id), `${JSON.stringify({ ...snapshot, checkpoints: corrupt })}\n`);
      const recovered = await journal.recoverWorkspace();
      expect(recovered.documents).toEqual([document]);
      expect(recovered.documentCheckpoints[document.id]).toEqual(Array.isArray(corrupt) ? [checkpoint] : []);
      expect(recovered.checkpointRecoveryWarnings).toEqual([expect.stringContaining('invalid checkpoint data')]);
    }
  });

  it('flushes a scheduled compact before its owner may remove the journal root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Flush barrier');
    const compact = journal.compact(document); let flushed = false; const flush = journal.flush().then(() => { flushed = true; });
    await Promise.resolve(); expect(flushed).toBe(false);
    await flush; await expect(compact).resolves.toBeUndefined();
    expect(await journal.read(document.id)).toEqual([expect.stringContaining('"type":"snapshot"')]);
  });

  it('restores the latest snapshot and replays committed transactions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Before crash');
    await journal.compact(document);
    const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Rename', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Recovered drawing' }] };
    await journal.append(document.id, transaction);
    const recovered = await journal.recover();
    expect(recovered).toHaveLength(1); expect(recovered[0].name).toBe('Recovered drawing'); expect(recovered[0].dirty).toBe(true);
  });

  it('persists one exact document incarnation through compaction and transaction replay', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-incarnation-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Incarnation-bound recovery');
    const incarnationId = '4de7daee-c99d-4e76-b83a-76b53bcc739e';
    await journal.compact(document, incarnationId);
    await journal.append(document.id, {
      id: 'incarnation-replay-transaction', clientOperationId: 'incarnation-replay-operation', documentId: document.id,
      actor: HUMAN_ACTOR, label: 'Retain incarnation', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Incarnation retained' }],
    });
    const recovered = await journal.recoverWorkspace();
    expect(recovered.documentIncarnations).toEqual({ [document.id]: incarnationId });
    expect(recovered.documents).toEqual([expect.objectContaining({ id: document.id, name: 'Incarnation retained', revision: 1 })]);
  });

  it('preserves a compacted clean snapshot when no later transaction exists', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Clean restart');
    expect(document.dirty).toBe(false);
    await journal.compact(document);

    const recovered = await journal.recover();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({ id: document.id, name: 'Clean restart', dirty: false });
  });

  it('removes both committed and temporary recovery state for an explicit discard', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Discard me');
    await journal.compact(document);
    await journal.remove(document.id);

    expect(await journal.read(document.id)).toEqual([]);
    expect(await journal.recover()).toEqual([]);
  });

  it('keeps the last good snapshot when a trailing agent transaction is malformed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createPixelDocument('sprite', 'Good sprite snapshot');
    await journal.compact(document);
    const asset = document.pixelAssets[document.activeAssetId];
    const malformed = {
      id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR,
      label: 'Malformed nested sprite', createdAt: nowIso(),
      operations: [{ kind: 'pixel.asset.replace', asset: { ...asset, cels: { broken: { id: 'broken' } } } }],
    } as unknown as CanvasTransaction;
    await appendFile(journalPath(root, document.id), `${JSON.stringify({ type: 'transaction', transaction: malformed })}\n`, 'utf8');

    const recovered = await journal.recover();
    expect(recovered).toHaveLength(1);
    expect(recovered[0].name).toBe('Good sprite snapshot');
  });

  it('confines untrusted document IDs to hashed files for compact, append, recovery, and discard', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'aidraw-recovery-confinement-')); temporaryPaths.push(parent);
    const root = join(parent, 'recovery'); const escaped = join(parent, 'escaped.jsonl'); await writeFile(escaped, 'sentinel', 'utf8');
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Confined recovery'); document.id = '../escaped';
    await journal.compact(document);
    const transaction: CanvasTransaction = {
      id: 'recovery-confined-transaction', clientOperationId: 'recovery-confined-operation', documentId: document.id,
      actor: HUMAN_ACTOR, label: 'Recover confined edit', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Confined recovered edit' }],
    };
    await journal.append(document.id, transaction); await journal.compactWorkspace([document.id], document.id);

    expect(await readFile(escaped, 'utf8')).toBe('sentinel');
    expect((await readdir(root)).sort()).toEqual([`document-${createHash('sha256').update(document.id).digest('hex')}.jsonl`, 'workspace.json'].sort());
    const recovered = await journal.recoverWorkspace();
    expect(recovered).toMatchObject({ activeDocumentId: document.id, documents: [{ id: document.id, name: 'Confined recovered edit', revision: 1, dirty: true }] });

    await journal.remove(document.id);
    expect(await readFile(escaped, 'utf8')).toBe('sentinel'); expect(await readdir(root)).toEqual(['workspace.json']);
  });

  it('keeps case-distinct imported document IDs independent on case-insensitive filesystems', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-case-identity-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const upper = createIllustrationDocument('Uppercase identity'); const lower = createIllustrationDocument('Lowercase identity');
    upper.id = 'Imported-Case-Identity'; lower.id = 'imported-case-identity';
    await journal.compact(upper); await journal.compact(lower);
    expect((await readdir(root)).sort()).toEqual([basename(journalPath(root, upper.id)), basename(journalPath(root, lower.id))].sort());
    expect((await journal.recover()).map(({ id }) => id).sort()).toEqual([upper.id, lower.id].sort());
  });

  it('recovers a contiguous committed prefix from a torn line and never skips across the gap', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-torn-line-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Before torn append'); await journal.compact(document);
    const transaction = (id: string, name: string): CanvasTransaction => ({
      id, clientOperationId: `${id}-operation`, documentId: document.id, actor: HUMAN_ACTOR,
      label: name, createdAt: nowIso(), operations: [{ kind: 'document.rename', name }],
    });
    const first = transaction('recovery-prefix-first', 'Recovered committed prefix'); await journal.append(document.id, first);
    const path = journalPath(root, document.id); await appendFile(path, '{"type":"transaction"', 'utf8');
    expect(await journal.recover()).toEqual([expect.objectContaining({ id: document.id, name: 'Recovered committed prefix', revision: 1, dirty: true })]);

    const afterGap = transaction('recovery-after-gap', 'Must not cross torn record');
    await appendFile(path, `\n${JSON.stringify({ type: 'transaction', transaction: afterGap })}\n`, 'utf8');
    expect(await journal.recover()).toEqual([expect.objectContaining({ id: document.id, name: 'Recovered committed prefix', revision: 1, dirty: true })]);
  });

  it('rejects invalid recovery writes without changing the last good journal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-write-policy-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Recovery write policy'); await journal.compact(document);
    const before = await readFile(journalPath(root, document.id));
    const invalid = {
      id: 'recovery-invalid', clientOperationId: 'recovery-invalid-operation', documentId: document.id,
      actor: HUMAN_ACTOR, label: '', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Invalid' }],
    } as CanvasTransaction;
    const crossDocument = { ...invalid, label: 'Cross document', documentId: 'document-other' };
    const nonJson = {
      ...invalid, label: 'Non-JSON recovery transaction',
      operations: [{ kind: 'document.rename', name: 'Invalid', nonJson: 1n }],
    } as unknown as CanvasTransaction;
    await expect(journal.append(document.id, invalid)).rejects.toThrow('invalid or belongs to another document');
    await expect(journal.append(document.id, crossDocument)).rejects.toThrow('invalid or belongs to another document');
    await expect(journal.append(document.id, nonJson)).rejects.toThrow('must be JSON-serializable');
    expect(await readFile(journalPath(root, document.id))).toEqual(before);
  });

  it('uses exact native topology for strict journal writes and replay while retaining valid compact arcs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-native-path-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const document = createIllustrationDocument('Native path recovery'); await journal.compact(document);
    const path = journalPath(root, document.id); const snapshot = await readFile(path);
    const collapsed = pathTransaction(document, 'collapsed-recovery-path', 'M0 0 A10 10 0 0 1 0.000001 0');
    await expect(journal.append(document.id, collapsed)).rejects.toThrow('Recovery transaction is invalid');
    const eccentricCollapsed = pathTransaction(document, 'eccentric-collapsed-recovery-path', 'M0 0 A1 1000 0 0 0 0 0.00001');
    await expect(journal.append(document.id, eccentricCollapsed)).rejects.toThrow('Recovery transaction is invalid');
    expect(await readFile(path)).toEqual(snapshot);

    const compact = pathTransaction(document, 'compact-recovery-path', 'M0 0 A1 2 0 013 4');
    await expect(journal.append(document.id, compact)).resolves.toBeUndefined();
    expect(await journal.recover()).toEqual([expect.objectContaining({
      id: document.id, revision: 1,
      objects: { 'compact-recovery-path': expect.objectContaining({ pathData: 'M0 0 A1 2 0 013 4' }) },
    })]);

    await journal.compact(document);
    await appendFile(path, `${JSON.stringify({ type: 'transaction', transaction: collapsed })}\n`, 'utf8');
    const afterInvalid = { ...compact, id: 'tx-after-invalid-native-path', clientOperationId: 'operation-after-invalid-native-path', operations: [{ kind: 'document.rename' as const, name: 'Must not cross invalid path' }] };
    await appendFile(path, `${JSON.stringify({ type: 'transaction', transaction: afterInvalid })}\n`, 'utf8');
    expect(await journal.recover()).toEqual([expect.objectContaining({ id: document.id, name: 'Native path recovery', revision: 0, objects: {} })]);
  });

  it('reopens a legacy safe-name journal and migrates it to the hashed filename on compaction', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-legacy-')); temporaryPaths.push(root);
    const document = createIllustrationDocument('Legacy recovery snapshot'); await mkdir(root, { recursive: true });
    const legacyPath = join(root, `${document.id}.jsonl`); await writeFile(legacyPath, `${JSON.stringify({ type: 'snapshot', document })}\n`, 'utf8');
    const journal = new RecoveryJournal(root);
    const transaction: CanvasTransaction = {
      id: 'legacy-recovery-transaction', clientOperationId: 'legacy-recovery-operation', documentId: document.id,
      actor: HUMAN_ACTOR, label: 'Legacy recovery edit', createdAt: nowIso(), operations: [{ kind: 'document.rename', name: 'Legacy journal recovered' }],
    };
    await journal.append(document.id, transaction);
    const recoveredWorkspace = await journal.recoverWorkspace();
    const legacyIncarnation = recoveredWorkspace.documentIncarnations[document.id];
    expect(legacyIncarnation).toMatch(/^[0-9a-f]{64}$/);
    expect((await journal.recoverWorkspace()).documentIncarnations[document.id]).toBe(legacyIncarnation);
    const recovered = recoveredWorkspace.documents; expect(recovered).toEqual([expect.objectContaining({ id: document.id, name: 'Legacy journal recovered', revision: 1 })]);
    await journal.compact(recovered[0], legacyIncarnation);
    expect(await readdir(root)).toEqual([`document-${createHash('sha256').update(document.id).digest('hex')}.jsonl`]);
    expect(await journal.recover()).toEqual([expect.objectContaining({ id: document.id, name: 'Legacy journal recovered', revision: 1 })]);
  });

  it('uses workspace order only when the manifest exactly matches the writer contract', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-workspace-policy-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const first = createIllustrationDocument('First recovery tab'); const second = createIllustrationDocument('Second recovery tab');
    await journal.compact(first); await journal.compact(second); await journal.compactWorkspace([second.id, first.id], first.id);
    await expect(journal.recoverWorkspace()).resolves.toMatchObject({ activeDocumentId: first.id, documents: [{ id: second.id }, { id: first.id }] });

    const workspacePath = join(root, 'workspace.json');
    const invalid = [
      { version: 1, documentIds: [second.id], activeDocumentId: first.id },
      { version: 1, documentIds: [second.id, second.id], activeDocumentId: second.id },
      { version: 1, documentIds: [second.id, first.id], activeDocumentId: first.id, extra: true },
    ];
    for (const value of invalid) {
      await writeFile(workspacePath, JSON.stringify(value), 'utf8');
      const recovered = await journal.recoverWorkspace();
      expect(recovered.documents.map(({ id }) => id).sort()).toEqual([first.id, second.id].sort()); expect(recovered.activeDocumentId).toBeUndefined();
    }
  });

  it('isolates a malformed illustration snapshot without suppressing a valid sibling journal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-illustration-schema-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const valid = createIllustrationDocument('Valid recovery sibling'); const malformed = createIllustrationDocument('Malformed recovery sibling'); malformed.artboard.width = 0;
    await journal.compact(valid);
    await writeFile(journalPath(root, malformed.id), `${JSON.stringify({ type: 'snapshot', document: malformed })}\n`, 'utf8');
    await journal.compactWorkspace([malformed.id, valid.id], malformed.id);
    const recovered = await journal.recoverWorkspace();
    expect(recovered.documents).toEqual([expect.objectContaining({ id: valid.id, name: valid.name })]);
    expect(recovered.activeDocumentId).toBeUndefined();
  });

  it('isolates malformed normalized pixel content without suppressing a valid sibling journal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-pixel-schema-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const valid = createPixelDocument('sprite', 'Valid pixel recovery sibling'); const malformed = createPixelDocument('sprite', 'Malformed pixel recovery sibling');
    const sprite = malformed.pixelAssets[malformed.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite'); const cel = Object.values(sprite.cels)[0]; writePixels(cel, [{ x: 1, y: 2, index: 3 }]); Object.values(cel.chunks)[0].data = 'AAAA';
    await journal.compact(valid);
    await writeFile(journalPath(root, malformed.id), `${JSON.stringify({ type: 'snapshot', document: malformed })}\n`, 'utf8');
    await journal.compactWorkspace([malformed.id, valid.id], malformed.id);
    const recovered = await journal.recoverWorkspace();
    expect(recovered.documents).toEqual([expect.objectContaining({ id: valid.id, name: valid.name })]);
    expect(recovered.activeDocumentId).toBeUndefined();
  });

  it('isolates out-of-range persisted palette references without suppressing a valid sibling journal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-recovery-pixel-palette-')); temporaryPaths.push(root);
    const journal = new RecoveryJournal(root); const valid = createPixelDocument('sprite', 'Valid palette recovery sibling'); const malformed = createPixelDocument('sprite', 'Invalid palette recovery sibling');
    const sprite = malformed.pixelAssets[malformed.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite'); writePixels(Object.values(sprite.cels)[0], [{ x: 1, y: 2, index: malformed.palette.length }]);
    await journal.compact(valid);
    await writeFile(journalPath(root, malformed.id), `${JSON.stringify({ type: 'snapshot', document: malformed })}\n`, 'utf8');
    await journal.compactWorkspace([malformed.id, valid.id], malformed.id);
    const recovered = await journal.recoverWorkspace();
    expect(recovered.documents).toEqual([expect.objectContaining({ id: valid.id, name: valid.name })]);
    expect(recovered.activeDocumentId).toBeUndefined();
  });
});
