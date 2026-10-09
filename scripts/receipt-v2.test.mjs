import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { ReceiptBudget, RECEIPT_LIMITS, assertCapacity, filesystemCapacity, receiptCapacityPlan } from './receipt-capacity.mjs';
import { ReceiptResolver, hashBytes, inspectFile, preserveBeforeCorrection, publishCurrentIndex, sealDelta } from './receipt-v2.mjs';
import { runReceiptTool } from './receipt-tool-runner.mjs';

const execute = promisify(execFile);
const bytes = (value) => Buffer.from(`${JSON.stringify(value)}\n`);

test('receipt-v2 native infrastructure qualification', async (t) => {
  const directory = resolve('.tmp/receipt-v2-qualification-20261010', `native-cases-${randomUUID()}`);
  const actual = await filesystemCapacity(directory);
  assert.ok(actual.availableBytes > RECEIPT_LIMITS.minimumFreeBytes + 32 * 1024 * 1024);
  const current = resolve(directory, 'current'), legacy = resolve(directory, 'legacy'), workspace = resolve(directory, 'source');
  const selectedCandidate = resolve(current, 'only-mutable');
  for (const path of [current, legacy, workspace, resolve(current, 'manifests'), resolve(current, 'candidate'), selectedCandidate]) await mkdir(path, { recursive: true });
  await writeFile(resolve(workspace, 'source.txt'), 'selected current source\n', { flag: 'wx' });
  const reportHashes = {};
  for (let i = 0; i < 100; i++) {
    const name = `report-${i}.txt`, content = Buffer.from(`immutable ${i}\n`);
    await writeFile(resolve(legacy, name), content, { flag: 'wx' });
    reportHashes[name] = hashBytes(content);
  }
  const original = { status: 'complete', commit: '1'.repeat(40), reports: Object.keys(reportHashes), reportHashes, actualReportInventory: { reportCount: 100 } };
  const genesisBytes = bytes(original);
  await writeFile(resolve(legacy, 'genesis.json'), genesisBytes, { flag: 'wx' });
  const genesis = { root: 'legacy', path: 'genesis.json', sha256: hashBytes(genesisBytes), bytes: genesisBytes.length, kind: 'legacy-v1', commit: original.commit, reportCount: 100 };
  const resolver = new ReceiptResolver({ roots: { legacy, current }, legacyAnchors: [genesis] });
  const source = { path: 'source.txt', ...(await inspectFile(resolve(workspace, 'source.txt'))) };
  delete source.signature;
  const budget = await ReceiptBudget.acquire(current, { sourceBytes: 1024, sourceFiles: 1, artifactBytes: 1024 * 1024, artifactFiles: 100 });
  const member = async (name, content = name) => {
    const data = Buffer.from(content), path = `candidate/${name}`;
    await budget.write(resolve(current, path), data);
    return { root: 'current', path, sha256: hashBytes(data), bytes: data.length, category: 'observation' };
  };
  const raw = async (value, selectedHash) => {
    const data = bytes(value), sha256 = selectedHash ?? hashBytes(data);
    const ref = { root: 'current', path: `manifests/${sha256}.json`, sha256, kind: 'delta-v2' };
    await writeFile(resolve(current, ref.path), data, { flag: 'wx' });
    return ref;
  };
  let first, second, diamond, latest;

  await t.test('independent reserve, actual filesystem admission and writer exclusion', async () => {
    const reserve = await stat(budget.reservePath);
    assert.equal(reserve.size, RECEIPT_LIMITS.reserveBytes);
    assert.ok(reserve.blocks * 512 >= reserve.size);
    assert.equal(reserve.nlink, 1);
    await assert.rejects(ReceiptBudget.acquire(current), /already active/);
    const real = await filesystemCapacity(current);
    assert.ok(real.availableBytes >= assertCapacity(real, budget.plan, budget.allocatedBytes));
  });
  await t.test('valid inheritance and shared DAG membership count once', async () => {
    const a = await member('a.txt'), b = await member('b.txt');
    first = await sealDelta(budget, resolver, { predecessors: [genesis], members: [a], sources: [source] });
    second = await sealDelta(budget, resolver, { predecessors: [genesis], members: [b] });
    diamond = await sealDelta(budget, resolver, { predecessors: [first, second], members: [], sources: [source] });
    const proof = await resolver.verify(diamond, { workspace });
    assert.equal(proof.verifiedMembers, 102);
    assert.equal(proof.verifiedManifests, 4);
    assert.equal(proof.selectedSourcesVerified, 1);
    assert.deepEqual(proof.resolvedMembership.categories, { 'legacy-report': 100, observation: 2 });
  });
  await t.test('unsealed, mutable and missing references reject explicitly', async () => {
    await assert.rejects(resolver.resolve({ ...first, sha256: undefined }), /Unsealed/);
    await assert.rejects(resolver.resolve({ ...first, path: 'checkpoint-v2.json' }), /Mutable/);
    await assert.rejects(resolver.resolve({ ...genesis, sha256: '0'.repeat(64) }), /unadopted/);
    await assert.rejects(resolver.resolve({ root: 'current', path: `manifests/${'f'.repeat(64)}.json`, sha256: 'f'.repeat(64), kind: 'delta-v2' }), /ENOENT/);
  });
  await t.test('cyclic and conflicting graph membership reject', async () => {
    const cycleHash = '0'.repeat(64);
    const cycle = { root: 'current', path: `manifests/${cycleHash}.json`, sha256: cycleHash, kind: 'delta-v2' };
    await raw({ schemaVersion: 2, kind: 'aidraw-receipt-delta', predecessors: [cycle], members: [], sources: [] }, cycleHash);
    await assert.rejects(resolver.resolve(cycle), /Cyclic/);
    const conflicting = { root: 'current', path: 'candidate/a.txt', sha256: 'a'.repeat(64), bytes: 9, category: 'observation' };
    await assert.rejects(sealDelta(budget, resolver, { predecessors: [first], members: [conflicting] }), /Conflicting/);
    await assert.rejects(sealDelta(budget, resolver, { predecessors: [first], members: [{ ...conflicting, sha256: hashBytes(Buffer.from('a.txt')), bytes: 5, category: 'fixture' }] }), /Conflicting/);
  });
  await t.test('count/category discrepancies, duplicate entries and unsafe paths reject', async () => {
    const value = JSON.parse(await readFile(resolve(current, first.path), 'utf8'));
    const wrong = await raw({ ...value, resolvedMembership: { ...value.resolvedMembership, members: 1 } });
    await assert.rejects(resolver.resolve(wrong), /membership\/category/);
    const wrongCategory = await raw({ ...value, resolvedMembership: { ...value.resolvedMembership, categories: { 'legacy-report': 99, observation: 2 } } });
    await assert.rejects(resolver.resolve(wrongCategory), /membership\/category/);
    await assert.rejects(sealDelta(budget, resolver, { predecessors: [genesis], members: [{ root: 'current', path: 'candidate/oversized.bin', sha256: 'a'.repeat(64), bytes: RECEIPT_LIMITS.artifactBytes + 1, category: 'fixture' }] }), /artifact byte envelope/);
    const duplicate = await raw({ ...value, members: [...value.members, ...value.members] });
    await assert.rejects(resolver.resolve(duplicate), /Duplicate delta/);
    const unsafe = await raw({ ...value, members: [{ ...value.members[0], path: '../escape' }] });
    await assert.rejects(resolver.resolve(unsafe), /Unsafe/);
    const countBytes = bytes({ ...original, reports: original.reports.slice(1) });
    await writeFile(resolve(legacy, 'bad-count.json'), countBytes, { flag: 'wx' });
    const countRef = { ...genesis, path: 'bad-count.json', sha256: hashBytes(countBytes), bytes: countBytes.length };
    const badResolver = new ReceiptResolver({ roots: { legacy, current }, legacyAnchors: [countRef] });
    await assert.rejects(badResolver.resolve(countRef), /membership\/count/);
  });
  await t.test('missing, changed and aliased members cannot borrow a prior proof', async () => {
    const missing = { root: 'current', path: 'candidate/missing.txt', sha256: hashBytes(Buffer.from('good')), bytes: 4, category: 'fixture' };
    const ref = await sealDelta(budget, resolver, { predecessors: [genesis], members: [missing] });
    await assert.rejects(resolver.verify(ref), /ENOENT/);
    await writeFile(resolve(current, missing.path), 'evil', { flag: 'wx' });
    await assert.rejects(resolver.verify(ref), /mismatched/);
    await symlink(resolve(legacy, 'report-0.txt'), resolve(current, 'candidate/alias.txt'));
    const alias = await sealDelta(budget, resolver, { predecessors: [genesis], members: [{ root: 'current', path: 'candidate/alias.txt', sha256: reportHashes['report-0.txt'], bytes: Buffer.byteLength('immutable 0\n'), category: 'fixture' }] });
    await assert.rejects(resolver.verify(alias), /ELOOP|regular/);
    // A source proof is checked independently of retained report membership.
    await writeFile(resolve(workspace, 'source.txt'), 'drifted current source\n');
    await assert.rejects(resolver.verify(first, { workspace }), /mismatched/);
    await writeFile(resolve(workspace, 'source.txt'), 'selected current source\n');
  });
  await t.test('bounded deltas keep 50-checkpoint growth independent of history', async () => {
    latest = diamond;
    const lengths = [];
    for (let i = 0; i < 50; i++) {
      latest = await sealDelta(budget, resolver, { predecessors: [latest], members: [], sources: [source], phase: 'staged', checkpoint: i + 546, caseIdentity: 'focused infrastructure fixture' });
      lengths.push((await stat(resolve(current, latest.path))).size);
    }
    assert.ok(Math.max(...lengths) < 2048);
    assert.ok(Math.max(...lengths) - Math.min(...lengths) < 100);
    assert.equal((await resolver.verify(latest, { workspace })).verifiedMembers, 102);
    assert.ok(genesisBytes.length > 10 * Math.max(...lengths));
  });
  await t.test('per-filesystem worst-case budget, simultaneous consumers and low-space refusal', async () => {
    const plan = receiptCapacityPlan({ sourceBytes: 14311116, sourceFiles: 592, blockBytes: 4096 });
    assert.ok(plan.peakBytes > 839843532); // Includes larger real entry allowance and index rollback.
    assertCapacity({ device: 'fixture-a', availableBytes: plan.requiredFreeBytes, blockBytes: 4096 }, plan);
    assert.throws(() => assertCapacity({ device: 'fixture-a', availableBytes: plan.requiredFreeBytes - 1, blockBytes: 4096 }, plan), /capacity refused/);
    assert.throws(() => assertCapacity({ device: 'fixture-b', availableBytes: 0, blockBytes: 4096 }, plan), /fixture-b/);
    const denied = resolve(directory, 'capacity-denied');
    await assert.rejects(ReceiptBudget.acquire(denied, { capacity: async () => ({ ...actual, availableBytes: 0 }) }), /capacity refused/);
    await assert.rejects(stat(denied), /ENOENT/); // Refuse before the first write.
    budget.capacity = async () => ({ ...actual, availableBytes: 0 });
    await assert.rejects(budget.write(resolve(current, 'concurrent-consumer.txt'), Buffer.from('x')), /capacity refused/);
    await assert.rejects(stat(resolve(current, 'concurrent-consumer.txt')), /ENOENT/);
    budget.capacity = filesystemCapacity;
    await assert.rejects(budget.write(resolve(current, 'oversized.txt'), Buffer.alloc(budget.plan.artifactBytes + 1)), /artifact envelope/);
    await assert.rejects(budget.json(resolve(current, 'metadata-overflow.json'), { data: 'x'.repeat(RECEIPT_LIMITS.manifestBytes) }), /metadata envelope/);
  });
  await t.test('postcommit source proof, explicit legacy supersession and independent index rollback', async () => {
    await execute('git', ['init', '-q'], { cwd: workspace });
    const fixtureIdentity = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Receipt fixture', '-c', 'user.email=receipt-fixture@invalid'];
    await execute('git', [...fixtureIdentity, 'commit', '--allow-empty', '-qm', 'Fixture source parent'], { cwd: workspace });
    const parent = (await execute('git', ['rev-parse', 'HEAD'], { cwd: workspace, encoding: 'utf8' })).stdout.trim();
    await execute('git', ['add', 'source.txt'], { cwd: workspace });
    assert.equal((await resolver.verify(latest, { workspace, stage: true })).sourcePhase, 'staged');
    await execute('git', [...fixtureIdentity, 'commit', '-qm', 'Fixture source identity'], { cwd: workspace });
    const { stdout } = await execute('git', ['rev-parse', 'HEAD'], { cwd: workspace, encoding: 'utf8' });
    const commit = stdout.trim();
    const indexData = Buffer.from('frozen legacy index\n');
    await writeFile(resolve(legacy, 'index.json'), indexData, { flag: 'wx' });
    const legacyIndex = { root: 'legacy', path: 'index.json', sha256: hashBytes(indexData), bytes: indexData.length, category: 'legacy-index' };
    const complete = await sealDelta(budget, resolver, { predecessors: [latest], members: [], sources: [source], phase: 'complete', commit, sourceParent: parent, changedPaths: ['source.txt'] });
    const index = await publishCurrentIndex(budget, resolver, complete, { workspace, commit, parent, changedPaths: ['source.txt'], genesis, legacyIndex });
    assert.deepEqual(index.explicitlySupersedes, legacyIndex);
    assert.equal(index.proof.selectedSourcesVerified, 1);
    const priorBytes = await readFile(resolve(current, 'checkpoint-v2.json'));
    const otherComplete = await sealDelta(budget, resolver, { predecessors: [first], members: [], sources: [source], phase: 'complete', commit, sourceParent: parent, changedPaths: ['source.txt'] });
    await publishCurrentIndex(budget, resolver, otherComplete, { workspace, commit, parent, changedPaths: ['source.txt'], genesis, legacyIndex });
    await assert.rejects(publishCurrentIndex(budget, resolver, first, { workspace, commit, parent: '2'.repeat(40), changedPaths: ['source.txt'], genesis, legacyIndex }), /parent mismatch/);
    await assert.rejects(publishCurrentIndex(budget, resolver, first, { workspace, commit, parent, changedPaths: [], genesis, legacyIndex }), /changed-path/);
    assert.deepEqual(await readFile(resolve(current, `index-rollback-${budget.id}.json`)), priorBytes);
    await assert.rejects(resolver.resolve({ ...latest, path: 'checkpoint-v2.json' }), /Mutable/);
  });
  // The failed-write fixture is separate from intentionally malformed graph fixtures.
  // Preserve the exact current bytes before the test performs its source correction.
  await t.test('interrupted native write keeps its partial identity and blocks correction', async () => {
    const partial = resolve(selectedCandidate, 'partial.bin');
    let calls = 0;
    await assert.rejects(budget.write(partial, Buffer.alloc(128 * 1024, 7), {
      writeChunk: async (file, data, offset) => {
        if (calls++) throw Object.assign(new Error('Injected ENOSPC at the native write boundary'), { code: 'ENOSPC' });
        return file.write(data, offset, 31, offset);
      },
    }), { code: 'ENOSPC' });
    assert.equal((await stat(partial)).size, 31);
    assert.deepEqual(await readFile(partial), Buffer.alloc(31, 7));
    await assert.rejects(budget.write(resolve(current, 'forbidden-correction.txt'), Buffer.from('x')), /preservation/);
    await assert.rejects(budget.close(), /retained for preservation/);
  });
  await t.test('verify inheritance before independent current-original preservation', async () => {
    await writeFile(resolve(workspace, 'source.txt'), 'failed current source before correction\n');
    const missingBytes = bytes({ status: 'complete', commit: genesis.commit, reports: ['unavailable-immutable'], reportHashes: { 'unavailable-immutable': 'a'.repeat(64) } });
    await writeFile(resolve(legacy, 'missing-inherited.json'), missingBytes, { flag: 'wx' });
    const unavailable = { ...genesis, path: 'missing-inherited.json', sha256: hashBytes(missingBytes), bytes: missingBytes.length, reportCount: 1 };
    const unavailableResolver = new ReceiptResolver({ roots: { legacy, current }, legacyAnchors: [unavailable] });
    await assert.rejects(preserveBeforeCorrection(budget, unavailableResolver, unavailable, { candidateDirectory: selectedCandidate, workspace, sources: ['source.txt'] }), /ENOENT/);
    await assert.rejects(stat(resolve(current, `failure-${budget.id}`)), /ENOENT/);
    const result = await preserveBeforeCorrection(budget, resolver, latest, { candidateDirectory: selectedCandidate, workspace, sources: ['source.txt'] });
    assert.equal(result.inheritedProof.verifiedMembers, 102);
    assert.equal(result.newIndependentCopies, 2);
    assert.ok(result.inheritedImmutableReferences > 100);
    const copy = result.copies.find((item) => item.category === 'source-original');
    const copyPath = resolve(current, copy.path);
    const originalInfo = await stat(resolve(workspace, 'source.txt')), copiedInfo = await stat(copyPath);
    assert.notEqual(originalInfo.ino, copiedInfo.ino);
    assert.equal(copiedInfo.nlink, 1);
    await writeFile(resolve(workspace, 'source.txt'), 'corrected after preservation\n');
    await inspectFile(copyPath, copy);
    assert.equal(await readFile(copyPath, 'utf8'), 'failed current source before correction\n');
    await budget.close({ preservation: result });
    await assert.rejects(stat(budget.reservePath), /ENOENT/);
    await assert.rejects(stat(budget.lockPath), /ENOENT/);
    const correctionBudget = await ReceiptBudget.acquire(current, { artifactBytes: 4 * 1024 * 1024, artifactFiles: 4 });
    const failed = await sealDelta(correctionBudget, resolver, { predecessors: [latest], members: [], preservations: [result.reference], phase: 'failure-preserved' });
    const failedProof = await resolver.verify(failed, { inherited: true });
    assert.equal(failedProof.verifiedMembers, 105); // 102 inherited + two originals + their catalog.
    assert.equal(failedProof.resolvedMembership.categories['source-original'], 1);
    assert.equal(failedProof.resolvedMembership.categories['current-original'], 1);
    assert.equal(failedProof.selectedSourcesVerified, 0);
    assert.equal(failedProof.sourcePhase, 'inherited-membership');
    await assert.rejects(sealDelta(correctionBudget, resolver, { predecessors: [latest], members: [], sources: [], phase: 'complete' }), /omitted an inherited/);
    for (; correctionBudget.artifactFiles < correctionBudget.plan.artifactFiles;) await correctionBudget.write(resolve(current, `file-limit-${correctionBudget.artifactFiles}.bin`), Buffer.alloc(0));
    await assert.rejects(correctionBudget.write(resolve(current, 'file-overflow.bin'), Buffer.alloc(0)), /artifact envelope/);
    await correctionBudget.close();
  });
  process.stdout.write(`${JSON.stringify({ retainedNativeFixtureRoot: directory, sourceCopies: 1, candidateCopies: 1, inheritedReports: 100, chainCheckpoints: 50, lowSpace: 'injected capacity observation; real production statfs also enforced', interruptedWrite: 'injected ENOSPC after an actual 31-byte native write' })}\n`);
});

