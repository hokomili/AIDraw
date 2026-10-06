import { createElement, type ReactElement } from 'react';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, parseWorkspaceLayoutPreferences } from '../../src/common/workspace-layout';
import { INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING, WorkspaceLayoutPreferenceStore } from '../../src/main/workspace-layout-preference-store';
import { MapSetupDisclosure } from '../../src/renderer/components/MapSetupDisclosure';
import { useEditorStore } from '../../src/renderer/store';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void), deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (previous?.length === deps.length && previous.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    hooks.values[index] = deps;
    hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); });
  },
}));
const directories: string[] = [], originalState = useEditorStore.getState();
afterEach(async () => {
  hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear();
  useEditorStore.setState(originalState, true); vi.unstubAllGlobals();
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});
const legacy = { inspectorCollapsed: true, inspectorExpandedWidth: 472, mapSetupExpanded: true, inspectorPanel: 'animation' as const };
const earlier = (level: number) => ({ ...legacy, ...(level >= 1 ? { paletteCyclesExpanded: false } : {}), ...(level >= 2 ? { tilesetSetupExpanded: false } : {}) });
const choice = (guides: boolean, cycles = false, tileset = false) => ({ ...legacy, paletteCyclesExpanded: cycles, tilesetSetupExpanded: tileset, illustrationGuidesExpanded: guides });
const triples = [[false, false, false], [false, false, true], [false, true, false], [false, true, true], [true, false, false], [true, false, true], [true, true, false], [true, true, true]] as const;
const legacyIntents = [[false, 0], [false, 1], [false, 2], [true, 0], [true, 1], [true, 2]] as const;
async function file() { const directory = await mkdtemp(join(tmpdir(), 'aidraw-illustration-guides-disclosure-')); directories.push(directory); return join(directory, 'settings', 'workspace-layout.json'); }
async function seed(path: string, value: unknown) { await mkdir(dirname(path), { recursive: true }); const bytes = JSON.stringify(value); await writeFile(path, bytes); return bytes; }
function renderer(expanded: boolean, refused = false) {
  const save = vi.fn(async (preferences: unknown) => refused ? { saved: false, message: 'Guides disclosure save refused.' } : { saved: true, preferences });
  vi.stubGlobal('window', { aidraw: { setWorkspaceLayoutPreferences: save }, setTimeout: vi.fn() });
  useEditorStore.setState({ workspaceLayoutPreferences: choice(expanded), rightPanel: 'animation', toast: undefined });
  return { save, snapshot: useEditorStore.getState().snapshot };
}

