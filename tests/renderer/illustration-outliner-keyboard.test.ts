import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { IDENTITY_TRANSFORM, createIllustrationDocument, migrateDocument, type ShapeObject } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { shortcutSections } from '../../src/renderer/shortcuts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'IllustrationLayers')!;
let action = ''; const handlers: Record<string, string> = {}; const shortcuts: Record<string, string> = {}; const datasets: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'navigateOutliner') action = node.initializer!.getText(parsed);
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button') {
    const className = node.attributes.properties.find((attr) => ts.isJsxAttribute(attr) && attr.name.getText(parsed) === 'className') as ts.JsxAttribute | undefined;
    const kind = className?.initializer?.getText(parsed) === '"object-main"' ? 'object' : className?.initializer?.getText(parsed) === '"layer-main"' ? 'layer' : undefined;
    if (kind) for (const attr of node.attributes.properties) if (ts.isJsxAttribute(attr)) {
      if (attr.name.getText(parsed) === 'onKeyDown') handlers[kind] = (attr.initializer as ts.JsxExpression).expression!.getText(parsed);
      if (attr.name.getText(parsed) === 'aria-keyshortcuts') shortcuts[kind] = (attr.initializer as ts.StringLiteral).text;
      if (attr.name.getText(parsed) === `data-${kind}-id`) datasets[kind] = (attr.initializer as ts.JsxExpression).expression!.getText(parsed);
    }
  }
  ts.forEachChild(node, visit);
}; visit(panel);
function evaluate(expression: string, context: Record<string, unknown>) { return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context); }
function fixture(rows = ['layer', 'group', 'child', 'lower', 'paint'], collapsed: string[] = [], query = '') {
  const document = createIllustrationDocument(); const vector = Object.values(document.layers).find((layer) => layer.type === 'vector')!; const paint = Object.values(document.layers).find((layer) => layer.type === 'paint')!;
  const outer = { ...vector, id: 'outer', type: 'group' as const, childIds: ['layer', 'paint'] }; delete (outer as { objectIds?: string[] }).objectIds;
  document.layers = { layer: { ...vector, id: 'layer', parentId: 'outer', objectIds: ['lower', 'group', 'child'] }, paint: { ...paint, id: 'paint', parentId: 'outer' }, outer }; document.layerIds = ['outer'];
  const base = { name: 'Object', revision: 0, layerId: 'layer', createdAt: document.createdAt, updatedAt: document.updatedAt, createdBy: 'human', visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: { ...IDENTITY_TRANSFORM } };
  const shape = (id: string): ShapeObject => ({ ...base, id, type: 'shape', shape: 'rectangle', width: 10, height: 10, fill: { kind: 'solid', color: '#123456' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } });
  document.objects = { group: { ...base, id: 'group', type: 'group', childIds: ['child'] }, child: shape('child'), lower: shape('lower') }; migrateDocument(document);
  let live = document;
  const nodes = new Map(rows.map((id) => [id, { isConnected: true, dataset: Object.hasOwn(document.layers, id) ? { layerId: id } : { objectId: id }, focus: vi.fn(), scrollIntoView: vi.fn() }]));
  let displayed = rows;
  const list = { isConnected: true, querySelectorAll: vi.fn(() => displayed.map((id) => nodes.get(id)!)) };
  const collapsedIds = new Set(collapsed); const toggleCollapsed = vi.fn((id: string) => { if (collapsedIds.has(id)) collapsedIds.delete(id); else collapsedIds.add(id); });
  const context = { document, normalizedQuery: query, collapsedIds, toggleCollapsed, objectListRef: { current: list as typeof list | null }, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) }, selectionAnchor: { current: 'old' as string | undefined }, setSelected: vi.fn(), setSelectedObjects: vi.fn(), setRenamingObjectId: vi.fn() };
  const navigateOutliner = evaluate(action, context);
  const press = (key: string, id: string, patch: Record<string, unknown> = {}) => {
    const node = nodes.get(id)!; const event = { key, target: node, currentTarget: node, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(function (this: { defaultPrevented: boolean }) { this.defaultPrevented = true; }), stopPropagation: vi.fn(), ...patch };
    evaluate(handlers[node.dataset.layerId ? 'layer' : 'object'], { navigateOutliner, object: { id }, setRenamingObjectId: context.setRenamingObjectId })(event); return event;
  };
  return { ...context, nodes, list, press, display(ids: string[]) { displayed = ids; }, setLive(value: typeof document) { live = value; } };
}

