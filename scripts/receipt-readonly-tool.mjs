import { Buffer } from 'node:buffer';
import { mkdir, lstat, readdir, realpath, readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { filesystemCapacity, RECEIPT_LIMITS } from './receipt-capacity.mjs';
import { hashBytes, inspectFile } from './receipt-v2.mjs';
import { runReceiptTool } from './receipt-tool-runner.mjs';

const PROFILE = Buffer.from('(version 1)\n(allow default)\n(deny file-write*)\n(allow file-write-data (literal "/dev/null"))\n');
const GUARD = fileURLToPath(new URL('./receipt-node-cache-guard.mjs', import.meta.url));
const MARKER = 'AIDRAW_RECEIPT_CACHE_STATUS ';

// For Node checks declaring zero filesystem writes. The OS policy also applies
// to non-Node descendants; stdout/stderr are captured separately by the parent.
export async function runReadOnlyNodeTool(budget, { args = [], cwd, env = {}, name, outputDirectory = budget.directory, maximumBytes = RECEIPT_LIMITS.toolBytes }) {
  if (process.platform !== 'darwin' || Number(process.versions.node.split('.')[0]) !== 24) throw new Error('Read-only receipt checks require the qualified Mac Node 24 runtime.');
  if (!/^[a-z0-9-]+$/.test(name) || !Array.isArray(args) || args.some(arg => typeof arg !== 'string')) throw new Error('Invalid read-only child declaration.');
  const workspace = await realpath(cwd);
  outputDirectory = resolve(outputDirectory);
  if (!outputDirectory.startsWith(`${budget.directory}${sep}`) && outputDirectory !== budget.directory) throw new Error('Read-only receipts must stay inside their store.');
  if (await realpath(outputDirectory) !== outputDirectory) throw new Error('Read-only receipt output contains an alias.');
  const temporaryParent = resolve(workspace, '.tmp/receipt-tool-temporaries');
  const temporary = resolve(temporaryParent, `${budget.id}-${name}`);
  if (temporary === budget.directory || temporary.startsWith(`${budget.directory}${sep}`)) throw new Error('Tool temporaries cannot be inside a receipt candidate/store.');
  const actual = await filesystemCapacity(temporary);
  if (actual.device !== budget.device) throw new Error('Tool temporary filesystem differs from its admitted receipt filesystem.');
  await budget.check(actual.blockBytes * 16);
  const profilePath = resolve(outputDirectory, `${name}-readonly.sb`);
  const guardBefore = await inspectFile(GUARD);
  const admission = { kind: 'receipt-readonly-side-output-admission', schemaVersion: 1, temporary, filesystem: actual, directoryAllocationAllowanceBytes: actual.blockBytes * 16, maximumChildWrittenBytes: 0, maximumChildWrittenFiles: 0, policy: 'macOS sandbox deny file-write*; only /dev/null data writes allowed; descendants inherit policy', profileSha256: hashBytes(PROFILE), nodeGuard: { path: GUARD, sha256: guardBefore.sha256, bytes: guardBefore.bytes }, cacheRequirement: 'native DISABLED in actual child', boundary: 'focused read-only source checks; no product acceptance' };
  await budget.json(resolve(outputDirectory, `${name}-side-output-admission.json`), admission);
  await budget.write(profilePath, PROFILE);
  await budget.check(actual.blockBytes * 16);
  budget.allocatedBytes += actual.blockBytes * 16; // Full entry allowance; no deletion credit.
  await mkdir(temporaryParent, { recursive: true, mode: 0o700 });
  if (await realpath(temporaryParent) !== temporaryParent || !(await lstat(temporaryParent)).isDirectory()) throw new Error('Tool temporary parent contains an alias.');
  await mkdir(temporary, { mode: 0o700 });
  if (await realpath(temporary) !== temporary || (await readdir(temporary)).length) throw new Error('Tool temporary directory is not real and empty.');
  const childEnv = { ...process.env, ...env, NODE_DISABLE_COMPILE_CACHE: '1', NODE_OPTIONS: `--import=${pathToFileURL(GUARD).href}`, TMPDIR: temporary, TMP: temporary, TEMP: temporary, AIDRAW_RECEIPT_TEMPORARY: temporary };
  const native = await runReceiptTool(budget, { command: '/usr/bin/sandbox-exec', args: ['-f', profilePath, process.execPath, ...args], cwd: workspace, env: childEnv, name, outputDirectory, maximumBytes });
  const stderr = await readFile(resolve(outputDirectory, `${name}-stderr.log`), 'utf8');
  const cacheStatuses = [];
  for (const line of stderr.split('\n')) {
    const at = line.indexOf(MARKER);
    if (at >= 0) {
      try { cacheStatuses.push(JSON.parse(line.slice(at + MARKER.length))); }
      catch { cacheStatuses.push({ status: 'UNPARSEABLE' }); }
    }
  }
  const primaryDisabled = cacheStatuses.some(status => status.kind === 'receipt-node-native-cache-status' && status.pid === native.pid && status.threadId === 0 && status.status === 'DISABLED' && status.actual?.status === 3);
  const allObservedDisabled = cacheStatuses.every(status => status.status === 'DISABLED' && status.actual?.status === 3);
  const temporaryContents = await readdir(temporary);
  const guardAfter = await inspectFile(GUARD, { sha256: guardBefore.sha256, bytes: guardBefore.bytes, physicalIdentity: guardBefore.signature });
  const bound = primaryDisabled && allObservedDisabled && temporaryContents.length === 0 && await realpath(temporary) === temporary && guardAfter.signature === guardBefore.signature;
  const passed = native.passed && bound;
  if (!passed) budget.failed = true;
  const sideOutputs = { kind: 'receipt-readonly-side-output-completion', schemaVersion: 1, nativePid: native.pid, nativeExitCode: native.exitCode, nativePassed: native.passed, primaryDisabled, allObservedDisabled, cacheStatuses, temporary, temporaryContents, childWrittenBytes: bound ? 0 : null, childWrittenFiles: bound ? 0 : null, enforceableWriteBoundPassed: bound, passed, boundary: 'actual OS write policy, native Node cache statuses and retained parent records; no product acceptance' };
  await budget.json(resolve(outputDirectory, `${name}-side-output-completion.json`), sideOutputs, { recovery: !passed });
  return { ...native, passed, sideOutputs };
}