describe('illustration guides disclosure preference contract', () => {
  it.each(triples)('admits guides %s with cycles %s and tileset %s', (guides, cycles, tileset) => {
    const value = choice(guides, cycles, tileset); expect(parseWorkspaceLayoutPreferences(value)).toEqual(value);
    expect(DEFAULT_WORKSPACE_LAYOUT_PREFERENCES).toEqual({ inspectorCollapsed: false, inspectorExpandedWidth: 318, mapSetupExpanded: false, inspectorPanel: 'layers' });
  });
  const malformed = [
    { ...legacy, illustrationGuidesExpanded: false },
    { ...legacy, paletteCyclesExpanded: false, illustrationGuidesExpanded: false },
    { ...choice(false), paletteCyclesExpanded: undefined },
    { ...choice(false), tilesetSetupExpanded: undefined },
    { ...choice(false), illustrationGuidesExpanded: 'false' },
    { ...choice(false), illustrationGuidesExpanded: null },
    { ...choice(false), extra: true },
    { ...choice(false), inspectorExpandedWidth: 519.5 },
  ];
  it.each(malformed)('refuses malformed explicit guides intent %# as a whole', value => {
    expect(() => parseWorkspaceLayoutPreferences(value)).toThrow('Invalid workspace layout preferences.');
  });
  it.each([1, 2, 3, 4, 5])('hydrates version %s without changing bytes or choosing guides disclosure', async version => {
    const preferences = version === 1 ? { inspectorCollapsed: true, inspectorExpandedWidth: 472 } : version === 2 ? { inspectorCollapsed: true, inspectorExpandedWidth: 472, mapSetupExpanded: true } : earlier(version - 3);
    const path = await file(), bytes = await seed(path, { version, preferences });
    const expected = { ...legacy, mapSetupExpanded: version >= 2, inspectorPanel: version >= 3 ? 'animation' : 'layers', ...(version >= 4 ? { paletteCyclesExpanded: false } : {}), ...(version >= 5 ? { tilesetSetupExpanded: false } : {}) };
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: expected });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each([false, true])('persists and restores guides %s as complete version six', async expanded => {
    const path = await file(), store = new WorkspaceLayoutPreferenceStore(path), value = choice(expanded);
    await expect(store.save(value)).resolves.toEqual(value);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 6, preferences: value });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: value });
  });
  const malformedFiles = [legacy, earlier(2), { ...choice(false), illustrationGuidesExpanded: undefined }, { ...choice(false), illustrationGuidesExpanded: 0 }, { ...choice(false), tilesetSetupExpanded: null }, { ...choice(false), unexpected: true }];
  it.each(malformedFiles)('refuses incomplete or malformed version six %# without partial hydration', async preferences => {
    const path = await file(), bytes = await seed(path, { version: 6, preferences }), store = new WorkspaceLayoutPreferenceStore(path);
    await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
    await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each([false, true])('refuses a guides %s value mislabeled as version five', async expanded => {
    const path = await file(), bytes = await seed(path, { version: 5, preferences: choice(expanded) });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each(legacyIntents)('retains guides %s through level %s main intent while accepting its other changes', async (expanded, level) => {
    const path = await file(), store = new WorkspaceLayoutPreferenceStore(path); await store.save(choice(expanded));
    const next = { ...legacy, inspectorExpandedWidth: 504, ...(level >= 1 ? { paletteCyclesExpanded: true } : {}), ...(level >= 2 ? { tilesetSetupExpanded: true } : {}) };
    const expected = { ...choice(expanded, level >= 1, level >= 2), inspectorExpandedWidth: 504 };
    await expect(store.save(next)).resolves.toEqual(expected); expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 6, preferences: expected });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: expected });
  });
  it.each([false, true])('preserves prior version-five bytes on failed guides %s replacement and permits retry', async expanded => {
    const path = await file(), bytes = await seed(path, { version: 5, preferences: earlier(2) }); let fail = true;
    const store = new WorkspaceLayoutPreferenceStore(path, { replaceFile: async (source, destination) => { if (fail) throw new Error('Injected guides disclosure replacement failure.'); await rename(source, destination); } });
    await expect(store.save(choice(expanded))).rejects.toThrow('Injected guides disclosure replacement failure.');
    expect(await readFile(path, 'utf8')).toBe(bytes); await expect(store.bootstrap()).resolves.toEqual({ preferences: earlier(2) });
    fail = false; await expect(store.save(choice(expanded))).resolves.toEqual(choice(expanded));
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: choice(expanded) });
  });
  it.each(legacyIntents)('retains guides %s through level %s renderer intent without a document edit', (expanded, level) => {
    const f = renderer(expanded), next = { ...legacy, inspectorExpandedWidth: 504, ...(level >= 1 ? { paletteCyclesExpanded: true } : {}), ...(level >= 2 ? { tilesetSetupExpanded: true } : {}) };
    const expected = { ...choice(expanded, level >= 1, level >= 2), inspectorExpandedWidth: 504 };
    useEditorStore.getState().setWorkspaceLayoutPreferences(next);
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(expected); expect(f.save).toHaveBeenCalledExactlyOnceWith(expected);
    expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it.each([false, true])('keeps refused guides %s usable and permits explicit retry', async expanded => {
    const f = renderer(!expanded, true); useEditorStore.getState().setWorkspaceLayoutPreferences(choice(expanded));
    await vi.waitFor(() => expect(useEditorStore.getState().toast?.message).toBe('Guides disclosure save refused.'));
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(choice(expanded)); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
    f.save.mockResolvedValueOnce({ saved: true, preferences: choice(expanded) }); useEditorStore.getState().setWorkspaceLayoutPreferences(choice(expanded));
    expect(f.save).toHaveBeenCalledTimes(2);
  });
});