test('bounded native runner captures completion and preserves overflow before correction', async () => {
  const directory = resolve('.tmp/receipt-v2-qualification-20261010', `native-runner-${randomUUID()}`);
  const budget = await ReceiptBudget.acquire(directory, { artifactBytes: 4 * 1024 * 1024 });
  const candidate = resolve(directory, 'candidate');
  await mkdir(candidate);
  const good = await runReceiptTool(budget, { command: process.execPath, args: ['-e', 'process.stdout.write("stdout-original");process.stderr.write("stderr-original");'], cwd: directory, outputDirectory: candidate, name: 'passing', maximumBytes: 1024 });
  assert.equal(good.passed, true);
  assert.equal(good.exitCode, 0);
  assert.equal(good.truncated, false);
  assert.equal(await readFile(resolve(candidate, 'passing-stdout.log'), 'utf8'), 'stdout-original');
  assert.equal(await readFile(resolve(candidate, 'passing-stderr.log'), 'utf8'), 'stderr-original');
  const overflow = await runReceiptTool(budget, { command: process.execPath, args: ['-e', 'process.stdout.write(Buffer.alloc(32768,65));'], cwd: directory, outputDirectory: candidate, name: 'overflow', maximumBytes: 1024 });
  assert.equal(overflow.passed, false);
  assert.equal(overflow.truncated, true);
  assert.equal(overflow.capturedBytes, 1024);
  assert.ok(overflow.seenBytes > overflow.capturedBytes);
  assert.equal((await stat(resolve(candidate, 'overflow-stdout.log'))).size, 1024);
  assert.ok(overflow.exitCode !== undefined);
  await assert.rejects(budget.write(resolve(candidate, 'correction.txt'), Buffer.from('x')), /preservation/);
  const body = bytes({ status: 'complete', commit: '1'.repeat(40), reports: [], reportHashes: {} });
  await writeFile(resolve(directory, 'synthetic-genesis.json'), body, { flag: 'wx' });
  const ref = { root: 'legacy', path: 'synthetic-genesis.json', kind: 'legacy-v1', sha256: hashBytes(body), bytes: body.length, commit: '1'.repeat(40), reportCount: 0 };
  const resolver = new ReceiptResolver({ roots: { legacy: directory, current: directory }, legacyAnchors: [ref] });
  const preservation = await preserveBeforeCorrection(budget, resolver, ref, { candidateDirectory: candidate, workspace: directory, sources: [] });
  assert.equal(preservation.newIndependentCopies, 6);
  assert.equal(preservation.inheritedImmutableReferences, 1);
  await budget.close({ preservation });
});
