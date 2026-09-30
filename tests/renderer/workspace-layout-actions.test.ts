import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_WORKSPACE_LAYOUT_PREFERENCES,
  resetInspectorLayoutPreferences,
  type WorkspaceLayoutPreferences,
} from '../../src/common/workspace-layout';
import { WorkspaceLayoutPreferenceStore } from '../../src/main/workspace-layout-preference-store';
import { useEditorStore } from '../../src/renderer/store';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions = new Map<string, string>();
function visit(node: ts.Node): void {
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'RightSidebar') {
    for (const property of node.attributes.properties) {
      if (ts.isJsxAttribute(property) && property.initializer && ts.isJsxExpression(property.initializer) && property.initializer.expression) {
        expressions.set(property.name.getText(parsed), property.initializer.expression.getText(parsed));
      }
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);

const originalState = useEditorStore.getState();
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const fixtures: Array<{ directory: string; persistence: WorkspaceLayoutPreferenceStore }> = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    await fixture.persistence.flush();
    await rm(fixture.directory, { recursive: true, force: true });
  }
  useEditorStore.setState(originalState, true);
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

async function fixture(initial: WorkspaceLayoutPreferences, failFirstSave = false) {
  const directory = await mkdtemp(join(tmpdir(), 'aidraw-layout-actions-'));
  const path = join(directory, 'settings', 'workspace-layout.json');
  const persistence = new WorkspaceLayoutPreferenceStore(path);
  fixtures.push({ directory, persistence });
  await persistence.save(initial);
  let failed = false;
  const save = vi.fn(async (value: WorkspaceLayoutPreferences) => {
    if (failFirstSave && !failed) {
      failed = true;
      return { saved: false as const, message: 'Injected layout save refusal.' };
    }
    return { saved: true as const, preferences: await persistence.save(value) };
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { aidraw: { setWorkspaceLayoutPreferences: save }, setTimeout: vi.fn() },
  });
  useEditorStore.setState({ workspaceLayoutPreferences: initial, toast: undefined });
  const canonicalSnapshot = useEditorStore.getState().snapshot;
  const cancelInspectorResize = vi.fn();
  const render = () => {
    const context = {
      useEditorStore,
      workspaceLayoutPreferences: useEditorStore.getState().workspaceLayoutPreferences,
      setWorkspaceLayoutPreferences: useEditorStore.getState().setWorkspaceLayoutPreferences,
      resetInspectorLayoutPreferences,
      cancelInspectorResize,
    };
    const evaluate = (name: string) => {
      const expression = expressions.get(name);
      if (!expression) throw new Error(`Missing production layout callback ${name}`);
      return runInNewContext(ts.transpileModule(`(${expression})`, {
        compilerOptions: { target: ts.ScriptTarget.ES2022 },
      }).outputText, context);
    };
    return {
      resize: evaluate('onResizeCommit') as (width: number) => void,
      reset: evaluate('onResetLayout') as () => void,
    };
  };
  const assertSaved = async (expected: WorkspaceLayoutPreferences) => {
    expect(useEditorStore.getState().workspaceLayoutPreferences).toEqual(expected);
    expect(useEditorStore.getState().snapshot).toBe(canonicalSnapshot);
    await persistence.flush();
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ version: 3, preferences: expected });
    await expect(new WorkspaceLayoutPreferenceStore(path).bootstrap()).resolves.toEqual({ preferences: expected });
  };
  return { render, save, cancelInspectorResize, assertSaved };
}

describe('inspector layout callbacks and newer human preferences', () => {
  it.each([
    { inspectorCollapsed: false, mapSetupExpanded: false },
    { inspectorCollapsed: false, mapSetupExpanded: true },
    { inspectorCollapsed: true, mapSetupExpanded: false },
    { inspectorCollapsed: true, mapSetupExpanded: true },
  ])('resizes while preserving newer collapse/disclosure choices %j before persistence finishes', async (choices) => {
    const initial = { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, inspectorCollapsed: !choices.inspectorCollapsed, mapSetupExpanded: !choices.mapSetupExpanded };
    const f = await fixture(initial);
    const retained = f.render();
    const newer = { ...choices, inspectorExpandedWidth: 480, inspectorPanel: 'activity' as const };
    useEditorStore.getState().setWorkspaceLayoutPreferences(newer);
    retained.resize(424);
    const expected = { ...newer, inspectorExpandedWidth: 424 };
    expect(f.save.mock.calls.map(([value]) => value)).toEqual([newer, expected]);
    await f.assertSaved(expected);
    expect(f.cancelInspectorResize).not.toHaveBeenCalled();
  });

  it.each([false, true])('resets inspector fields while preserving newer Map setup %s', async (mapSetupExpanded) => {
    const f = await fixture({ ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, inspectorExpandedWidth: 472, mapSetupExpanded: !mapSetupExpanded });
    const retained = f.render();
    const newer = { inspectorCollapsed: true, inspectorExpandedWidth: 504, mapSetupExpanded, inspectorPanel: 'assets' as const };
    useEditorStore.getState().setWorkspaceLayoutPreferences(newer);
    retained.reset();
    const expected = { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, mapSetupExpanded, inspectorPanel: newer.inspectorPanel };
    expect(f.save.mock.calls.map(([value]) => value)).toEqual([newer, expected]);
    await f.assertSaved(expected);
    expect(f.cancelInspectorResize).toHaveBeenCalledOnce();
  });

  it.each(['resize', 'reset'] as const)('preserves a newer disclosure choice after a refused save when %s is retained', async (action) => {
    const f = await fixture({ ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, inspectorExpandedWidth: 472 }, true);
    const retained = f.render();
    const newer = { inspectorCollapsed: true, inspectorExpandedWidth: 504, mapSetupExpanded: true, inspectorPanel: 'animation' as const };
    useEditorStore.getState().setWorkspaceLayoutPreferences(newer);
    await vi.waitFor(() => expect(useEditorStore.getState().toast?.message).toBe('Injected layout save refusal.'));
    if (action === 'resize') retained.resize(424);
    else retained.reset();
    await f.assertSaved(action === 'resize' ? { ...newer, inspectorExpandedWidth: 424 } : { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES, mapSetupExpanded: true, inspectorPanel: newer.inspectorPanel });
  });

  it.each(['resize', 'reset'] as const)('retains fresh %s behavior and the strict version-three file', async (action) => {
    const initial = { inspectorCollapsed: true, inspectorExpandedWidth: 472, mapSetupExpanded: true, inspectorPanel: 'assets' as const };
    const f = await fixture(initial);
    const view = f.render();
    if (action === 'resize') view.resize(424);
    else view.reset();
    await f.assertSaved(action === 'resize' ? { ...initial, inspectorExpandedWidth: 424 } : resetInspectorLayoutPreferences(initial));
    expect(f.save).toHaveBeenCalledOnce();
  });
});