const appText = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), app = ts.createSourceFile('App.tsx', appText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'ArtboardInspector')!;
function nodes(root: ts.Node, predicate: (node: ts.Node) => boolean) { const result: ts.Node[] = []; const visit = (node: ts.Node) => { if (predicate(node)) result.push(node); ts.forEachChild(node, visit); }; visit(root); return result; }
function disclosure() {
  const section = nodes(panel, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(app) === 'MapSetupDisclosure' && node.openingElement.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === 'label' && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'Guides and snapping'))[0] as ts.JsxElement | undefined;
  expect(section).toBeDefined(); return section!;
}
function expression(section: ts.JsxElement, name: string) { const attribute = section.openingElement.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === name) as ts.JsxAttribute; return (attribute.initializer as ts.JsxExpression).expression!.getText(app); }
const evaluate = (value: string, context: Record<string, unknown>) => runInNewContext(ts.transpileModule('(' + value + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
describe('actual illustration guides workspace wiring', () => {
  it.each([undefined, false, true])('uses stored %s or the legacy expanded default', expanded => {
    const declaration = nodes(panel, node => ts.isVariableDeclaration(node) && node.name.getText(app) === 'illustrationGuidesExpanded')[0] as ts.VariableDeclaration | undefined;
    expect(declaration).toBeDefined(); const state = { workspaceLayoutPreferences: expanded === undefined ? earlier(2) : choice(expanded) };
    expect(evaluate(declaration!.initializer!.getText(app), { useEditorStore: (selector: (value: typeof state) => unknown) => selector(state) })).toBe(expanded ?? true);
  });
  it.each(['inspector', 'map setup', 'panel', 'cycles', 'tileset'])('merges the latest %s choice through the real renderer preference action', mode => {
    const f = renderer(true), selected = { ...choice(true), ...(mode === 'inspector' ? { inspectorCollapsed: false, inspectorExpandedWidth: 504 } : mode === 'map setup' ? { mapSetupExpanded: false } : mode === 'panel' ? { inspectorPanel: 'activity' as const } : mode === 'cycles' ? { paletteCyclesExpanded: true } : { tilesetSetupExpanded: true }) };
    const apply = vi.fn(async () => true); useEditorStore.setState({ workspaceLayoutPreferences: selected, rightPanel: selected.inspectorPanel, apply });
    evaluate(expression(disclosure(), 'onExpandedChange'), { useEditorStore })(false);
    expect(f.save).toHaveBeenCalledExactlyOnceWith({ ...selected, illustrationGuidesExpanded: false }); expect(apply).not.toHaveBeenCalled();
    expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it.each([[0, 8], [1, 0], [3, 10]])('reports %s guides and %s pixel tolerance with separate control IDs', (count, tolerance) => {
    const section = disclosure(), prefix = section.openingElement.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === 'idPrefix') as ts.JsxAttribute;
    expect((prefix.initializer as ts.StringLiteral).text).toBe('illustration-guides');
    expect(evaluate(expression(section, 'summary'), { guides: Array(count), snapSettings: { tolerance } })).toBe(count + ' guide' + (count === 1 ? '' : 's') + ' · ' + tolerance + 'px snap tolerance');
  });
  it('retains the existing guide/snapping field callbacks inside the disclosure and artboard drafts outside it', () => {
    const section = disclosure(), text = section.getText(app), outside = panel.getText(app).replace(text, '');
    for (const literal of ['Persistent guides', 'Add vertical guide', 'Add horizontal guide', 'guide.position', 'Guide color', 'Delete guide', 'Snapping', 'Snap grid size', 'Snap tolerance']) expect(text).toContain(literal);
    for (const literal of ['Artboard width', 'Artboard height', 'Artboard DPI', 'Reset artboard draft', 'Apply artboard']) { expect(text).not.toContain(literal); expect(outside).toContain(literal); }
    expect(text).not.toContain('expanded &&');
  });
  it.each([false, true])('names guides %s and retains its exact draft child through collapse and reopening', expanded => {
    const child = createElement('input', { key: 'guide-draft', defaultValue: 'unsubmitted guide position' }), change = vi.fn();
    const render = (value: boolean) => {
      hooks.cursor = 0;
      const tree = MapSetupDisclosure({ expanded: value, onExpandedChange: change, summary: '3 guides · 8px snap tolerance', label: 'Guides and snapping', idPrefix: 'illustration-guides', children: child });
      const elements = (node: any): ReactElement<any>[] => Array.isArray(node) ? node.flatMap(elements) : node?.props ? [node, ...elements(node.props.children)] : [];
      hooks.effects.splice(0).forEach(effect => effect()); const all = elements(tree);
      return { button: all.find(element => element.type === 'button')!.props, region: all.find(element => element.type === 'div' && element.props.ref)!.props };
    };
    const first = render(expanded); expect(first.button['aria-label']).toBe(expanded ? 'Hide guides and snapping' : 'Show guides and snapping');
    expect(first.button['aria-controls']).toBe('illustration-guides-controls'); expect(first.button['aria-describedby']).toBe('illustration-guides-summary'); expect(first.button['aria-expanded']).toBe(expanded);
    expect(first.region.id).toBe('illustration-guides-controls'); expect(first.region.hidden).toBe(!expanded); expect(first.region.children).toBe(child);
    expect(render(!expanded).region.children).toBe(child); expect(render(expanded).region.children).toBe(child);
    expect(child.key).toBe('guide-draft'); expect(child.props.defaultValue).toBe('unsubmitted guide position'); expect(change).not.toHaveBeenCalled();
  });
});
