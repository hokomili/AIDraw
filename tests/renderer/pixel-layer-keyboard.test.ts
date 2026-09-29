import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, type PixelLayer, type TilemapLayer } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { flattenLayerTree } from '../../src/common/layer-tree';
import { shortcutSections } from '../../src/renderer/shortcuts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
let action = ''; let keyHandler = ''; let refHandler = ''; let shortcuts = '';
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'navigateLayer') action = node.initializer!.getText(parsed);
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button' && node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'className' && attribute.initializer?.getText(parsed) === '"layer-main"')) {
    for (const attribute of node.attributes.properties) if (ts.isJsxAttribute(attribute)) {
      const name = attribute.name.getText(parsed); const initial = attribute.initializer;
      if (name === 'aria-keyshortcuts' && initial && ts.isStringLiteral(initial)) shortcuts = initial.text;
      if (initial && ts.isJsxExpression(initial)) {
        if (name === 'onKeyDown') keyHandler = initial.expression!.getText(parsed);
        if (name === 'ref') refHandler = initial.expression!.getText(parsed);
      }
    }
  }
  ts.forEachChild(node, visit);
}; visit(panel);
function evaluate(expression: string, context: Record<string, unknown>): (...args: any[]) => void {
  if (!expression) throw new Error('Missing layer keyboard binding');
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return action; })()`, context);
}
function fixture(kind: 'sprite' | 'tilemap', collapsed = false) {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId];
  if (asset.type === 'tileset') throw new Error('Expected layered asset');
  const leaf = asset.layers[asset.layerIds[0]]; leaf.parentId = 'group';
  const group = { ...leaf, id: 'group', name: 'Group', type: 'group' as const, parentId: undefined, childIds: [leaf.id] };
  if ('chunks' in group) delete group.chunks;
  asset.layers.group = group;
  for (const id of ['lower', 'upper']) asset.layers[id] = { ...leaf, id, name: id, parentId: undefined };
  asset.layerIds = ['lower', 'group', 'upper'];
  const flattenedLayers = flattenLayerTree<PixelLayer | TilemapLayer>(asset.layers, asset.layerIds, new Set(collapsed ? ['group'] : []));
  const nodes = new Map(flattenedLayers.map(({ entry }) => [entry.id, { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }]));
  const layerButtons = { current: new Map<string, unknown>() }; const setSelected = vi.fn();
  const deletionLifetime = { current: { mounted: true, pending: false } }; let live = document;
  const setCollapsedLayerIds = vi.fn<(update: (current: Set<string>) => Set<string>) => void>();
  const context = { document, asset, flattenedLayers, collapsedLayerIds: new Set(collapsed ? ['group'] : []), setCollapsedLayerIds, layerButtons, setSelected, deletionLifetime, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } };
  setCollapsedLayerIds.mockImplementation((update) => { context.collapsedLayerIds = update(context.collapsedLayerIds); });
  for (const [id, node] of nodes) evaluate(refHandler, { layer: { id }, layerButtons })(node);
  const render = () => {
    context.flattenedLayers = flattenLayerTree<PixelLayer | TilemapLayer>(asset.layers, asset.layerIds, context.collapsedLayerIds);
    const shown = new Set(context.flattenedLayers.map(({ entry }) => entry.id));
    for (const [id, node] of nodes) if (!shown.has(id)) { node.isConnected = false; evaluate(refHandler, { layer: { id }, layerButtons })(null); }
    for (const { entry } of context.flattenedLayers) {
      const node = nodes.get(entry.id) ?? { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
      node.isConnected = true; nodes.set(entry.id, node); evaluate(refHandler, { layer: entry, layerButtons })(node);
    }
  };
  const navigateLayer = evaluate(action, context);
  const press = (key: string, id: string, patch: Record<string, unknown> = {}) => {
    const node = nodes.get(id); const event = { key, target: node, currentTarget: node, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...patch };
    evaluate(keyHandler, { layer: { id }, navigateLayer })(event); return event;
  };
  return { ...context, leaf, nodes, press, render, collapsed: () => context.collapsedLayerIds, setLive(value: typeof document) { live = value; } };
}

describe('sprite and map layer keyboard navigation', () => {
  for (const kind of ['sprite', 'tilemap'] as const) {
    it.each(['ArrowDown', 'ArrowUp', 'Home', 'End'])(`${kind} ${'%s'} selects and focuses the layer in visible order`, (key) => {
      const f = fixture(kind); const before = structuredClone(f.document);
      const from = key === 'ArrowDown' || key === 'End' ? 'group' : f.leaf.id;
      const target = key === 'ArrowDown' ? f.leaf.id : key === 'ArrowUp' ? 'group' : key === 'Home' ? 'upper' : 'lower';
      const event = f.press(key, from);
      expect(f.setSelected).toHaveBeenCalledExactlyOnceWith(target);
      expect(f.nodes.get(target)!.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
      expect(f.nodes.get(target)!.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
      expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.document).toEqual(before);
    });
    it(`${kind} skips collapsed children and keeps boundary keys on the focused row`, () => {
      const f = fixture(kind, true);
      f.press('ArrowDown', 'group'); expect(f.setSelected).toHaveBeenLastCalledWith('lower');
      f.press('ArrowDown', 'lower'); expect(f.setSelected).toHaveBeenLastCalledWith('lower');
      f.press('ArrowUp', 'upper'); expect(f.setSelected).toHaveBeenLastCalledWith('upper');
      expect(f.setSelected.mock.calls.flat()).not.toContain(f.leaf.id);
    });
    it(`${kind} expands, enters, returns to and collapses a group through Left/Right`, () => {
      const f = fixture(kind, true); const before = structuredClone(f.document);
      f.press('ArrowRight', 'group'); expect(f.collapsed().has('group')).toBe(false); expect(f.setSelected).toHaveBeenLastCalledWith('group');
      f.render(); f.press('ArrowRight', 'group'); expect(f.setSelected).toHaveBeenLastCalledWith(f.leaf.id); expect(f.nodes.get(f.leaf.id)!.focus).toHaveBeenCalledOnce();
      f.press('ArrowLeft', f.leaf.id); expect(f.setSelected).toHaveBeenLastCalledWith('group');
      f.press('ArrowLeft', 'group'); expect(f.collapsed().has('group')).toBe(true); expect(f.setSelected).toHaveBeenLastCalledWith('group');
      f.render(); expect(f.layerButtons.current.has(f.leaf.id)).toBe(false); expect(f.document).toEqual(before);
    });
    it(`${kind} keeps root/leaf edges in place without changing disclosure`, () => {
      const f = fixture(kind); f.press('ArrowLeft', 'upper'); expect(f.setSelected).toHaveBeenLastCalledWith('upper');
      f.press('ArrowRight', f.leaf.id); expect(f.setSelected).toHaveBeenLastCalledWith(f.leaf.id);
      expect(f.setCollapsedLayerIds).not.toHaveBeenCalled();
    });
    it(`${kind} selects the parent of a collapsed nested group`, () => {
      const f = fixture(kind);
      const nested = { ...f.asset.layers.group, id: 'nested', parentId: 'group', childIds: [f.leaf.id] };
      f.asset.layers.nested = nested; f.asset.layers.group.childIds = [nested.id]; f.leaf.parentId = nested.id;
      f.setCollapsedLayerIds(() => new Set([nested.id])); f.render();
      f.press('ArrowLeft', nested.id); expect(f.setSelected).toHaveBeenLastCalledWith('group');
      expect(f.collapsed().has(nested.id)).toBe(true);
    });
  }
  it.each(['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'defaultPrevented', 'composing', 'descendant', 'unhandled'])('leaves %s input owned by its existing handler', (condition) => {
    const f = fixture('sprite');
    const patch = condition === 'composing' ? { nativeEvent: { isComposing: true } } : condition === 'descendant' ? { target: {} } : { [condition]: true };
    const event = f.press(condition === 'unhandled' ? 'Enter' : 'ArrowDown', 'upper', patch);
    expect(f.setSelected).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(['document', 'asset', 'revision', 'unmounted', 'disconnected', 'removed ref'])('ignores a %s that no longer owns the layer input', (condition) => {
    const f = fixture('sprite'); const live = structuredClone(f.document);
    if (condition === 'document') live.id = 'other';
    if (condition === 'asset') live.activeAssetId = 'other';
    if (condition === 'revision') live.revision++;
    if (condition === 'unmounted') f.deletionLifetime.current.mounted = false;
    if (condition === 'disconnected') f.nodes.get('group')!.isConnected = false;
    if (condition === 'removed ref') evaluate(refHandler, { layer: { id: 'group' }, layerButtons: f.layerButtons })(null);
    f.setLive(live); f.press('ArrowDown', 'upper'); expect(f.setSelected).not.toHaveBeenCalled();
  });
  it('advertises the fixed keys on layer buttons and in the pixel shortcut guide', () => {
    expect(shortcuts).toBe('ArrowUp ArrowDown ArrowLeft ArrowRight Home End');
    expect(shortcutSections('pixel').flatMap((section) => section.entries).find((entry) => entry.id === 'pixel-layers')).toMatchObject({ keys: ['Arrow Up / Down', 'Home / End', 'Arrow Left / Right'] });
    expect(shortcutSections('illustration').flatMap((section) => section.entries).some((entry) => entry.id === 'pixel-layers')).toBe(false);
  });
});
