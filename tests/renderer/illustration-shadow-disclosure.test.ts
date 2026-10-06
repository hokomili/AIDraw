import { createElement, type ReactElement } from 'react';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEXT_STYLE, HUMAN_ACTOR, IDENTITY_TRANSFORM, applyTransaction, createId, createIllustrationDocument, nowIso, type CanvasOperation, type TextObject } from '@aidraw/core';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, parseWorkspaceLayoutPreferences, resetInspectorLayoutPreferences } from '../../src/common/workspace-layout';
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
const earlier = (level: number) => ({ ...legacy, ...(level >= 1 ? { paletteCyclesExpanded: false } : {}), ...(level >= 2 ? { tilesetSetupExpanded: true } : {}), ...(level >= 3 ? { illustrationGuidesExpanded: false } : {}), ...(level >= 4 ? { illustrationLayerFiltersExpanded: true } : {}), ...(level >= 5 ? { illustrationObjectFiltersExpanded: false } : {}), ...(level >= 6 ? { illustrationTextStyleExpanded: false } : {}) });
const choice = (expanded: boolean) => ({ ...earlier(6), illustrationShadowExpanded: expanded });
async function file() { const directory = await mkdtemp(join(tmpdir(), 'aidraw-shadow-disclosure-')); directories.push(directory); return join(directory, 'settings', 'workspace-layout.json'); }
async function seed(path: string, value: unknown) { await mkdir(dirname(path), { recursive: true }); const bytes = JSON.stringify(value); await writeFile(path, bytes); return bytes; }
function renderer(expanded: boolean, refused = false) {
  const save = vi.fn(async (preferences: unknown) => refused ? { saved: false, message: 'Object shadow choice could not be saved.' } : { saved: true, preferences });
  vi.stubGlobal('window', { aidraw: { setWorkspaceLayoutPreferences: save }, setTimeout: vi.fn() });
  useEditorStore.setState({ workspaceLayoutPreferences: choice(expanded), rightPanel: 'animation', toast: undefined });
  return { save, snapshot: useEditorStore.getState().snapshot };
}

