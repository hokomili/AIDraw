import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import process from 'node:process';
import { PACKAGE_GENERATION_MARKER } from './package-output-policy.mjs';

const execute = promisify(execFile);
export const DEVELOPMENT_SLOT_MARKER = '.aidraw-development-slot.json';
const PRESERVE_MARKER = '.aidraw-preserve-package';
const digest = (text) => createHash('sha256').update(text).digest('hex');
const missing = (error) => error?.code === 'ENOENT';

async function plainDirectory(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Expected a plain directory: ${path}`);
}

export async function assertDevelopmentWorkspace(workspace, environment = process.env) {
  const root = await realpath(workspace);
  const { stdout } = await execute('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root });
  if (await realpath(dirname(stdout.trim())) !== root) {
    throw new Error('Mac development packaging uses the primary checkout only; linked worktrees must not create another app.');
  }
  const selected = environment.AIDRAW_FORGE_OUT_DIR;
  if (selected !== undefined && resolve(root, selected) !== join(root, 'out')) {
    throw new Error('Mac development packaging has one slot: out/. AIDRAW_FORGE_OUT_DIR cannot create another package.');
  }
  const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  if (metadata.name !== 'aidraw') throw new Error('Expected the AIDraw primary checkout.');
  return root;
}

export async function assertDevelopmentBuildLease() {
  const root = await assertDevelopmentWorkspace(process.cwd());
  if (process.env.AIDRAW_DEVELOPMENT_PACKAGE !== '1') throw new Error('Use npm run package or npm run make for the single Mac development slot.');
  const owner = JSON.parse(await readFile(join(root, '.aidraw-development-build.lock', 'owner.json'), 'utf8'));
  if (owner.workspace !== root || !Number.isSafeInteger(owner.pid) || owner.pid < 1) throw new Error('Invalid development build owner.');
  process.kill(owner.pid, 0);
}

/** Retire only a stopped generation previously owned by this runner. */
export async function retireDevelopmentSlot({ workspace, receiptDirectory, processCommands }) {
  const output = join(workspace, 'out');
  try { await plainDirectory(output); } catch (error) { if (missing(error)) return false; throw error; }
  const names = await readdir(output);
  if (names.includes(PRESERVE_MARKER)) throw new Error('This package is explicitly preserved; development replacement is refused.');
  const markerPath = join(output, DEVELOPMENT_SLOT_MARKER);
  const markerInfo = await lstat(markerPath).catch(() => null);
  if (!markerInfo?.isFile() || markerInfo.isSymbolicLink()) {
    throw new Error('Existing out/ is not an owned development slot. Preserve/reconcile it explicitly before packaging.');
  }
  const marker = JSON.parse(await readFile(markerPath, 'utf8'));
  const generationPath = join(output, PACKAGE_GENERATION_MARKER);
  const generationInfo = await lstat(generationPath);
  if (!generationInfo.isFile() || generationInfo.isSymbolicLink()) throw new Error('Development generation must be a regular file.');
  const generation = await readFile(generationPath, 'utf8');
  if (marker.schemaVersion !== 1 || marker.workspace !== workspace || marker.outputDirectory !== 'out'
    || marker.generationSha256 !== digest(generation)) throw new Error('Development slot identity does not match its generation.');
  if (processCommands.some((command) => command.includes(output + '/'))) {
    throw new Error('The development package is running or in use; stop its owned processes before rebuilding.');
  }
  const allowed = new Set([DEVELOPMENT_SLOT_MARKER, PACKAGE_GENERATION_MARKER, '.aidraw-package-build-input.json', 'make']);
  if (names.some((name) => !allowed.has(name) && !/^AIDraw-darwin-(arm64|x64)$/u.test(name))) {
    throw new Error('Unrecognized files in out/ require owner review; no package was deleted.');
  }
  await mkdir(receiptDirectory, { recursive: true });
  await writeFile(join(receiptDirectory, 'retired-generation.json'), generation, { flag: 'wx' });
  await writeFile(join(receiptDirectory, 'retired-slot.json'), JSON.stringify(marker, null, 2) + '\n', { flag: 'wx' });
  const inputPath = join(output, '.aidraw-package-build-input.json');
  const inputInfo = await lstat(inputPath).catch((error) => { if (missing(error)) return null; throw error; });
  if (inputInfo && (!inputInfo.isFile() || inputInfo.isSymbolicLink())) throw new Error('Build input manifest must be a regular file.');
  const inputs = await readFile(inputPath, 'utf8').catch((error) => {
    if (missing(error)) return null;
    throw error;
  });
  if (inputs !== null) await writeFile(join(receiptDirectory, 'retired-build-input.json'), inputs, { flag: 'wx' });
  await rm(output, { recursive: true });
  return true;
}

async function markSlot(workspace) {
  const output = join(workspace, 'out');
  let generation;
  try { await plainDirectory(output); generation = await readFile(join(output, PACKAGE_GENERATION_MARKER), 'utf8'); }
  catch (error) { if (missing(error)) return; throw error; }
  await writeFile(join(output, DEVELOPMENT_SLOT_MARKER), JSON.stringify({
    schemaVersion: 1, workspace, outputDirectory: 'out', generationSha256: digest(generation),
  }, null, 2) + '\n', { flag: 'wx' });
}

async function child(command, args, options) {
  return await new Promise((resolveChild, reject) => {
    const proc = spawn(command, args, { ...options, stdio: 'inherit' });
    proc.once('error', reject);
    proc.once('exit', (code, signal) => signal ? reject(new Error(`Packaging stopped by ${signal}.`)) : resolveChild(code ?? 1));
  });
}

export async function runPackage(mode, options = {}) {
  if (!['package', 'make'].includes(mode)) throw new Error('Expected package or make.');
  if (process.versions.node.split('.')[0] !== '24') throw new Error('Packaging requires Node 24.x.');
  const workspace = resolve(options.workspace ?? process.cwd());
  const environment = options.environment ?? process.env;
  const platform = options.platform ?? process.platform;
  const args = options.args ?? [];
  const forge = join(workspace, 'node_modules', '@electron-forge', 'cli', 'dist', 'electron-forge.js');
  if (platform !== 'darwin') {
    if (mode === 'make') {
      const preflight = await child(process.execPath, ['scripts/prepare-make-output.mjs'], { cwd: workspace, env: environment });
      if (preflight) return preflight;
    }
    const code = await child(process.execPath, [forge, mode, ...args], { cwd: workspace, env: environment });
    return code || await child(process.execPath, ['scripts/verify-package.mjs'], { cwd: workspace, env: environment });
  }
  if (args.length) throw new Error('Mac package arguments are not accepted; use the maintained workflow and one development slot.');
  const root = await assertDevelopmentWorkspace(workspace, environment);
  const lock = join(root, '.aidraw-development-build.lock');
  try { await mkdir(lock); } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another development package operation owns the slot, or an interrupted build needs owner review.');
    throw error;
  }
  try {
    await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, mode, workspace: root }) + '\n', { flag: 'wx' });
    const { stdout } = await execute('/bin/ps', ['-axo', 'command=']);
    const runId = new Date().toISOString().replaceAll(/[:.]/gu, '-') + '-' + process.pid;
    const receiptDirectory = join(root, 'test-results', 'development-packages', runId);
    await retireDevelopmentSlot({ workspace: root, receiptDirectory, processCommands: stdout.split('\n') });
    const env = { ...environment, AIDRAW_FORGE_OUT_DIR: 'out', AIDRAW_DEVELOPMENT_PACKAGE: '1' };
    let code;
    try { code = await child(process.execPath, [forge, mode], { cwd: root, env }); }
    finally { await markSlot(root); }
    if (code) return code;
    return await child(process.execPath, ['scripts/verify-package.mjs'], { cwd: root, env });
  } finally {
    await rm(lock, { recursive: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runPackage(process.argv[2], { args: process.argv.slice(3) }).then((code) => { process.exitCode = code; }).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
