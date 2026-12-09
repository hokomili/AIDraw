import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_BUILD_INPUT_PATHS } from '../../scripts/package-build-input.mjs';
import { IPC } from '../../src/common/contracts';

const removedRuntimePaths = [
  'src/common/generation.ts',
  'src/common/generation-capabilities.ts',
  'src/main/credentials.ts',
  'src/main/secure-storage.ts',
  'src/main/provider-credentials.ts',
  'src/main/generation-manager.ts',
  'src/main/generation-provider-runner.ts',
  'src/main/generation-e2e.ts',
  'src/main/pixel-generation-e2e.ts',
] as const;

describe('native drawing product boundary', () => {
  it('publishes a byte-exact reproducible source-subject manifest generator', () => {
    const script = resolve('scripts/source-subject-manifest.mjs');
    const manifest = execFileSync(process.execPath, [script, 'manifest'], { cwd: process.cwd(), maxBuffer: 16 * 1024 * 1024 });
    const repeated = execFileSync(process.execPath, [script, 'manifest'], { cwd: process.cwd(), maxBuffer: 16 * 1024 * 1024 });
    const summary = JSON.parse(execFileSync(process.execPath, [script, 'summary'], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })) as {
      version: number; encoding: string; ordering: string; recordFormat: string; finalNewline: boolean; clean: boolean; entries: number; bytes: number; sha256: string;
    };
    expect(repeated.equals(manifest)).toBe(true);
    if (manifest.length > 0) expect(manifest.at(-1)).toBe(0x0a);
    expect(summary).toMatchObject({
      version: 1,
      encoding: 'UTF-8',
      ordering: 'ascending raw UTF-8 path bytes',
      finalNewline: manifest.length > 0,
      bytes: manifest.byteLength,
      sha256: createHash('sha256').update(manifest).digest('hex'),
    });
    expect(summary.clean).toBe(summary.entries === 0);
    expect(summary.recordFormat).toBe('<XY>\\t<file|symlink|deleted>\\t<byteLength>\\t<sha256>\\t<path>\\n');
    const lines = manifest.length === 0 ? [] : manifest.toString('utf8').slice(0, -1).split('\n');
    expect(summary.entries).toBe(lines.length);
    const paths = lines.map((line) => {
      const fields = line.split('\t');
      expect(fields).toHaveLength(5);
      expect(fields[0]).toHaveLength(2);
      expect(['file', 'symlink', 'deleted']).toContain(fields[1]);
      expect(Number.isSafeInteger(Number(fields[2]))).toBe(true);
      expect(fields[3]).toMatch(/^[0-9a-f]{64}$/u);
      return fields[4];
    });
    expect(paths).toEqual([...paths].sort((left, right) => Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'))));
  });

  it('builds packages from runtime inputs only, not documentation', () => {
    expect(PACKAGE_BUILD_INPUT_PATHS).toContain('src');
    expect(PACKAGE_BUILD_INPUT_PATHS).toContain('packages');
    expect(PACKAGE_BUILD_INPUT_PATHS).toContain('index.html');
    expect(PACKAGE_BUILD_INPUT_PATHS).not.toContain('docs');
    expect(PACKAGE_BUILD_INPUT_PATHS).not.toContain('README.md');
  });

  it('ships no content-provider SDK or provider/protected-storage runtime', async () => {
    const manifest = JSON.parse(await readFile(resolve('package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      expect(manifest[field] ?? {}).not.toHaveProperty('openai');
    }
    await Promise.all(removedRuntimePaths.map(async (path) => {
      await expect(access(resolve(path))).rejects.toMatchObject({ code: 'ENOENT' });
    }));
  });

  it('exposes a stable no-secret MCP bridge and no provider or credential lifecycle IPC', () => {
    const channels = Object.values(IPC);
    expect(channels.filter((channel) => /provider|generation|credential|rotate|revoke|secure-storage/i.test(channel))).toEqual([]);
    expect(IPC).toMatchObject({ mcpConnection: 'aidraw:mcp:connection', agentClientSetup: 'aidraw:mcp:agent-client-setup' });
  });
});