describe('human-local object shadow disclosure storage', () => {
  it('keeps the legacy default exact and leaves the shadow choice unset', () => {
    expect(DEFAULT_WORKSPACE_LAYOUT_PREFERENCES).toEqual({ inspectorCollapsed: false, inspectorExpandedWidth: 318, mapSetupExpanded: false, inspectorPanel: 'layers' });
    expect(parseWorkspaceLayoutPreferences(earlier(6))).toEqual(earlier(6));
  });
  it.each([false, true])('round trips explicit shadow %s with all earlier choices in private version ten', async expanded => {
    const value = choice(expanded), path = await file();
    expect(parseWorkspaceLayoutPreferences(value)).toEqual(value);
    await expect(new WorkspaceLayoutPreferenceStore(path).save(value)).resolves.toEqual(value);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 10, preferences: value });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: value });
    expect(resetInspectorLayoutPreferences(value)).toEqual({ ...value, inspectorCollapsed: false, inspectorExpandedWidth: 318 });
  });
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])('hydrates legacy version %s without choosing shadow or replacing its bytes', async version => {
    const preferences = version === 1 ? { inspectorCollapsed: true, inspectorExpandedWidth: 472 } : version === 2 ? { inspectorCollapsed: true, inspectorExpandedWidth: 472, mapSetupExpanded: true } : earlier(version - 3);
    const expected = { ...earlier(Math.max(0, version - 3)), mapSetupExpanded: version >= 2, inspectorPanel: version >= 3 ? 'animation' : 'layers' };
    const path = await file(), bytes = await seed(path, { version, preferences });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: expected });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  const invalid = [
    { ...legacy, illustrationShadowExpanded: false },
    { ...earlier(4), illustrationShadowExpanded: false },
    { ...choice(false), illustrationShadowExpanded: undefined },
    { ...choice(false), illustrationShadowExpanded: null },
    { ...choice(false), illustrationShadowExpanded: 'false' },
    { ...choice(false), illustrationTextStyleExpanded: undefined },
    { ...choice(false), extra: true },
  ];
  it.each(invalid)('refuses malformed explicit shadow input %# as a whole', value => {
    expect(() => parseWorkspaceLayoutPreferences(value)).toThrow('Invalid workspace layout preferences.');
  });
  it.each([earlier(6), { ...choice(false), illustrationShadowExpanded: 'closed' }, { ...choice(false), illustrationTextStyleExpanded: undefined }])('refuses malformed private version ten %# without partial hydration or byte replacement', async preferences => {
    const path = await file(), bytes = await seed(path, { version: 10, preferences }), store = new WorkspaceLayoutPreferenceStore(path);
    await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
    await expect(store.bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each([false, true])('refuses shadow %s mislabeled as predecessor version nine', async expanded => {
    const path = await file(), bytes = await seed(path, { version: 9, preferences: choice(expanded) });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, warning: INVALID_WORKSPACE_LAYOUT_PREFERENCE_WARNING });
    expect(await readFile(path, 'utf8')).toBe(bytes);
  });
  it.each([false, true])('retains shadow %s through every legacy main intent while accepting newer width and panel', async expanded => {
    const path = await file(), store = new WorkspaceLayoutPreferenceStore(path); await store.save(choice(expanded));
    for (let level = 0; level <= 6; level++) {
      const next = { ...earlier(level), inspectorExpandedWidth: 504, inspectorPanel: 'activity' as const };
      const expected = { ...choice(expanded), inspectorExpandedWidth: 504, inspectorPanel: 'activity' };
      await expect(store.save(next)).resolves.toEqual(expected);
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 10, preferences: expected });
    }
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: { ...choice(expanded), inspectorExpandedWidth: 504, inspectorPanel: 'activity' } });
  });
  it.each([false, true])('preserves exact version-nine bytes when shadow %s save fails and allows retry', async expanded => {
    const path = await file(), bytes = await seed(path, { version: 9, preferences: earlier(6) }); let fail = true;
    const store = new WorkspaceLayoutPreferenceStore(path, { replaceFile: async (source, destination) => { if (fail) throw new Error('Injected shadow preference replacement failure.'); await rename(source, destination); } });
    await expect(store.save(choice(expanded))).rejects.toThrow('Injected shadow preference replacement failure.');
    expect(await readFile(path, 'utf8')).toBe(bytes); await expect(store.bootstrap()).resolves.toEqual({ preferences: earlier(6) });
    fail = false; await expect(store.save(choice(expanded))).resolves.toEqual(choice(expanded));
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: choice(expanded) });
  });
});

const app = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = app.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'ObjectInspector')!;
function nodes(root: ts.Node, predicate: (node: ts.Node) => boolean) { const found: ts.Node[] = []; const visit = (node: ts.Node) => { if (predicate(node)) found.push(node); ts.forEachChild(node, visit); }; visit(root); return found; }
function disclosure() {
  const section = nodes(panel, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(app) === 'MapSetupDisclosure' && node.openingElement.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === 'label' && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'Object shadow'))[0] as ts.JsxElement | undefined;
  expect(section).toBeDefined(); return section!;
}
function expression(section: ts.JsxElement, name: string) { const attribute = section.openingElement.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === name) as ts.JsxAttribute; return (attribute.initializer as ts.JsxExpression).expression!.getText(app); }
const evaluate = (value: string, context: Record<string, unknown>) => runInNewContext(ts.transpileModule('(' + value + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, ...context });
const descendants = (node: any): ReactElement<any>[] => Array.isArray(node) ? node.flatMap(descendants) : node?.props ? [node, ...descendants(node.props.children)] : [];

