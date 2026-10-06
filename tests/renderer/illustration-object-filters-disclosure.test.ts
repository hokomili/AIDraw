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
const earlier = (level: number) => ({ ...legacy, ...(level >= 1 ? { paletteCyclesExpanded: false } : {}), ...(level >= 2 ? { tilesetSetupExpanded: false } : {}), ...(level >= 3 ? { illustrationGuidesExpanded: false } : {}), ...(level >= 4 ? { illustrationLayerFiltersExpanded: false } : {}) });
const choice = (filters: boolean, cycles = false, tileset = false, guides = false, layers = false) => ({ ...legacy, paletteCyclesExpanded: cycles, tilesetSetupExpanded: tileset, illustrationGuidesExpanded: guides, illustrationLayerFiltersExpanded: layers, illustrationObjectFiltersExpanded: filters });
const combinations = Array.from({ length: 32 }, (_, value) => [Boolean(value & 1), Boolean(value & 2), Boolean(value & 4), Boolean(value & 8), Boolean(value & 16)] as const);
const legacyIntents = [false, true].flatMap(expanded => [0, 1, 2, 3, 4].map(level => [expanded, level] as const));
async function file() { const directory = await mkdtemp(join(tmpdir(), 'aidraw-illustration-object-filters-disclosure-')); directories.push(directory); return join(directory, 'settings', 'workspace-layout.json'); }
async function seed(path: string, value: unknown) { await mkdir(dirname(path), { recursive: true }); const bytes = JSON.stringify(value); await writeFile(path, bytes); return bytes; }
function renderer(expanded: boolean, refused = false) {
  const save = vi.fn(async (preferences: unknown) => refused ? { saved: false, message: 'Object filters disclosure save refused.' } : { saved: true, preferences });
  vi.stubGlobal('window', { aidraw: { setWorkspaceLayoutPreferences: save }, setTimeout: vi.fn() });
  useEditorStore.setState({ workspaceLayoutPreferences: choice(expanded), rightPanel: 'animation', toast: undefined });
  return { save, snapshot: useEditorStore.getState().snapshot };
}

