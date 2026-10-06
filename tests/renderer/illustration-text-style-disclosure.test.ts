import { createElement, type ReactElement } from 'react';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEXT_STYLE, IDENTITY_TRANSFORM, MAX_ILLUSTRATION_TEXT_LENGTH, applyTextStyleRange, replaceStyledText, textStyleAt } from '@aidraw/core';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, parseWorkspaceLayoutPreferences, resetInspectorLayoutPreferences } from '../../src/common/workspace-layout';
import { colorWithRgb } from '../../src/common/palette-color';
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
const earlier = (level: number) => ({ ...legacy, ...(level >= 1 ? { paletteCyclesExpanded: false } : {}), ...(level >= 2 ? { tilesetSetupExpanded: true } : {}), ...(level >= 3 ? { illustrationGuidesExpanded: false } : {}), ...(level >= 4 ? { illustrationLayerFiltersExpanded: true } : {}), ...(level >= 5 ? { illustrationObjectFiltersExpanded: false } : {}) });
const choice = (expanded: boolean) => ({ ...earlier(5), illustrationTextStyleExpanded: expanded });
async function file() { const directory = await mkdtemp(join(tmpdir(), 'aidraw-text-style-disclosure-')); directories.push(directory); return join(directory, 'settings', 'workspace-layout.json'); }
async function seed(path: string, value: unknown) { await mkdir(dirname(path), { recursive: true }); const bytes = JSON.stringify(value); await writeFile(path, bytes); return bytes; }
function renderer(expanded: boolean, refused = false) {
  const save = vi.fn(async (preferences: unknown) => refused ? { saved: false, message: 'Text styling choice could not be saved.' } : { saved: true, preferences });
  vi.stubGlobal('window', { aidraw: { setWorkspaceLayoutPreferences: save }, setTimeout: vi.fn() });
  useEditorStore.setState({ workspaceLayoutPreferences: choice(expanded), rightPanel: 'animation', toast: undefined });
  return { save, snapshot: useEditorStore.getState().snapshot };
}

