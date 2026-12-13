import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { assertDevelopmentWorkspace, DEVELOPMENT_SLOT_MARKER, retireDevelopmentSlot } from '../../scripts/development-package.mjs';

const execute = promisify(execFile);
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'aidraw-dev-slot-'));
  roots.push(root);
  const output = join(root, 'out');
  const receiptDirectory = join(root, 'receipts');
  const generation = JSON.stringify({ policy: 'exclusive-output-root-v1' });
  await mkdir(join(output, 'AIDraw-darwin-arm64', 'AIDraw.app'), { recursive: true });
  await writeFile(join(output, 'AIDraw-darwin-arm64', 'AIDraw.app', 'generated'), 'old package');
  await writeFile(join(output, '.aidraw-package-generation.json'), generation);
  await writeFile(join(output, '.aidraw-package-build-input.json'), '{"source":"retained"}');
  await writeFile(join(output, DEVELOPMENT_SLOT_MARKER), JSON.stringify({
    schemaVersion: 1, workspace: root, outputDirectory: 'out',
    generationSha256: createHash('sha256').update(generation).digest('hex'),
  }));
  return { root, output, receiptDirectory, options: { workspace: root, receiptDirectory, processCommands: [] as string[] } };
}

describe('single Mac development package slot', () => {
  it('retires only the owned output, preserving its source receipts and adjacent locked app', async () => {
    const f = await fixture();
    await mkdir(join(f.root, 'locked'));
    await writeFile(join(f.root, 'locked', 'sentinel'), 'consumer');
    await expect(retireDevelopmentSlot(f.options)).resolves.toBe(true);
    await expect(readFile(join(f.root, 'locked', 'sentinel'), 'utf8')).resolves.toBe('consumer');
    await expect(readFile(join(f.receiptDirectory, 'retired-build-input.json'), 'utf8')).resolves.toContain('retained');
    await expect(readFile(join(f.output, DEVELOPMENT_SLOT_MARKER))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each(['running', 'preserved', 'unowned', 'changed-generation', 'unexpected-file', 'linked-manifest'])('refuses %s state without deleting package bytes', async (state) => {
    const f = await fixture();
    if (state === 'running') f.options.processCommands.push(`${f.output}/AIDraw-darwin-arm64/AIDraw.app/Contents/MacOS/AIDraw`);
    if (state === 'preserved') await writeFile(join(f.output, '.aidraw-preserve-package'), 'locked');
    if (state === 'unowned') await rm(join(f.output, DEVELOPMENT_SLOT_MARKER));
    if (state === 'changed-generation') await writeFile(join(f.output, '.aidraw-package-generation.json'), '{}');
    if (state === 'unexpected-file') await writeFile(join(f.output, 'user.aidraw'), 'user source');
    if (state === 'linked-manifest') {
      const manifest = join(f.output, '.aidraw-package-build-input.json');
      const target = join(f.root, 'private');
      await rm(manifest);
      await mkdir(target);
      await writeFile(join(target, 'input.json'), 'private file');
      try {
        await symlink(join(target, 'input.json'), manifest, 'file');
      } catch (error) {
        // Non-elevated Windows can still put a real junction at the manifest path.
        if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
        await symlink(target, manifest, 'junction');
      }
    }
    await expect(retireDevelopmentSlot(f.options)).rejects.toThrow(state === 'linked-manifest' ? 'manifest must be a regular file' : undefined);
    await expect(readFile(join(f.output, 'AIDraw-darwin-arm64', 'AIDraw.app', 'generated'), 'utf8')).resolves.toBe('old package');
  });

  it('refuses a symlinked slot and preserves its target', async () => {
    const f = await fixture();
    await rm(f.output, { recursive: true });
    await mkdir(join(f.root, 'locked'));
    await writeFile(join(f.root, 'locked', 'sentinel'), 'consumer');
    await symlink(join(f.root, 'locked'), f.output, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(retireDevelopmentSlot(f.options)).rejects.toThrow('plain directory');
    await expect(readFile(join(f.root, 'locked', 'sentinel'), 'utf8')).resolves.toBe('consumer');
  });

  it('rejects alternate package locations and linked worktrees', async () => {
    const f = await fixture();
    await writeFile(join(f.root, 'package.json'), '{"name":"aidraw"}');
    await execute('git', ['init', '-q'], { cwd: f.root });
    await expect(assertDevelopmentWorkspace(f.root, {})).resolves.toBeTruthy();
    await expect(assertDevelopmentWorkspace(f.root, { AIDRAW_FORGE_OUT_DIR: 'another-package' })).rejects.toThrow('one slot');
    const linked = join(f.root, 'linked');
    await mkdir(linked);
    await writeFile(join(linked, '.git'), `gitdir: ${join(f.root, '.git')}\n`);
    await expect(assertDevelopmentWorkspace(linked, {})).rejects.toThrow('primary checkout');
  });
});
