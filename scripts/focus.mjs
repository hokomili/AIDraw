import { statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const targets = process.argv.slice(2).map(path => relative(process.cwd(), resolve(path)));
if (!targets.length || targets.some(path => !/^tests[/\\](?!e2e(?:[/\\]|$))/.test(path) || !statSync(path, { throwIfNoEntry: false }))) {
  process.stderr.write('Choose a Vitest file or folder, e.g. npm run focus -- tests/mcp/studio.test.ts\n');
  process.exit(2);
}
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const result = spawnSync(process.execPath, [vitest, 'run', '--cache=false', ...targets], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
