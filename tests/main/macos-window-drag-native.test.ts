import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';

test.skipIf(process.platform !== 'darwin')('native drag refuses corridor escapes and releases once on failure without posting input', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-drag-no-post-'));
  try {
    const binary = join(root, 'probe');
    const compile = spawnSync('/usr/bin/xcrun', [
      'clang', '-fobjc-arc', '-fblocks', '-Wall', '-Wextra', '-Werror', '-O2',
      '-framework', 'AppKit', '-framework', 'ApplicationServices',
      resolve('tests/fixtures/macos-window-drag-no-post.m'), '-o', binary,
    ], { encoding: 'utf8', timeout: 30_000 });
    expect(compile.error).toBeUndefined();
    expect(compile.status, compile.stderr).toBe(0);
    const normal = spawnSync(binary, [], { encoding: 'utf8', timeout: 10_000 });
    expect(normal.status, normal.stderr).toBe(0);
    expect(normal.stdout).toContain('CORRIDOR_AND_RELEASE_PASS');
    const failure = spawnSync(binary, ['--fail'], { encoding: 'utf8', timeout: 10_000 });
    expect(failure.status, failure.stderr).toBe(2);
    expect(failure.stdout).toContain('EXIT_RELEASE_PASS');
    expect(failure.stderr).toContain('Synthetic admission failure');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