function declaration(name: string) {
  const node = nodes(panel, node => ts.isVariableDeclaration(node) && node.name.getText(app) === name)[0] as ts.VariableDeclaration;
  if (!node?.initializer) throw new Error('Missing ObjectInspector binding: ' + name);
  return node.initializer.getText(app);
}
function objectFixture(withShadow = true) {
  const document = createIllustrationDocument(), layer = Object.values(document.layers).find(entry => entry.type === 'vector')!;
  if (layer.type !== 'vector') throw new Error('Expected vector layer');
  const timestamp = nowIso();
  const object: TextObject = {
    id: 'shadow-object', revision: 0, name: 'Shadowed text', createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id,
    layerId: layer.id, visible: true, locked: false, opacity: 0.75, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM },
    type: 'text', text: 'abcdef', width: 100, height: 80, align: 'left', lineHeight: 1.2,
    ranges: [{ ...DEFAULT_TEXT_STYLE, start: 0, end: 6, color: '#12345680' }],
    ...(withShadow ? { shadow: { color: '#11223380', blur: 12, offsetX: -3, offsetY: 5 } } : {}),
  };
  document.objects[object.id] = object; layer.objectIds.push(object.id);
  return { document, object };
}
function shadowFields(f: ReturnType<typeof objectFixture>, request: (...args: any[]) => unknown) {
  const apply = evaluate(declaration('apply'), { applyTransaction: request, document: f.document });
  const replace = evaluate(declaration('replace'), { apply, document: f.document, object: f.object, useEditorStore: { getState: () => ({ snapshot: { activeDocument: f.document }, selectedEntityIds: [f.object.id] }) } });
  const wrapped = nodes(panel, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(app) === 'MapSetupDisclosure' && node.openingElement.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === 'label' && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'Object shadow'))[0] as ts.JsxElement | undefined;
  const legacy = nodes(panel, node => ts.isJsxElement(node) && node.openingElement.tagName.getText(app) === 'div' && node.openingElement.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === 'className' && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'transform-grid') && node.getText(app).includes('Object shadow blur') && node.getText(app).includes('Object shadow Y offset'))[0] as ts.JsxElement | undefined;
  const region = wrapped ?? legacy;
  if (!region) throw new Error('Missing actual ObjectInspector shadow controls.');
  const replaceShadow = wrapped ? evaluate(declaration('replaceShadow'), { replace, useEditorStore }) : replace;
  const tree = evaluate(region.getText(app), { object: f.object, document: f.document, replace, replaceShadow, useEditorStore, illustrationShadowExpanded: useEditorStore.getState().workspaceLayoutPreferences.illustrationShadowExpanded ?? true, MapSetupDisclosure, InspectorNumberInput: 'shadow-number' });
  return descendants(tree).filter(element => element.type === 'shadow-number').map(element => element.props);
}
const fieldNames = ['Object shadow blur', 'Object shadow Y offset'] as const;

