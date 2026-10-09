import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { setTimeout, clearTimeout } from 'node:timers';
import { RECEIPT_LIMITS } from './receipt-capacity.mjs';

// Commands must separately bound their filesystem outputs. This runner bounds
// combined stdout/stderr and records actual completion, including launch failure.
export async function runReceiptTool(budget, { command, args = [], cwd, env, name, outputDirectory = budget.directory, maximumBytes = RECEIPT_LIMITS.toolBytes }) {
  if (!/^[a-z0-9-]+$/.test(name) || !Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || maximumBytes > RECEIPT_LIMITS.toolBytes) throw new Error('Invalid bounded tool declaration.');
  outputDirectory = resolve(outputDirectory);
  if ((outputDirectory !== budget.directory && !outputDirectory.startsWith(`${budget.directory}${sep}`)) || await realpath(outputDirectory) !== outputDirectory) throw new Error('Tool output needs an existing real directory inside its receipt store.');
  if (budget.artifactBytes + maximumBytes + RECEIPT_LIMITS.manifestBytes > budget.plan.artifactBytes || budget.artifactFiles + 3 > budget.plan.artifactFiles) throw new Error('Tool output cannot fit the current artifact envelope.');
  await budget.check(maximumBytes + RECEIPT_LIMITS.manifestBytes);
  const startedAt = new Date().toISOString(), streams = { stdout: [], stderr: [] }, streamHash = createHash('sha256');
  let seenBytes = 0, capturedBytes = 0, overflow = false, launchError, timer;
  const child = spawn(command, args, { cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
  const capture = (channel, data) => {
    seenBytes += data.length;
    streamHash.update(Buffer.from(`${channel}:${data.length}:`)); streamHash.update(data);
    const remaining = Math.max(0, maximumBytes - capturedBytes);
    if (remaining) { streams[channel].push(data.subarray(0, remaining)); capturedBytes += Math.min(data.length, remaining); }
    if (seenBytes > maximumBytes && !overflow) {
      overflow = true;
      child.kill('SIGTERM');
      timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    }
  };
  child.stdout.on('data', (data) => capture('stdout', data));
  child.stderr.on('data', (data) => capture('stderr', data));
  child.on('error', (error) => { launchError = { code: error.code, message: error.message }; });
  const { code, signal } = await new Promise((complete) => child.on('close', (code, signal) => complete({ code, signal })));
  clearTimeout(timer);
  const record = { kind: 'receipt-v2-native-tool-completion', command, args, cwd, startedAt, completedAt: new Date().toISOString(), pid: child.pid ?? null, exitCode: code, signal, launchError: launchError ?? null, maximumBytes, seenBytes, capturedBytes, truncated: overflow, observedStreamSha256: streamHash.digest('hex'), passed: code === 0 && !signal && !launchError && !overflow, boundary: 'native child process; no VM or product acceptance inferred' };
  // Always retain failure output and its actual exit before reporting success/failure.
  await budget.write(resolve(outputDirectory, `${name}-stdout.log`), Buffer.concat(streams.stdout));
  await budget.write(resolve(outputDirectory, `${name}-stderr.log`), Buffer.concat(streams.stderr));
  await budget.json(resolve(outputDirectory, `${name}-completion.json`), record);
  if (!record.passed) budget.failed = true;
  return record;
}
