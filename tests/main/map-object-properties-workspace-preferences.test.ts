import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, parseWorkspaceLayoutPreferences, type WorkspaceLayoutPreferences } from '../../src/common/workspace-layout';
import { INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING, MAX_WORKSPACE_LAYOUT_PREFERENCE_FILE_BYTES, WorkspaceLayoutPreferenceStore } from '../../src/main/workspace-layout-preference-store';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });
async function file() {
  const directory = await mkdtemp(join(tmpdir(), 'aidraw-map-object-disclosure-'));
  directories.push(directory);
  return join(directory, 'settings', 'workspace-layout.json');
}
const base = { inspectorCollapsed: true, inspectorExpandedWidth: 488, mapSetupExpanded: false, inspectorPanel: 'assets' as const };
const cycles = { ...base, paletteCyclesExpanded: false };
const tileset = { ...cycles, tilesetSetupExpanded: true };
const guides = { ...tileset, illustrationGuidesExpanded: false };
const layers = { ...guides, illustrationLayerFiltersExpanded: true };
const objects = { ...layers, illustrationObjectFiltersExpanded: false };
const text = { ...objects, illustrationTextStyleExpanded: true };
const shadow = { ...text, illustrationShadowExpanded: false };
const legacySamples: Array<[number, WorkspaceLayoutPreferences]> = [[3, base], [4, cycles], [5, tileset], [6, guides], [7, layers], [8, objects], [9, text], [10, shadow]];
const choice = (expanded: boolean) => ({ ...shadow, mapObjectPropertiesExpanded: expanded });
async function seed(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  const bytes = JSON.stringify(value); await writeFile(path, bytes);
  return bytes;
}

describe('private map-object property disclosure preferences', () => {
  it('admits only a complete boolean disclosure prefix and retains legacy omission', () => {
    for (const expanded of [false, true]) expect(parseWorkspaceLayoutPreferences(choice(expanded))).toEqual(choice(expanded));
    expect(parseWorkspaceLayoutPreferences(shadow)).toEqual(shadow);
    for (const value of [undefined, null, 'false', 0, {}, []]) expect(() => parseWorkspaceLayoutPreferences({ ...shadow, mapObjectPropertiesExpanded: value })).toThrow('Invalid workspace layout preferences.');
    for (const key of ['paletteCyclesExpanded', 'tilesetSetupExpanded', 'illustrationGuidesExpanded', 'illustrationLayerFiltersExpanded', 'illustrationObjectFiltersExpanded', 'illustrationTextStyleExpanded', 'illustrationShadowExpanded']) {
      const partial: Record<string, unknown> = choice(false); delete partial[key];
      expect(() => parseWorkspaceLayoutPreferences(partial)).toThrow('Invalid workspace layout preferences.');
    }
    expect(() => parseWorkspaceLayoutPreferences({ ...choice(true), unexpected: true })).toThrow('Invalid workspace layout preferences.');
  });
  it.each([false, true])('round-trips an explicit %s choice as bounded private version eleven', async expanded => {
    const path = await file(), selected = choice(expanded);
    await expect(new WorkspaceLayoutPreferenceStore(path).save(selected)).resolves.toEqual(selected);
    const bytes = await readFile(path);
    expect(JSON.parse(bytes.toString('utf8'))).toEqual({ version: 11, preferences: selected });
    expect(bytes.length).toBeLessThanOrEqual(MAX_WORKSPACE_LAYOUT_PREFERENCE_FILE_BYTES);
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: selected });
  });
  it.each(legacySamples)('hydrates version %s without rewriting, then promotes only an explicit property choice', async (version, preferences) => {
    const path = await file(), bytes = await seed(path, { version, preferences }), store = new WorkspaceLayoutPreferenceStore(path);
    await expect(store.bootstrap()).resolves.toEqual({ preferences });
    expect(await readFile(path, 'utf8')).toBe(bytes);
    const selected = { ...shadow, ...preferences, mapObjectPropertiesExpanded: false };
    await expect(store.save(selected)).resolves.toEqual(selected);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 11, preferences: selected });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: selected });
  });
  it('rejects mismatched new version tags as a whole, warns once, and preserves their bytes', async () => {
    for (const value of [{ version: 10, preferences: choice(false) }, { version: 11, preferences: shadow }, { version: 11, preferences: { ...choice(true), mapObjectPropertiesExpanded: 'true' } }]) {
      const path = await file(), bytes = await seed(path, value), store = new WorkspaceLayoutPreferenceStore(path);
      await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
      await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES });
      expect(await readFile(path, 'utf8')).toBe(bytes);
    }
  });
  it('preserves a chosen closed disclosure through every older layout and panel intent', async () => {
    const path = await file(), store = new WorkspaceLayoutPreferenceStore(path);
    await store.save(choice(false));
    for (const [, preferences] of legacySamples) {
      const intent = { ...preferences, inspectorExpandedWidth: 504, inspectorPanel: 'activity' as const }, expected = { ...choice(false), ...intent };
      await expect(store.save(intent)).resolves.toEqual(expected);
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 11, preferences: expected });
    }
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: { ...choice(false), inspectorExpandedWidth: 504, inspectorPanel: 'activity' } });
  });
  it('keeps version-ten bytes and cache on failed promotion and permits an explicit retry', async () => {
    const path = await file(), bytes = await seed(path, { version: 10, preferences: shadow }); let fail = true;
    const store = new WorkspaceLayoutPreferenceStore(path, { replaceFile: async (source, destination) => { if (fail) throw new Error('Injected property disclosure replacement failure.'); await rename(source, destination); } });
    await expect(store.save(choice(false))).rejects.toThrow('Injected property disclosure replacement failure.');
    expect(await readFile(path, 'utf8')).toBe(bytes);
    await expect(store.bootstrap()).resolves.toEqual({ preferences: shadow });
    expect((await readdir(dirname(path))).filter(name => name.endsWith('.tmp'))).toEqual([]);
    fail = false; await expect(store.save(choice(false))).resolves.toEqual(choice(false));
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: choice(false) });
  });
});