describe('human-local text styling disclosure storage', () => {
  it('keeps the legacy default exact and leaves the styling choice unset', () => {
    expect(DEFAULT_WORKSPACE_LAYOUT_PREFERENCES).toEqual({ inspectorCollapsed: false, inspectorExpandedWidth: 318, mapSetupExpanded: false, inspectorPanel: 'layers' });
    expect(parseWorkspaceLayoutPreferences(earlier(5))).toEqual(earlier(5));
  });
  it.each([false, true])('round trips explicit styling %s with all earlier choices in private version nine', async expanded => {
    const value = choice(expanded), path = await file();
    expect(parseWorkspaceLayoutPreferences(value)).toEqual(value);
    await expect(new WorkspaceLayoutPreferenceStore(path).save(value)).resolves.toEqual(value);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 9, preferences: value });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: value });
    expect(resetInspectorLayoutPreferences(value)).toEqual({ ...value, inspectorCollapsed: false, inspectorExpandedWidth: 318 });
  });
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('hydrates legacy version %s without choosing styling or replacing its bytes', async version => {
    const preferences = version === 1 ? { inspectorCollapsed: true, inspectorExpandedWidth: 472 } : version === 2 ? { inspectorCollapsed: true, inspectorExpandedWidth: 472, mapSetupExpanded: true } : earlier(version - 3);
    const expected = { ...earlier(Math.max(0, version - 3)), mapSetupExpanded: version >= 2, inspectorPanel: version >= 3 ? 'animation' : 'layers' };
    const path = await file(), bytes = await seed(path, { version, preferences });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: expected });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  const invalid = [
    { ...legacy, illustrationTextStyleExpanded: false },
    { ...earlier(4), illustrationTextStyleExpanded: false },
    { ...choice(false), illustrationTextStyleExpanded: undefined },
    { ...choice(false), illustrationTextStyleExpanded: null },
    { ...choice(false), illustrationTextStyleExpanded: 'false' },
    { ...choice(false), illustrationObjectFiltersExpanded: undefined },
    { ...choice(false), extra: true },
  ];
  it.each(invalid)('refuses malformed explicit styling input %# as a whole', value => {
    expect(() => parseWorkspaceLayoutPreferences(value)).toThrow('Invalid workspace layout preferences.');
  });
  it.each([earlier(5), { ...choice(false), illustrationTextStyleExpanded: 'closed' }, { ...choice(false), illustrationObjectFiltersExpanded: undefined }])('refuses malformed private version nine %# without partial hydration or byte replacement', async preferences => {
    const path = await file(), bytes = await seed(path, { version: 9, preferences }), store = new WorkspaceLayoutPreferenceStore(path);
    await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
    await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each([false, true])('refuses styling %s mislabeled as predecessor version eight', async expanded => {
    const path = await file(), bytes = await seed(path, { version: 8, preferences: choice(expanded) });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each([false, true])('retains styling %s through every legacy main intent while accepting newer width and panel', async expanded => {
    const path = await file(), store = new WorkspaceLayoutPreferenceStore(path); await store.save(choice(expanded));
    for (let level = 0; level <= 5; level++) {
      const next = { ...earlier(level), inspectorExpandedWidth: 504, inspectorPanel: 'activity' as const };
      const expected = { ...choice(expanded), inspectorExpandedWidth: 504, inspectorPanel: 'activity' };
      await expect(store.save(next)).resolves.toEqual(expected);
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 9, preferences: expected });
    }
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: { ...choice(expanded), inspectorExpandedWidth: 504, inspectorPanel: 'activity' } });
  });
  it.each([false, true])('preserves exact version-eight bytes when styling %s save fails and allows retry', async expanded => {
    const path = await file(), bytes = await seed(path, { version: 8, preferences: earlier(5) }); let fail = true;
    const store = new WorkspaceLayoutPreferenceStore(path, { replaceFile: async (source, destination) => { if (fail) throw new Error('Injected styling preference replacement failure.'); await rename(source, destination); } });
    await expect(store.save(choice(expanded))).rejects.toThrow('Injected styling preference replacement failure.');
    expect(await readFile(path, 'utf8')).toBe(bytes); await expect(store.bootstrap()).resolves.toEqual({ preferences: earlier(5) });
    fail = false; await expect(store.save(choice(expanded))).resolves.toEqual(choice(expanded));
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: choice(expanded) });
  });
});

const app = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TextInspector')!;
function nodes(root: ts.Node, predicate: (node: ts.Node) => boolean) { const found: ts.Node[] = []; const visit = (node: ts.Node) => { if (predicate(node)) found.push(node); ts.forEachChild(node, visit); }; visit(root); return found; }
function disclosure() {
  const section = nodes(panel, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(app) === 'MapSetupDisclosure')[0] as ts.JsxElement | undefined;
  expect(section).toBeDefined(); return section!;
}
function expression(section: ts.JsxElement, name: string) { const attribute = section.openingElement.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === name) as ts.JsxAttribute; return (attribute.initializer as ts.JsxExpression).expression!.getText(app); }
const evaluate = (value: string, context: Record<string, unknown>) => runInNewContext(ts.transpileModule('(' + value + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, ...context });
const descendants = (node: any): ReactElement<any>[] => Array.isArray(node) ? node.flatMap(descendants) : node?.props ? [node, ...descendants(node.props.children)] : [];

