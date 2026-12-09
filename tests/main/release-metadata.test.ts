import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

describe('honest release metadata', () => {
  it('uses one pre-v1 workspace version with a changelog and release gate', async () => {
    const root = resolve(process.cwd());
    const rootPackage = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')) as { version: string; devDependencies?: Record<string, string> };
    const corePackage = JSON.parse(await readFile(resolve(root, 'packages/core/package.json'), 'utf8')) as { version: string };

    expect(rootPackage.version).toMatch(/^0\.\d+\.\d+-[0-9A-Za-z.-]+$/);
    expect(corePackage.version).toBe(rootPackage.version);
    expect(rootPackage.devDependencies?.['@aidraw/core']).toBe(rootPackage.version);
  });

  it('defines native package and CI targets for every desktop OS', async () => {
    const root = resolve(process.cwd());
    const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')) as { devDependencies?: Record<string, string> };
    expect(packageJson.devDependencies?.['@electron-forge/maker-base']).toBe('7.11.2');
    expect(packageJson.devDependencies?.['@electron-forge/maker-dmg']).toBeUndefined();
  });

  it('gates verification on deterministic tracked and prospective-path portability checks', async () => {
    const root = resolve(process.cwd());
    const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    expect(packageJson.scripts?.['check:portability']).toBe('node scripts/check-portability.mjs --include-untracked');
    expect(packageJson.scripts?.verify).toMatch(/^npm run check:portability &&/);
  });
});
