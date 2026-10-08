import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceLayoutPreferences } from '../../src/common/workspace-layout';

// Execute this component's actual function with controlled hooks and a provider.
// Child tokens are element contracts; this does not mount React or the disclosure.
const source = readFileSync(new URL('../../src/renderer/components/MapObjectPropertyEditor.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('MapObjectPropertyEditor.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declaration = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'MapObjectPropertyEditor')!;
const compiled = ts.transpileModule('(' + declaration.getText(parsed).replace(/^export\s+/, '') + ')', { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
const base: WorkspaceLayoutPreferences = { inspectorCollapsed: false, inspectorExpandedWidth: 318, mapSetupExpanded: false, inspectorPanel: 'layers' };
const complete = (expanded: boolean): WorkspaceLayoutPreferences => ({ ...base, paletteCyclesExpanded: true, tilesetSetupExpanded: true, illustrationGuidesExpanded: true, illustrationLayerFiltersExpanded: true, illustrationObjectFiltersExpanded: true, illustrationTextStyleExpanded: true, illustrationShadowExpanded: true, mapObjectPropertiesExpanded: expanded });

function fixture(preferences: WorkspaceLayoutPreferences = base, onChange = vi.fn(() => true)) {
  const values: unknown[] = []; let cursor = 0;
  const state = { workspaceLayoutPreferences: preferences, setWorkspaceLayoutPreferences: vi.fn((next: WorkspaceLayoutPreferences) => { state.workspaceLayoutPreferences = next; }) };
  const provider = Object.assign((selector: (value: typeof state) => unknown) => selector(state), { getState: () => state });
  const renderComponent = runInNewContext(compiled, {
    React: { createElement: (type: string, props: unknown, ...children: unknown[]) => ({ type, props: { ...props as object, ...(children.length ? { children: children.length === 1 ? children[0] : children } : {}) } }) },
    useState: (initial: unknown) => { const index = cursor++; if (!(index in values)) values[index] = initial; return [values[index], (value: unknown) => { values[index] = value; }]; },
    useEditorStore: provider, CustomPropertyEditor: 'custom-properties', MapSetupDisclosure: 'disclosure',
  });
  const shape = { id: 'controlled-shape', properties: { exact: 'value' } };
  const render = (disabled = false, properties = shape.properties) => { cursor = 0; return renderComponent({ shape: { ...shape, properties }, disabled, onChange }); };
  return { state, onChange, render, shape };
}

describe('map-object property disclosure component source', () => {
  it.each([undefined, false, true])('uses stored %s or legacy expanded presentation with the shared child contract', expanded => {
    const f = fixture(expanded === undefined ? base : complete(expanded)), tree = f.render();
    expect(tree.type).toBe('disclosure');
    expect(tree.props).toMatchObject({ label: 'Object properties', idPrefix: 'map-object-properties', summary: '1 custom property', expanded: expanded ?? true });
    expect(tree.props.children.type).toBe('custom-properties');
    expect(tree.props.children.props).toMatchObject({ title: 'Object properties', scopeLabel: 'Map object', className: 'map-object-properties', properties: f.shape.properties, disabled: expanded === false, nameDraft: '', valueDraft: '' });
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.state.setWorkspaceLayoutPreferences).not.toHaveBeenCalled();
  });
  it('counts only the retained own keys, including a literal prototype key', () => {
    const f = fixture();
    for (const [properties, summary] of [[{}, '0 custom properties'], [{ exact: 'value' }, '1 custom property'], [JSON.parse('{"__proto__":"literal","enabled":false,"count":2}'), '3 custom properties']] as const) expect(f.render(false, properties as typeof f.shape.properties).props.summary).toBe(summary);
  });
  it('keeps drafts and the child across close and reopen while respecting protected parent presentation', () => {
    const f = fixture(), first = f.render();
    first.props.children.props.onNameDraftChange('kept key'); first.props.children.props.onValueDraftChange('kept value');
    first.props.onExpandedChange(false); const closed = f.render();
    expect(closed.props.expanded).toBe(false); expect(closed.props.children.type).toBe('custom-properties');
    expect(closed.props.children.props).toMatchObject({ disabled: true, nameDraft: 'kept key', valueDraft: 'kept value' });
    closed.props.onExpandedChange(true); const reopened = f.render();
    expect(reopened.props.children.props).toMatchObject({ disabled: false, nameDraft: 'kept key', valueDraft: 'kept value' });
    expect(f.render(true).props.children.props.disabled).toBe(true);
  });
  it('merges the latest workspace choice through a retained toggle and fills only missing legacy disclosure values', () => {
    const f = fixture(), toggle = f.render().props.onExpandedChange;
    const latest = { ...complete(true), inspectorExpandedWidth: 504, inspectorPanel: 'activity' as const, paletteCyclesExpanded: false, tilesetSetupExpanded: false, illustrationShadowExpanded: false };
    f.state.workspaceLayoutPreferences = latest; toggle(false);
    expect(f.state.setWorkspaceLayoutPreferences).toHaveBeenLastCalledWith({ ...latest, mapObjectPropertiesExpanded: false });
    f.state.workspaceLayoutPreferences = { ...base, inspectorExpandedWidth: 472, inspectorPanel: 'assets' }; toggle(true);
    expect(f.state.setWorkspaceLayoutPreferences).toHaveBeenLastCalledWith({ ...complete(true), inspectorExpandedWidth: 472, inspectorPanel: 'assets' });
    expect(f.onChange).not.toHaveBeenCalled();
  });
  it('refuses retained Apply and Delete handoffs immediately after close and permits them after explicit reopen', () => {
    for (const action of ['set', 'delete']) {
      const f = fixture(), first = f.render(), retained = first.props.children.props.onChange, next = { exact: action };
      first.props.onExpandedChange(false);
      expect(retained(next, action)).toBe(false); expect(f.onChange).not.toHaveBeenCalled();
      first.props.onExpandedChange(true);
      expect(retained(next, action)).toBe(true); expect(f.onChange).toHaveBeenCalledExactlyOnceWith(next, action);
    }
  });
  it('allows an already-dispatched reply to settle after collapse without replay or cancellation', async () => {
    let resolve!: (value: boolean) => void;
    const pending = new Promise<boolean>(done => { resolve = done; }), onChange = vi.fn(() => pending), f = fixture(base, onChange as any), first = f.render();
    const result = first.props.children.props.onChange({ exact: 'confirmed' }, 'set');
    expect(result).toBe(pending); first.props.onExpandedChange(false); resolve(true);
    await expect(result).resolves.toBe(true); expect(onChange).toHaveBeenCalledOnce(); expect(f.state.workspaceLayoutPreferences.mapObjectPropertiesExpanded).toBe(false);
  });
});