describe('illustration object filters disclosure preference contract', () => {
  it('retains the exact legacy default without choosing an object filters disclosure', () => {
    expect(DEFAULT_WORKSPACE_LAYOUT_PREFERENCES).toEqual({ inspectorCollapsed: false, inspectorExpandedWidth: 318, mapSetupExpanded: false, inspectorPanel: 'layers' });
    expect(parseWorkspaceLayoutPreferences(earlier(4))).toEqual(earlier(4));
  });
  it.each(combinations)('persists and restores filters %s with cycles %s, tileset %s, guides %s and layer filters %s as complete version eight', async (filters, cycles, tileset, guides, layers) => {
    const value = choice(filters, cycles, tileset, guides, layers), path = await file();
    expect(parseWorkspaceLayoutPreferences(value)).toEqual(value);
    await expect(new WorkspaceLayoutPreferenceStore(path).save(value)).resolves.toEqual(value);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 8, preferences: value });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: value });
  });
  const malformed = [
    { ...legacy, illustrationObjectFiltersExpanded: false },
    { ...earlier(1), illustrationObjectFiltersExpanded: false },
    { ...earlier(2), illustrationObjectFiltersExpanded: false },
    { ...earlier(3), illustrationObjectFiltersExpanded: false },
    { ...choice(false), illustrationObjectFiltersExpanded: undefined },
    { ...choice(false), illustrationObjectFiltersExpanded: null },
    { ...choice(false), illustrationObjectFiltersExpanded: 'false' },
    { ...choice(false), illustrationLayerFiltersExpanded: undefined },
    { ...choice(false), illustrationGuidesExpanded: undefined },
    { ...choice(false), paletteCyclesExpanded: undefined },
    { ...choice(false), tilesetSetupExpanded: undefined },
    { ...choice(false), extra: true },
    { ...choice(false), inspectorExpandedWidth: 519.5 },
    { ...choice(false), inspectorPanel: 'unknown' },
  ];
  it.each(malformed)('refuses malformed explicit object filters intent %# as a whole', value => {
    expect(() => parseWorkspaceLayoutPreferences(value)).toThrow('Invalid workspace layout preferences.');
  });
  it.each([1, 2, 3, 4, 5, 6, 7])('hydrates version %s without changing bytes or choosing object filters disclosure', async version => {
    const preferences = version === 1 ? { inspectorCollapsed: true, inspectorExpandedWidth: 472 } : version === 2 ? { inspectorCollapsed: true, inspectorExpandedWidth: 472, mapSetupExpanded: true } : earlier(version - 3);
    const path = await file(), bytes = await seed(path, { version, preferences });
    const expected = { ...legacy, mapSetupExpanded: version >= 2, inspectorPanel: version >= 3 ? 'animation' : 'layers', ...(version >= 4 ? { paletteCyclesExpanded: false } : {}), ...(version >= 5 ? { tilesetSetupExpanded: false } : {}), ...(version >= 6 ? { illustrationGuidesExpanded: false } : {}), ...(version >= 7 ? { illustrationLayerFiltersExpanded: false } : {}) };
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: expected });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  const malformedFiles = [earlier(4), { ...choice(false), illustrationObjectFiltersExpanded: undefined }, { ...choice(false), illustrationObjectFiltersExpanded: 'closed' }, { ...choice(false), illustrationLayerFiltersExpanded: undefined }, { ...choice(false), illustrationGuidesExpanded: undefined }, { ...choice(false), unexpected: true }, { ...choice(false), inspectorExpandedWidth: 519.5 }];
  it.each(malformedFiles)('refuses incomplete or malformed version eight %# without partial hydration', async preferences => {
    const path = await file(), bytes = await seed(path, { version: 8, preferences }), store = new WorkspaceLayoutPreferenceStore(path);
    await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
    await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each([false, true])('refuses a filters %s value mislabeled as version seven', async expanded => {
    const path = await file(), bytes = await seed(path, { version: 7, preferences: choice(expanded) });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each(legacyIntents)('retains filters %s through level %s main intent while accepting its other changes', async (expanded, level) => {
    const path = await file(), store = new WorkspaceLayoutPreferenceStore(path); await store.save(choice(expanded));
    const next = { ...legacy, inspectorExpandedWidth: 504, ...(level >= 1 ? { paletteCyclesExpanded: true } : {}), ...(level >= 2 ? { tilesetSetupExpanded: true } : {}), ...(level >= 3 ? { illustrationGuidesExpanded: true } : {}), ...(level >= 4 ? { illustrationLayerFiltersExpanded: true } : {}) };
    const expected = { ...choice(expanded, level >= 1, level >= 2, level >= 3, level >= 4), inspectorExpandedWidth: 504 };
    await expect(store.save(next)).resolves.toEqual(expected); expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 8, preferences: expected });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: expected });
  });
  it.each([false, true])('preserves prior version-seven bytes on failed filters %s replacement and permits retry', async expanded => {
    const path = await file(), bytes = await seed(path, { version: 7, preferences: earlier(4) }); let fail = true;
    const store = new WorkspaceLayoutPreferenceStore(path, { replaceFile: async (source, destination) => { if (fail) throw new Error('Injected object filters disclosure replacement failure.'); await rename(source, destination); } });
    await expect(store.save(choice(expanded))).rejects.toThrow('Injected object filters disclosure replacement failure.');
    expect(await readFile(path, 'utf8')).toBe(bytes); await expect(store.bootstrap()).resolves.toEqual({ preferences: earlier(4) });
    fail = false; await expect(store.save(choice(expanded))).resolves.toEqual(choice(expanded));
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: choice(expanded) });
  });
  it.each(legacyIntents)('retains filters %s through level %s renderer intent without a document edit', (expanded, level) => {
    const f = renderer(expanded), next = { ...legacy, inspectorExpandedWidth: 504, ...(level >= 1 ? { paletteCyclesExpanded: true } : {}), ...(level >= 2 ? { tilesetSetupExpanded: true } : {}), ...(level >= 3 ? { illustrationGuidesExpanded: true } : {}), ...(level >= 4 ? { illustrationLayerFiltersExpanded: true } : {}) };
    const expected = { ...choice(expanded, level >= 1, level >= 2, level >= 3, level >= 4), inspectorExpandedWidth: 504 };
    useEditorStore.getState().setWorkspaceLayoutPreferences(next);
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(expected); expect(f.save).toHaveBeenCalledExactlyOnceWith(expected);
    expect(useEditorStore.getState().snapshot).toBe(f.snapshot); expect(useEditorStore.getState().rightPanel).toBe(expected.inspectorPanel);
  });
  it.each([false, true])('keeps refused filters %s usable and permits explicit retry', async expanded => {
    const f = renderer(expanded, true), next = choice(!expanded);
    useEditorStore.getState().setWorkspaceLayoutPreferences(next); await Promise.resolve();
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(next); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: 'Object filters disclosure save refused.' });
    f.save.mockResolvedValueOnce({ saved: true, preferences: next }); useEditorStore.getState().setWorkspaceLayoutPreferences(next); await Promise.resolve();
    expect(f.save).toHaveBeenCalledTimes(2); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
});