describe('actual text styling disclosure and renderer preference wiring', () => {
  it.each([undefined, false, true])('uses stored styling %s or the legacy expanded presentation', expanded => {
    const declaration = nodes(panel, node => ts.isVariableDeclaration(node) && node.name.getText(app) === 'illustrationTextStyleExpanded')[0] as ts.VariableDeclaration | undefined;
    expect(declaration).toBeDefined(); const state = { workspaceLayoutPreferences: expanded === undefined ? earlier(5) : choice(expanded) };
    expect(evaluate(declaration!.initializer!.getText(app), { useEditorStore: (selector: (value: typeof state) => unknown) => selector(state) })).toBe(expanded ?? true);
  });
  it.each([false, true])('retains styling %s through every older renderer layout intent without a document transaction', expanded => {
    const f = renderer(expanded), apply = vi.fn(); useEditorStore.setState({ apply });
    for (let level = 0; level <= 5; level++) {
      useEditorStore.getState().setWorkspaceLayoutPreferences({ ...earlier(level), inspectorExpandedWidth: 504, inspectorPanel: 'activity' });
      expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual({ ...choice(expanded), inspectorExpandedWidth: 504, inspectorPanel: 'activity' });
    }
    expect(f.save).toHaveBeenCalledTimes(6); expect(apply).not.toHaveBeenCalled(); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it('merges the latest earlier choices rather than a captured layout when toggling styling', () => {
    const f = renderer(true), latest = { ...choice(true), inspectorCollapsed: false, inspectorExpandedWidth: 504, mapSetupExpanded: false, inspectorPanel: 'assets' as const, paletteCyclesExpanded: true, tilesetSetupExpanded: false, illustrationGuidesExpanded: true, illustrationLayerFiltersExpanded: false, illustrationObjectFiltersExpanded: true }, apply = vi.fn();
    const change = evaluate(expression(disclosure(), 'onExpandedChange'), { useEditorStore }); useEditorStore.setState({ workspaceLayoutPreferences: latest, rightPanel: 'assets', apply }); change(false);
    expect(f.save).toHaveBeenCalledExactlyOnceWith({ ...latest, illustrationTextStyleExpanded: false });
    expect(apply).not.toHaveBeenCalled(); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it.each([false, true])('keeps refused styling %s usable and permits an explicit retry', async expanded => {
    const f = renderer(expanded, true), next = choice(!expanded); useEditorStore.getState().setWorkspaceLayoutPreferences(next); await Promise.resolve();
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(next); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: 'Text styling choice could not be saved.' });
    f.save.mockResolvedValueOnce({ saved: true, preferences: next }); useEditorStore.getState().setWorkspaceLayoutPreferences(next);
    expect(f.save).toHaveBeenCalledTimes(2); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it('wraps every styling field and keeps text, Apply/Reset and draft errors outside the styling region', () => {
    const section = disclosure(), inside = section.getText(app), outside = panel.getText(app).replace(inside, '');
    expect(inside).toContain('<fieldset'); expect(inside).toContain('</fieldset>'); expect(inside).not.toContain('expanded &&');
    for (const label of ['Text font family', 'Text font size', 'Text tracking', 'Text range color', 'Text box width', 'Text box height', 'Text line height']) expect(inside).toContain(label);
    for (const label of ['<textarea', 'Reset text draft', 'Apply text', 'role="alert"']) { expect(outside).toContain(label); expect(inside).not.toContain(label); }
  });
  it.each([false, true])('keeps styling %s controls mounted with separate IDs and a native named trigger', expanded => {
    const change = vi.fn(), child = createElement('fieldset', { 'data-style': 'unchanged' });
    const render = (value: boolean) => {
      hooks.cursor = 0; const tree = MapSetupDisclosure({ expanded: value, onExpandedChange: change, summary: '1–4 selected · left alignment · 100 × 80 text box', label: 'Text styling', idPrefix: 'illustration-text-style', children: child });
      hooks.effects.splice(0).forEach(effect => effect()); const all = descendants(tree);
      return { button: all.find(element => element.type === 'button')!.props, region: all.find(element => element.type === 'div' && element.props.ref)!.props };
    };
    const first = render(expanded); expect(first.button.type).toBe('button'); expect(first.button['aria-label']).toBe(expanded ? 'Hide text styling' : 'Show text styling');
    expect(first.button['aria-controls']).toBe('illustration-text-style-controls'); expect(first.button['aria-describedby']).toBe('illustration-text-style-summary'); expect(first.button['aria-expanded']).toBe(expanded);
    expect(first.region.hidden).toBe(!expanded); expect(first.region.children).toBe(child); expect(render(!expanded).region.children).toBe(child); expect(render(expanded).region.children).toBe(child); expect(change).not.toHaveBeenCalled();
  });
  it('uses the actual named trigger to collapse, restores focus from a styling control, and keeps a successor choice usable', () => {
    const f = renderer(true), change = evaluate(expression(disclosure(), 'onExpandedChange'), { useEditorStore }), active = {}, focus = vi.fn(), trigger = { isConnected: true, focus };
    vi.stubGlobal('document', { activeElement: active }); hooks.cursor = 0;
    const tree = MapSetupDisclosure({ expanded: true, onExpandedChange: change, summary: 'All text selected', label: 'Text styling', idPrefix: 'illustration-text-style', children: createElement('fieldset') });
    const all = descendants(tree), button = all.find(element => element.type === 'button')!.props, region = all.find(element => element.type === 'div' && element.props.ref)!.props;
    button.ref.current = trigger; region.ref.current = { contains: (value: unknown) => value === active }; hooks.effects.splice(0).forEach(effect => effect());
    button.onClick({ currentTarget: trigger, defaultPrevented: false }); expect(focus).toHaveBeenCalledOnce(); expect(f.save).toHaveBeenLastCalledWith(choice(false));
    button.onClick({ currentTarget: trigger, defaultPrevented: false }); expect(f.save).toHaveBeenLastCalledWith(choice(true)); expect(f.save).toHaveBeenCalledTimes(2); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it('keeps a current text draft and its captured callback when styling is folded and reopened', () => {
    renderer(true); const values: any[] = [], cleanups: (() => void)[] = []; let cursor = 0;
    const onReplace = vi.fn(), object = { id: 'text', revision: 0, type: 'text', text: 'abcdef', transform: { ...IDENTITY_TRANSFORM }, width: 100, height: 80, align: 'left', lineHeight: 1.2, ranges: [{ ...DEFAULT_TEXT_STYLE, start: 0, end: 6 }] };
    const component = evaluate(panel.getText(app), {
      useEditorStore: (select: (state: ReturnType<typeof useEditorStore.getState>) => unknown) => select(useEditorStore.getState()), MapSetupDisclosure,
      ConfirmedTextInput: 'confirmed-text', ConfirmedNumberInput: 'confirmed-number', MAX_ILLUSTRATION_TEXT_LENGTH, applyTextStyleRange, replaceStyledText, textStyleAt, colorWithRgb,
      useState: (initial: any) => { const index = cursor++; if (!(index in values)) values[index] = initial; return [values[index], (next: any) => { values[index] = typeof next === 'function' ? next(values[index]) : next; }]; },
      useRef: (initial: any) => { const index = cursor++; return values[index] ?? (values[index] = { current: initial }); },
      useLayoutEffect: (setup: () => void | (() => void)) => { const index = cursor++; if (values[index]) return; values[index] = true; const cleanup = setup(); if (cleanup) cleanups.push(cleanup); },
      usePointerState: (initial: any) => { const index = cursor++; if (!(index in values)) values[index] = { current: initial }; const ref = values[index]; return [ref.current, (next: any) => { ref.current = typeof next === 'function' ? next(ref.current) : next; }, ref]; },
    });
    const source = { isConnected: true, disabled: false, value: 'local text draft' };
    const render = () => { cursor = 0; const all = descendants(component({ object, onReplace })); const text = all.find(element => element.type === 'textarea')!.props; text.ref(source); return { text, all }; };
    const first = render(); first.text.onChange({ currentTarget: source, target: { value: 'wrong target' } });
    useEditorStore.getState().setWorkspaceLayoutPreferences(choice(false)); const folded = render(); expect(folded.text.value).toBe('local text draft');
    expect(folded.all.find(element => element.type === MapSetupDisclosure)!.props.expanded).toBe(false);
    expect(folded.all.find(element => element.type === 'button' && element.props.children === 'Apply text')!.props.disabled).toBe(false);
    useEditorStore.getState().setWorkspaceLayoutPreferences(choice(true)); expect(render().text.value).toBe('local text draft'); expect(onReplace).not.toHaveBeenCalled(); expect(object.text).toBe('abcdef'); cleanups.forEach(cleanup => cleanup());
  });
});
