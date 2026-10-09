import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, lstat, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { filesystemCapacity, receiptCapacityPlan, ReceiptBudget } from './receipt-capacity.mjs';
import { ReceiptResolver, hashBytes, inspectFile, preserveBeforeCorrection } from './receipt-v2.mjs';
import { runReadOnlyNodeTool } from './receipt-readonly-tool.mjs';

test('read-only receipt children contain escaped outputs before preservation', async t => {
  const directory = process.env.AIDRAW_RECEIPT_READONLY_FIXTURE
    ? resolve(process.env.AIDRAW_RECEIPT_READONLY_FIXTURE)
    : resolve('.tmp', `receipt-readonly-native-${randomUUID()}`);
  const actual = await filesystemCapacity(directory);
  const plan = receiptCapacityPlan({ sourceBytes: 4096, sourceFiles: 2, blockBytes: actual.blockBytes });
  assert.ok(actual.availableBytes > plan.requiredFreeBytes + 1024 * 1024);
  const current = resolve(directory, 'current'), legacy = resolve(directory, 'legacy'), workspace = resolve(directory, 'source');
  for (const path of [current, legacy, workspace]) await mkdir(path, { recursive: true });
  const source = resolve(workspace, 'source.txt');
  await writeFile(source, 'original selected source\n', { flag: 'wx' });
  const immutable = Buffer.from('inherited fixture bytes\n');
  await writeFile(resolve(legacy, 'report.txt'), immutable, { flag: 'wx' });
  const original = { status: 'complete', commit: '1'.repeat(40), reports: ['report.txt'], reportHashes: { 'report.txt': hashBytes(immutable) }, actualReportInventory: { reportCount: 1 } };
  const genesisBytes = Buffer.from(`${JSON.stringify(original)}\n`);
  await writeFile(resolve(legacy, 'genesis.json'), genesisBytes, { flag: 'wx' });
  const genesis = { root: 'legacy', path: 'genesis.json', sha256: hashBytes(genesisBytes), bytes: genesisBytes.length, kind: 'legacy-v1', commit: original.commit, reportCount: 1 };
  const resolver = new ReceiptResolver({ roots: { legacy, current }, legacyAnchors: [genesis] });
  const budget = await ReceiptBudget.acquire(current, { sourceBytes: 4096, sourceFiles: 2 });
  const candidate = resolve(current, 'candidate'); await budget.check(); await mkdir(candidate);
  const run = (name, program) => runReadOnlyNodeTool(budget, { args: ['--input-type=module', '-e', program], cwd: workspace, name, outputDirectory: candidate, maximumBytes: 1024 * 1024 });

  await t.test('actual primary and descendant Node cache statuses are DISABLED', async () => {
    const result = await run('native-cache', `import {spawnSync} from 'node:child_process'; import assert from 'node:assert/strict'; const child=spawnSync(process.execPath,['--input-type=module','-e','process.stdout.write("descendant executed")'],{encoding:'utf8'}); process.stderr.write(child.stderr); assert.equal(child.status,0); process.stdout.write(child.stdout);`);
    assert.equal(result.passed, true);
    assert.equal(result.sideOutputs.primaryDisabled, true);
    assert.equal(result.sideOutputs.cacheStatuses.length, 2);
    assert.equal(new Set(result.sideOutputs.cacheStatuses.map(status => status.pid)).size, 2);
    assert.ok(result.sideOutputs.cacheStatuses.every(status => status.status === 'DISABLED' && status.actual.status === 3));
    assert.deepEqual(await readdir(result.sideOutputs.temporary), []);
  });
  await t.test('Node writes inside temporaries and outside them are refused before creation', async () => {
    const result = await run('node-write', `import assert from 'node:assert/strict'; import {writeFileSync,existsSync} from 'node:fs'; for(const path of [process.env.TMPDIR+'/cache', ${JSON.stringify(resolve(candidate, 'escaped-cache'))}]){ let code; try{writeFileSync(path,'escaped');}catch(error){code=error.code;} assert.ok(['EPERM','EACCES'].includes(code)); assert.equal(existsSync(path),false); }`);
    assert.equal(result.passed, true);
    assert.equal(result.sideOutputs.childWrittenBytes, 0);
    await assert.rejects(lstat(resolve(candidate, 'escaped-cache')), { code: 'ENOENT' });
  });
  await t.test('non-Node descendants inherit the same filesystem write refusal', async () => {
    const result = await run('nonnode-write', `import assert from 'node:assert/strict'; import {spawnSync} from 'node:child_process'; import {existsSync} from 'node:fs'; const child=spawnSync('/bin/sh',['-c','printf escaped > "$TMPDIR/nonnode-cache"'],{encoding:'utf8'}); assert.notEqual(child.status,0); assert.equal(existsSync(process.env.TMPDIR+'/nonnode-cache'),false); process.stdout.write(JSON.stringify({actualNonNodeExit:child.status,stderr:child.stderr}));`);
    assert.equal(result.passed, true);
    const report = JSON.parse(await readFile(resolve(candidate, 'nonnode-write-stdout.log'), 'utf8'));
    assert.equal(report.actualNonNodeExit, 1);
    assert.match(report.stderr, /Operation not permitted|Permission denied/);
  });
  await t.test('selected source writes are refused while parent receipt writes remain bounded', async () => {
    const originalSeal = await inspectFile(source);
    const result = await run('source-write', `import assert from 'node:assert/strict'; import {writeFileSync} from 'node:fs'; let code; try{writeFileSync('source.txt','changed');}catch(error){code=error.code;} assert.ok(['EPERM','EACCES'].includes(code));`);
    assert.equal(result.passed, true); await inspectFile(source, { ...originalSeal, physicalIdentity: originalSeal.signature });
    assert.equal(await readFile(source, 'utf8'), 'original selected source\n');
    assert.equal(JSON.parse(await readFile(resolve(candidate, 'source-write-completion.json'), 'utf8')).exitCode, 0);
  });
  await t.test('attempted251-file escape fails on its first write and all failure originals preserve normally', async () => {
    const result = await run('escape-251', `import {writeFileSync} from 'node:fs'; for(let i=0;i<251;i++)writeFileSync(process.env.TMPDIR+'/cache-'+i,'escaped');`);
    assert.equal(result.passed, false); assert.notEqual(result.exitCode, 0);
    assert.equal(result.sideOutputs.enforceableWriteBoundPassed, true);
    assert.deepEqual(await readdir(result.sideOutputs.temporary), []);
    assert.equal(budget.failed, true); await assert.rejects(budget.close(), /retained for preservation/);
    const before = await readdir(candidate);
    const preservation = await preserveBeforeCorrection(budget, resolver, genesis, { candidateDirectory: candidate, workspace, sources: ['source.txt'] });
    assert.equal(preservation.currentOriginalCount, before.length); assert.ok(before.length < 250);
    assert.equal(preservation.sourceOriginalCount, 1); assert.equal(preservation.inheritedProof.verifiedMembers, 1);
    for (const copy of preservation.copies) await inspectFile(resolve(current, copy.path), copy);
    await budget.close({ preservation });
    const copiedSource = preservation.copies.find(copy => copy.category === 'source-original');
    await writeFile(source, 'correction after verified preservation\n');
    assert.equal(await readFile(resolve(current, copiedSource.path), 'utf8'), 'original selected source\n');
    await assert.rejects(lstat(budget.lockPath), { code: 'ENOENT' });
    process.stdout.write(`${JSON.stringify({ retainedFixtureRoot: directory, cases: 5, attemptedEscapeFiles: 251, childWrittenFiles: 0, independentPreservedCopies: preservation.newIndependentCopies, currentCopies: preservation.currentOriginalCount, sourceCopies: 1, inheritedFixtureMembers: 1 })}\n`);
  });
});