const app = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'ObjectInspector')!;
function nodes(root: ts.Node, predicate: (node: ts.Node) => boolean) { const result: ts.Node[] = []; const visit = (node: ts.Node) => { if (predicate(node)) result.push(node); ts.forEachChild(node, visit); }; visit(root); return result; }
function disclosure() {
  const section = nodes(panel, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(app) === 'MapSetupDisclosure' && node.openingElement.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === 'label' && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'Object filters'))[0] as ts.JsxElement | undefined;
  expect(section).toBeDefined(); return section!;
}
function expression(section: ts.JsxElement, name: string) { const attribute = section.openingElement.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === name) as ts.JsxAttribute; return (attribute.initializer as ts.JsxExpression).expression!.getText(app); }
const evaluate = (value: string, context: Record<string, unknown>) => runInNewContext(ts.transpileModule('(' + value + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, ...context });
const descendants = (node: any): ReactElement<any>[] => Array.isArray(node) ? node.flatMap(descendants) : node?.props ? [node, ...descendants(node.props.children)] : [];
describe('actual illustration object filters workspace wiring', () => {
  it.each([undefined, false, true])('uses stored %s or the legacy expanded default', expanded => {
    const declaration = nodes(panel, node => ts.isVariableDeclaration(node) && node.name.getText(app) === 'illustrationObjectFiltersExpanded')[0] as ts.VariableDeclaration | undefined;
    expect(declaration).toBeDefined(); const state = { workspaceLayoutPreferences: expanded === undefined ? earlier(4) : choice(expanded) };
    expect(evaluate(declaration!.initializer!.getText(app), { useEditorStore: (selector: (value: typeof state) => unknown) => selector(state) })).toBe(expanded ?? true);
  });
  it.each(['inspector', 'map setup', 'panel', 'cycles', 'tileset', 'guides', 'layer filters'])('merges the latest %s choice through the real renderer preference action', mode => {
    const f = renderer(true), selected = { ...choice(true), ...(mode === 'inspector' ? { inspectorCollapsed: false, inspectorExpandedWidth: 504 } : mode === 'map setup' ? { mapSetupExpanded: false } : mode === 'panel' ? { inspectorPanel: 'activity' as const } : mode === 'cycles' ? { paletteCyclesExpanded: true } : mode === 'tileset' ? { tilesetSetupExpanded: true } : mode === 'guides' ? { illustrationGuidesExpanded: true } : { illustrationLayerFiltersExpanded: true }) };
    const apply = vi.fn(async () => true); useEditorStore.setState({ workspaceLayoutPreferences: selected, rightPanel: selected.inspectorPanel, apply });
    evaluate(expression(disclosure(), 'onExpandedChange'), { useEditorStore })(false);
    expect(f.save).toHaveBeenCalledExactlyOnceWith({ ...selected, illustrationObjectFiltersExpanded: false }); expect(apply).not.toHaveBeenCalled();
    expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it.each([0, 1, 3])('reports %s filters with separate control IDs', count => {
    const section = disclosure(), prefix = section.openingElement.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === 'idPrefix') as ts.JsxAttribute;
    expect((prefix.initializer as ts.StringLiteral).text).toBe('illustration-object-filters');
    expect(evaluate(expression(section, 'summary'), { object: { filters: Array(count) } })).toBe(count + ' filter' + (count === 1 ? '' : 's'));
  });
  it('keeps the exact filter child inside the disclosure and basic object, shadow, text and crop controls outside it', () => {
    const section = disclosure(), text = section.getText(app), outside = panel.getText(app).replace(text, '');
    expect(text).toContain('<ObjectFilterStack object={object} onReplace={replace} />'); expect(text).not.toContain('expanded &&');
    for (const literal of ['Object opacity', 'TextInspector', 'ImageCropFields']) { expect(text).not.toContain(literal); expect(outside).toContain(literal); }
  });
  it.each([false, true])('names filters %s and keeps its exact source child through collapse and reopening', expanded => {
    const section = disclosure(), childNode = nodes(section, node => ts.isJsxSelfClosingElement(node) && node.tagName.getText(app) === 'ObjectFilterStack')[0]!;
    const child = evaluate(childNode.getText(app), { ObjectFilterStack: 'filter-control', object: { id: 'layer', filters: [{ type: 'hue', value: 15 }] }, replace: vi.fn() }) as ReactElement<any>, change = vi.fn();
    const render = (value: boolean) => {
      hooks.cursor = 0;
      const tree = MapSetupDisclosure({ expanded: value, onExpandedChange: change, summary: '1 filter', label: 'Object filters', idPrefix: 'illustration-object-filters', children: child });
      hooks.effects.splice(0).forEach(effect => effect()); const all = descendants(tree);
      return { button: all.find(element => element.type === 'button')!.props, region: all.find(element => element.type === 'div' && element.props.ref)!.props };
    };
    const first = render(expanded); expect(first.button['aria-label']).toBe(expanded ? 'Hide object filters' : 'Show object filters');
    expect(first.button['aria-controls']).toBe('illustration-object-filters-controls'); expect(first.button['aria-describedby']).toBe('illustration-object-filters-summary'); expect(first.button['aria-expanded']).toBe(expanded);
    expect(first.region.id).toBe('illustration-object-filters-controls'); expect(first.region.hidden).toBe(!expanded); expect(first.region.children).toBe(child);
    expect(render(!expanded).region.children).toBe(child); expect(render(expanded).region.children).toBe(child); expect(child.props.object.filters).toEqual([{ type: 'hue', value: 15 }]); expect(change).not.toHaveBeenCalled();
  });
});