describe('actual object shadow disclosure and renderer preference wiring', () => {
  it.each([undefined, false, true])('uses stored shadow %s or the legacy expanded presentation', expanded => {
    const declaration = nodes(panel, node => ts.isVariableDeclaration(node) && node.name.getText(app) === 'illustrationShadowExpanded')[0] as ts.VariableDeclaration | undefined;
    expect(declaration).toBeDefined(); const state = { workspaceLayoutPreferences: expanded === undefined ? earlier(6) : choice(expanded) };
    expect(evaluate(declaration!.initializer!.getText(app), { useEditorStore: (selector: (value: typeof state) => unknown) => selector(state) })).toBe(expanded ?? true);
  });
  it.each([false, true])('retains shadow %s through every older renderer layout intent without a document transaction', expanded => {
    const f = renderer(expanded), apply = vi.fn(); useEditorStore.setState({ apply });
    for (let level = 0; level <= 6; level++) {
      useEditorStore.getState().setWorkspaceLayoutPreferences({ ...earlier(level), inspectorExpandedWidth: 504, inspectorPanel: 'activity' });
      expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual({ ...choice(expanded), inspectorExpandedWidth: 504, inspectorPanel: 'activity' });
    }
    expect(f.save).toHaveBeenCalledTimes(7); expect(apply).not.toHaveBeenCalled(); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it('merges the latest earlier choices rather than a captured layout when toggling shadow', () => {
    const f = renderer(true), latest = { ...choice(true), inspectorCollapsed: false, inspectorExpandedWidth: 504, mapSetupExpanded: false, inspectorPanel: 'assets' as const, paletteCyclesExpanded: true, tilesetSetupExpanded: false, illustrationGuidesExpanded: true, illustrationLayerFiltersExpanded: false, illustrationObjectFiltersExpanded: true, illustrationTextStyleExpanded: true }, apply = vi.fn();
    const change = evaluate(expression(disclosure(), 'onExpandedChange'), { useEditorStore }); useEditorStore.setState({ workspaceLayoutPreferences: latest, rightPanel: 'assets', apply }); change(false);
    expect(f.save).toHaveBeenCalledExactlyOnceWith({ ...latest, illustrationShadowExpanded: false });
    expect(apply).not.toHaveBeenCalled(); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it.each([false, true])('keeps refused shadow %s usable and permits an explicit retry', async expanded => {
    const f = renderer(expanded, true), next = choice(!expanded); useEditorStore.getState().setWorkspaceLayoutPreferences(next); await Promise.resolve();
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(next); expect(useEditorStore.getState().toast).toMatchObject({ tone: 'warning', message: 'Object shadow choice could not be saved.' });
    f.save.mockResolvedValueOnce({ saved: true, preferences: next }); useEditorStore.getState().setWorkspaceLayoutPreferences(next);
    expect(f.save).toHaveBeenCalledTimes(2); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it('groups only shadow blur and offset while keeping other appearance and document controls outside', () => {
    const section = disclosure(), inside = section.getText(app), outside = panel.getText(app).replace(inside, '');
    expect(inside).toContain('className="transform-grid"'); expect(inside).not.toContain('expanded &&');
    for (const label of ['Object shadow blur', 'Object shadow Y offset']) expect(inside).toContain(label);
    for (const label of ['Object opacity', 'Object blur', 'Object filters', 'TextInspector', 'ImageCropFields']) { expect(outside).toContain(label); expect(inside).not.toContain(label); }
  });
  it.each([false, true])('keeps shadow %s controls mounted with separate IDs and a native named trigger', expanded => {
    const change = vi.fn(), child = createElement('div', { 'data-shadow': 'unchanged' });
    const render = (value: boolean) => {
      hooks.cursor = 0; const tree = MapSetupDisclosure({ expanded: value, onExpandedChange: change, summary: 'Offset -3, 5 px · blur 12 px', label: 'Object shadow', idPrefix: 'illustration-shadow', children: child });
      hooks.effects.splice(0).forEach(effect => effect()); const all = descendants(tree);
      return { button: all.find(element => element.type === 'button')!.props, region: all.find(element => element.type === 'div' && element.props.ref)!.props };
    };
    const first = render(expanded); expect(first.button.type).toBe('button'); expect(first.button['aria-label']).toBe(expanded ? 'Hide object shadow' : 'Show object shadow');
    expect(first.button['aria-controls']).toBe('illustration-shadow-controls'); expect(first.button['aria-describedby']).toBe('illustration-shadow-summary'); expect(first.button['aria-expanded']).toBe(expanded);
    expect(first.region.hidden).toBe(!expanded); expect(first.region.children).toBe(child); expect(render(!expanded).region.children).toBe(child); expect(render(expanded).region.children).toBe(child); expect(change).not.toHaveBeenCalled();
  });
  it('uses the actual named trigger to collapse, restores focus from a shadow control, and keeps a successor choice usable', () => {
    const f = renderer(true), change = evaluate(expression(disclosure(), 'onExpandedChange'), { useEditorStore }), active = {}, focus = vi.fn(), trigger = { isConnected: true, focus };
    vi.stubGlobal('document', { activeElement: active }); hooks.cursor = 0;
    const tree = MapSetupDisclosure({ expanded: true, onExpandedChange: change, summary: 'No shadow', label: 'Object shadow', idPrefix: 'illustration-shadow', children: createElement('div') });
    const all = descendants(tree), button = all.find(element => element.type === 'button')!.props, region = all.find(element => element.type === 'div' && element.props.ref)!.props;
    button.ref.current = trigger; region.ref.current = { contains: (value: unknown) => value === active }; hooks.effects.splice(0).forEach(effect => effect());
    button.onClick({ currentTarget: trigger, defaultPrevented: false }); expect(focus).toHaveBeenCalledOnce(); expect(f.save).toHaveBeenLastCalledWith(choice(false));
    button.onClick({ currentTarget: trigger, defaultPrevented: false }); expect(f.save).toHaveBeenLastCalledWith(choice(true)); expect(f.save).toHaveBeenCalledTimes(2); expect(useEditorStore.getState().snapshot).toBe(f.snapshot);
  });
  it.each([undefined, { color: '#11223380', blur: 0, offsetX: -3, offsetY: 5 }, { color: '#00000055', blur: 12.5, offsetX: 0, offsetY: -4 }])('describes the actual shadow %# with its own control IDs', shadow => {
    const section = disclosure(), prefix = section.openingElement.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(app) === 'idPrefix') as ts.JsxAttribute;
    expect((prefix.initializer as ts.StringLiteral).text).toBe('illustration-shadow');
    expect(evaluate(expression(section, 'summary'), { object: { shadow } })).toBe(shadow ? 'Offset ' + shadow.offsetX + ', ' + shadow.offsetY + ' px · blur ' + shadow.blur + ' px' : 'No shadow');
  });
  it.each(fieldNames.flatMap(field => ['closed at render', 'closed before callback', 'closed after selector refresh'].map(mode => [field, mode] as const)))('refuses %s while %s before any document request', async (field, mode) => {
    renderer(mode !== 'closed at render'); const f = objectFixture(), request = vi.fn(), before = JSON.stringify(f.document);
    const original = shadowFields(f, request).find(props => props['aria-label'] === field)!;
    if (mode !== 'closed at render') useEditorStore.getState().setWorkspaceLayoutPreferences(choice(false));
    if (mode === 'closed after selector refresh') {
      expect(evaluate(declaration('illustrationShadowExpanded'), { useEditorStore: (selector: (state: ReturnType<typeof useEditorStore.getState>) => unknown) => selector(useEditorStore.getState()) })).toBe(false);
      shadowFields(f, request);
    }
    await expect(original.onCommit(33)).resolves.toBe(false);
    expect(request).not.toHaveBeenCalled(); expect(JSON.stringify(f.document)).toBe(before);
  });
  it.each(fieldNames.flatMap(field => ['legacy', 'live', 'reopened'].map(mode => [field, mode] as const)))('retains exact %s replacements for %s choice', async (field, mode) => {
    renderer(mode !== 'reopened'); const f = objectFixture(), request = vi.fn(async () => true), before = JSON.stringify(f.document);
    if (mode === 'legacy') useEditorStore.setState({ workspaceLayoutPreferences: earlier(6) });
    const original = shadowFields(f, request).find(props => props['aria-label'] === field)!;
    if (mode === 'reopened') useEditorStore.getState().setWorkspaceLayoutPreferences(choice(true));
    await expect(original.onCommit(33)).resolves.toBe(true);
    const shadow = { ...f.object.shadow!, [field === fieldNames[0] ? 'blur' : 'offsetY']: 33 };
    expect(request).toHaveBeenCalledExactlyOnceWith('Change shadow', [{ kind: 'illustration.object.replace', object: { ...f.object, shadow }, expectedRevision: f.object.revision }], f.document.id, f.document.revision);
    expect(JSON.stringify(f.document)).toBe(before);
  });
  it.each([false, true].flatMap(withShadow => fieldNames.map(field => [withShadow, field] as const)))('keeps canonical shadow defaults and Undo for existing=%s, field=%s', async (withShadow, field) => {
    renderer(true); const f = objectFixture(withShadow), before = structuredClone(f.document); let result!: ReturnType<typeof applyTransaction>;
    const request = vi.fn(async (_label: string, operations: CanvasOperation[]) => {
      result = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Change shadow', operations }); return true;
    });
    const controls = shadowFields(f, request), input = controls.find(props => props['aria-label'] === field)!;
    expect(controls.map(props => [props['aria-label'], props.value])).toEqual([[fieldNames[0], withShadow ? 12 : 0], [fieldNames[1], withShadow ? 5 : 4]]);
    await expect(input.onCommit(33)).resolves.toBe(true);
    const expected = field === fieldNames[0] ? { color: f.object.shadow?.color ?? '#00000055', blur: 33, offsetX: f.object.shadow?.offsetX ?? 0, offsetY: f.object.shadow?.offsetY ?? 4 } : { color: f.object.shadow?.color ?? '#00000055', blur: f.object.shadow?.blur ?? 8, offsetX: f.object.shadow?.offsetX ?? 0, offsetY: 33 };
    expect((result.document as typeof f.document).objects[f.object.id]).toMatchObject({ ...f.object, revision: 1, updatedAt: result.inverse.createdAt, shadow: expected });
    const undone = applyTransaction(result.document, result.inverse), restored = undone.document as typeof f.document;
    expect(restored.objects[f.object.id]).toMatchObject({ ...before.objects[f.object.id], revision: 1, updatedAt: undone.inverse.createdAt });
    expect(restored.layers).toEqual(before.layers); expect(f.document).toEqual(before); expect(request).toHaveBeenCalledOnce();
  });
});