describe('illustration outliner keyboard selection', () => {
  it.each([
    { key: 'ArrowDown', from: 'layer', to: 'group' }, { key: 'ArrowDown', from: 'child', to: 'lower' },
    { key: 'ArrowUp', from: 'group', to: 'layer' }, { key: 'ArrowUp', from: 'paint', to: 'lower' },
    { key: 'Home', from: 'child', to: 'layer' }, { key: 'End', from: 'layer', to: 'paint' },
  ])('$key from $from selects and focuses $to', ({ key, from, to }) => {
    const f = fixture(); const before = structuredClone(f.document); const event = f.press(key, from); const node = f.nodes.get(to)!;
    if (node.dataset.objectId) { expect(f.setSelectedObjects).toHaveBeenCalledExactlyOnceWith([to]); expect(f.setSelected).not.toHaveBeenCalled(); }
    else { expect(f.setSelected).toHaveBeenCalledExactlyOnceWith(to); expect(f.setSelectedObjects).not.toHaveBeenCalled(); }
    expect(f.selectionAnchor.current).toBe(node.dataset.objectId); expect(node.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(node.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(event.defaultPrevented).toBe(true); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.document).toEqual(before); expect(f.setRenamingObjectId).not.toHaveBeenCalled();
  });
  it('uses displayed filtered/collapsed rows and retains boundary focus', () => {
    const f = fixture(['layer', 'group', 'paint']); f.press('ArrowDown', 'group'); expect(f.setSelected).toHaveBeenLastCalledWith('paint');
    f.press('ArrowUp', 'layer'); expect(f.setSelected).toHaveBeenLastCalledWith('layer'); f.press('ArrowDown', 'paint'); expect(f.setSelected).toHaveBeenLastCalledWith('paint'); expect(f.setSelectedObjects).not.toHaveBeenCalled();
  });
  it.each([{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { target: {} }])('keeps foreign key ownership (%j)', (patch) => {
    const f = fixture(); const event = f.press('ArrowDown', 'group', patch); expect(f.setSelectedObjects).not.toHaveBeenCalled(); expect(f.setSelected).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
  });
  it.each(['document', 'revision', 'kind', 'unmounted', 'detached list', 'detached button'])('refuses a stale %s', (change) => {
    const f = fixture();
    if (change === 'document') f.setLive({ ...f.document, id: 'other' });
    if (change === 'revision') f.setLive({ ...f.document, revision: 1 });
    if (change === 'kind') f.setLive({ ...f.document, kind: 'pixel' } as unknown as typeof f.document);
    if (change === 'unmounted') f.objectListRef.current = null;
    if (change === 'detached list') f.list.isConnected = false;
    if (change === 'detached button') f.nodes.get('group')!.isConnected = false;
    const event = f.press('ArrowDown', 'group'); expect(f.setSelectedObjects).not.toHaveBeenCalled(); expect(f.setSelected).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
  });
  it('skips missing, inherited and disconnected targets', () => {
    const f = fixture(['layer', 'missing', 'constructor', 'child', 'paint']); f.nodes.get('child')!.isConnected = false;
    f.press('ArrowDown', 'layer'); expect(f.setSelected).toHaveBeenCalledExactlyOnceWith('paint'); expect(f.setSelectedObjects).not.toHaveBeenCalled();
  });
  it.each(['F2', 'Enter', ' '])('preserves the existing %s route', (key) => {
    const f = fixture(); const event = f.press(key, 'child'); expect(f.setSelectedObjects).not.toHaveBeenCalled(); expect(f.setSelected).not.toHaveBeenCalled();
    if (key === 'F2') { expect(f.setRenamingObjectId).toHaveBeenCalledExactlyOnceWith('child'); expect(event.defaultPrevented).toBe(true); }
    else { expect(f.setRenamingObjectId).not.toHaveBeenCalled(); expect(event.defaultPrevented).toBe(false); }
  });
  it('exposes fixed keys and authored row identities', () => {
    expect(shortcuts).toEqual({ object: 'ArrowUp ArrowDown ArrowLeft ArrowRight Home End F2', layer: 'ArrowUp ArrowDown ArrowLeft ArrowRight Home End' }); expect(datasets).toEqual({ object: 'object.id', layer: 'id' });
    expect(shortcutSections('illustration').flatMap((section) => section.entries).find((entry) => entry.id === 'illustration-outliner')).toMatchObject({ scope: 'illustration', keys: ['Arrow Up / Down', 'Home / End', 'Arrow Left / Right'] });
  });
  it('expands, enters, returns to and collapses an object group', () => {
    const f = fixture(undefined, ['group']); const before = structuredClone(f.document); f.display(['layer', 'group', 'lower', 'paint']);
    f.press('ArrowRight', 'group'); expect(f.collapsedIds.has('group')).toBe(false); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['group']);
    f.display(['layer', 'group', 'child', 'lower', 'paint']); f.press('ArrowRight', 'group'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['child']);
    f.press('ArrowLeft', 'child'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['group']);
    f.press('ArrowLeft', 'group'); expect(f.collapsedIds.has('group')).toBe(true); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['group']); expect(f.document).toEqual(before);
  });
  it('expands and enters a vector layer, then returns from a root object', () => {
    const f = fixture(undefined, ['layer']); f.display(['layer', 'paint']);
    f.press('ArrowRight', 'layer'); expect(f.collapsedIds.has('layer')).toBe(false); expect(f.setSelected).toHaveBeenLastCalledWith('layer');
    f.display(['layer', 'group', 'child', 'lower', 'paint']); f.press('ArrowRight', 'layer'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['group']);
    f.press('ArrowLeft', 'lower'); expect(f.setSelected).toHaveBeenLastCalledWith('layer');
    f.press('ArrowLeft', 'layer'); expect(f.collapsedIds.has('layer')).toBe(true);
  });
  it('navigates layer groups and returns from paint layers without collapsing paint', () => {
    const f = fixture(['outer', 'layer', 'group', 'child', 'lower', 'paint'], ['outer']); f.display(['outer']);
    f.press('ArrowRight', 'outer'); expect(f.collapsedIds.has('outer')).toBe(false);
    f.display(['outer', 'layer', 'group', 'child', 'lower', 'paint']); f.press('ArrowRight', 'outer'); expect(f.setSelected).toHaveBeenLastCalledWith('layer');
    f.press('ArrowLeft', 'layer'); f.press('ArrowLeft', 'layer'); expect(f.setSelected).toHaveBeenLastCalledWith('outer');
    f.press('ArrowLeft', 'paint'); expect(f.setSelected).toHaveBeenLastCalledWith('outer'); expect(f.collapsedIds.has('paint')).toBe(false);
  });
  it('keeps filter results expanded while allowing parent/child selection', () => {
    const f = fixture(['outer', 'layer', 'group', 'child'], ['outer', 'layer', 'group'], 'child'); const before = structuredClone(f.document);
    f.press('ArrowRight', 'outer'); expect(f.setSelected).toHaveBeenLastCalledWith('layer');
    f.press('ArrowRight', 'layer'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['group']);
    f.press('ArrowRight', 'group'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['child']);
    f.press('ArrowLeft', 'child'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['group']);
    f.press('ArrowLeft', 'group'); expect(f.setSelected).toHaveBeenLastCalledWith('layer'); f.press('ArrowLeft', 'layer'); expect(f.setSelected).toHaveBeenLastCalledWith('outer');
    expect(f.toggleCollapsed).not.toHaveBeenCalled(); expect(f.document).toEqual(before);
  });
  it('retains a leaf/empty group or unavailable parent as the boundary', () => {
    const f = fixture(['group', 'lower', 'paint'], ['group']);
    f.press('ArrowLeft', 'group'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['group']);
    f.press('ArrowRight', 'lower'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['lower']);
    f.press('ArrowRight', 'group'); f.press('ArrowRight', 'group'); expect(f.setSelectedObjects).toHaveBeenLastCalledWith(['group']);
    f.press('ArrowRight', 'paint'); expect(f.setSelected).toHaveBeenLastCalledWith('paint');
  });
});
