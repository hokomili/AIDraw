import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, type PixelLayer, type TilemapLayer } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { flattenLayerTree } from '../../src/common/layer-tree';
import { menuTypeahead, type MenuTypeaheadState } from '../../src/renderer/popover-navigation';
import { shortcutSections } from '../../src/renderer/shortcuts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
let action = ''; let keyHandler = ''; let refHandler = ''; let blurHandler = ''; let clickHandler = ''; let resetSearch = ''; let searchScope = ''; let shortcuts = '';
let refBinder = '';
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'navigateLayer') action = node.initializer!.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'bindLayerButton') refBinder = node.initializer!.getText(parsed);
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.arguments[0]?.getText(parsed).includes('layerSearch.current')) {
    resetSearch = node.arguments[0].getText(parsed); searchScope = node.arguments[1].getText(parsed);
  }
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button' && node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'className' && attribute.initializer?.getText(parsed) === '"layer-main"')) {
    for (const attribute of node.attributes.properties) if (ts.isJsxAttribute(attribute)) {
      const name = attribute.name.getText(parsed); const initial = attribute.initializer;
      if (name === 'aria-keyshortcuts' && initial && ts.isStringLiteral(initial)) shortcuts = initial.text;
      if (initial && ts.isJsxExpression(initial)) {
        if (name === 'onKeyDown') keyHandler = initial.expression!.getText(parsed);
        if (name === 'ref') refHandler = initial.expression!.getText(parsed);
        if (name === 'onBlur') blurHandler = initial.expression!.getText(parsed);
        if (name === 'onClick') clickHandler = initial.expression!.getText(parsed);
      }
    }
  }
  ts.forEachChild(node, visit);
}; visit(panel);
const clickScopes = new WeakMap<object, Record<string, unknown>>();
const refScopes = new WeakMap<object, { registrations: { current: WeakMap<object, Map<string, object>> }; callbacks: Map<string, (...args: any[]) => any> }>();
function evaluate(expression: string, context: Record<string, unknown>): (...args: any[]) => any {
  if (!expression) throw new Error('Missing layer keyboard binding');
  let refScope = refScopes.get(context.layerButtons as object);
  if (expression === refHandler && refBinder && !refScope) {
    refScope = { registrations: { current: new WeakMap() }, callbacks: new Map() };
    refScopes.set(context.layerButtons as object, refScope);
  }
  const binder = expression === refHandler && refBinder ? `const bindLayerButton = ${refBinder};` : '';
  const scope = expression === clickHandler || expression === blurHandler ? clickScopes.get(context.layerSearch as object) : undefined;
  const row = expression === blurHandler && scope ? (scope.flattenedLayers as Array<{ entry: { id: string } }>)[0].entry : undefined;
  const action = runInNewContext(`(() => { ${ts.transpileModule(`${binder} const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return action; })()`, scope ? { ...scope, ...(row ? { layer: row } : {}), ...context } : refScope && binder ? { ...context, layerButtonRegistrations: refScope.registrations } : context);
  if (refScope && binder) return (node: unknown) => {
    const id = (context.layer as { id: string }).id;
    if (node) { refScope.callbacks.set(id, action); return action(node); }
    const registered = refScope.callbacks.get(id); refScope.callbacks.delete(id); return registered?.(node);
  };
  if (scope && row) return (event: { currentTarget: { closest(selector: string): unknown }; relatedTarget: unknown }) => {
    const source = (scope.layerButtons as { current: Map<string, { closest?: (selector: string) => unknown }> }).current.get(row.id)!;
    const closest = source.closest;
    source.closest = (selector) => event.currentTarget.closest(selector);
    try { return action({ ...event, currentTarget: source }); }
    finally { if (closest) source.closest = closest; else delete source.closest; }
  };
  return scope ? (event?: unknown) => action(event ?? { currentTarget: (scope.layerButtons as { current: Map<string, unknown> }).current.get((context.layer as { id: string }).id) }) : action;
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
  const layerSearch = { current: { query: '', at: 0 } as MenuTypeaheadState };
  const deletionLifetime = { current: { mounted: true, pending: false } }; let live = document;
  const setCollapsedLayerIds = vi.fn<(update: (current: Set<string>) => Set<string>) => void>();
  const context = { document, asset, flattenedLayers, collapsedLayerIds: new Set(collapsed ? ['group'] : []), setCollapsedLayerIds, layerButtons, setSelected, deletionLifetime, layerSearch, menuTypeahead, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } };
  clickScopes.set(layerSearch, context);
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
    const node = nodes.get(id); const event = { key, timeStamp: 100, target: node, currentTarget: node, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...patch };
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
    expect(shortcutSections('pixel').flatMap((section) => section.entries).find((entry) => entry.id === 'pixel-layers')).toMatchObject({ keys: ['Arrow Up / Down', 'Home / End', 'Arrow Left / Right', 'Type a name'] });
    expect(shortcutSections('illustration').flatMap((section) => section.entries).some((entry) => entry.id === 'pixel-layers')).toBe(false);
  });
});

describe('displayed pixel-layer name navigation', () => {
  function namedFixture(kind: 'sprite' | 'tilemap' = 'sprite', collapsed = false) {
    const f = fixture(kind, collapsed);
    f.asset.layers.upper.name = 'Echo'; f.asset.layers.group.name = 'Deer family'; f.leaf.name = 'Deer child'; f.asset.layers.lower.name = 'Delta';
    return f;
  }
  for (const kind of ['sprite', 'tilemap'] as const) {
    it(`${kind} selects exact prefix and repeated-letter matches in displayed order`, () => {
      const f = namedFixture(kind); const before = structuredClone(f.document);
      f.press('d', 'upper'); f.press('e', 'group'); expect(f.setSelected.mock.calls).toEqual([['group'], ['group']]);
      expect(f.nodes.get('group')!.focus).toHaveBeenCalledTimes(2);
      f.layerSearch.current = { query: '', at: 0 }; f.setSelected.mockClear();
      for (const from of ['upper', 'group', f.leaf.id, 'lower']) expect(f.press('d', from).preventDefault).toHaveBeenCalledOnce();
      expect(f.setSelected.mock.calls).toEqual([['group'], [f.leaf.id], ['lower'], ['group']]);
      expect(f.setCollapsedLayerIds).not.toHaveBeenCalled(); expect(f.document).toEqual(before);
    });
    it(`${kind} excludes collapsed descendants from repeated name matches`, () => {
      const f = namedFixture(kind, true); const before = structuredClone(f.document);
      f.press('d', 'upper'); f.press('d', 'group'); f.press('d', 'lower');
      expect(f.setSelected.mock.calls).toEqual([['group'], ['lower'], ['group']]);
      expect(f.layerButtons.current.has(f.leaf.id)).toBe(false); expect(f.collapsed().has('group')).toBe(true); expect(f.document).toEqual(before);
    });
  }
  it('accepts uppercase Shift names and consumes misses while preserving other event owners', () => {
    const f = namedFixture(); expect(f.press('D', 'upper', { shiftKey: true }).preventDefault).toHaveBeenCalledOnce();
    expect(f.setSelected).toHaveBeenCalledExactlyOnceWith('group'); f.setSelected.mockClear();
    const miss = f.press('x', 'group'); expect(miss.preventDefault).toHaveBeenCalledOnce(); expect(miss.stopPropagation).toHaveBeenCalledOnce(); expect(f.setSelected).not.toHaveBeenCalled();
    for (const patch of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { target: {} }]) {
      const event = f.press('d', 'upper', patch); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    }
    expect(f.press('F1', 'upper').preventDefault).not.toHaveBeenCalled(); expect(f.press(' ', 'upper').preventDefault).not.toHaveBeenCalled(); expect(f.setSelected).not.toHaveBeenCalled();
  });
  it('refuses printable input from retired documents, assets, revisions, mounts or targets', () => {
    for (const condition of ['document', 'asset', 'revision', 'unmounted', 'disconnected', 'removed ref']) {
      const f = namedFixture(); const live = structuredClone(f.document);
      if (condition === 'document') live.id = 'other'; if (condition === 'asset') live.activeAssetId = 'other'; if (condition === 'revision') live.revision++;
      if (condition === 'unmounted') f.deletionLifetime.current.mounted = false;
      if (condition === 'disconnected') f.nodes.get('group')!.isConnected = false;
      if (condition === 'removed ref') evaluate(refHandler, { layer: { id: 'group' }, layerButtons: f.layerButtons })(null);
      f.setLive(live); const event = f.press('d', 'upper'); expect(f.setSelected).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
    }
  });
  it('retains a prefix between names in its own list and resets on metadata, other lists, activation and owner retirement', () => {
    const f = namedFixture(); const list = {}; const otherList = {};
    class Element {
      constructor(readonly name: boolean, readonly list: object) {}
      matches() { return this.name; }
      closest() { return this.list; }
    }
    const source = new Element(true, list); const blur = evaluate(blurHandler, { layerSearch: f.layerSearch, HTMLElement: Element });
    f.press('d', 'upper'); blur({ currentTarget: source, relatedTarget: new Element(true, list) }); expect(f.layerSearch.current.query).toBe('d');
    for (const relatedTarget of [new Element(false, list), new Element(true, otherList), null, {}]) {
      f.layerSearch.current = { query: 'd', at: 100 }; blur({ currentTarget: source, relatedTarget }); expect(f.layerSearch.current.query).toBe('');
    }
    f.press('e', 'group'); expect(f.setSelected).toHaveBeenLastCalledWith('upper');
    evaluate(clickHandler, { layerSearch: f.layerSearch, layer: { id: 'group' }, setSelected: f.setSelected })();
    expect(f.layerSearch.current.query).toBe(''); expect(f.setSelected).toHaveBeenLastCalledWith('group');
    f.layerSearch.current = { query: 'd', at: 100 }; const cleanup = evaluate(resetSearch, { layerSearch: f.layerSearch })(); expect(f.layerSearch.current.query).toBe('');
    f.layerSearch.current = { query: 'd', at: 100 }; cleanup(); expect(f.layerSearch.current.query).toBe(''); expect(searchScope).toBe('[collapsedLayerOwner]');
  });
  it('restarts the query after a timeout or explicit navigation', () => {
    const f = namedFixture(); f.press('d', 'upper', { timeStamp: 100 }); f.press('e', 'group', { timeStamp: 801 }); expect(f.setSelected).toHaveBeenLastCalledWith('upper');
    f.press('d', 'upper', { timeStamp: 900 }); f.press('ArrowDown', 'group', { timeStamp: 901 }); expect(f.setSelected).toHaveBeenLastCalledWith(f.leaf.id);
    f.press('e', f.leaf.id, { timeStamp: 902 }); expect(f.setSelected).toHaveBeenLastCalledWith('upper');
  });
});

describe('pixel-layer keyboard source ownership', () => {
  for (const kind of ['sprite', 'tilemap'] as const) {
    it.each([
      ['ArrowDown', 'disconnected'], ['g', 'disconnected'],
      ['ArrowDown', 'replaced ref'], ['g', 'replaced ref'],
    ])(`${kind} ignores %s from a %s source button`, (key, condition) => {
      const f = fixture(kind); const before = structuredClone(f.document);
      f.layerSearch.current = { query: 'newer', at: 50 }; const query = { ...f.layerSearch.current };
      if (condition === 'disconnected') f.nodes.get('upper')!.isConnected = false;
      else f.layerButtons.current.set('upper', { isConnected: true });
      const event = f.press(key, 'upper');
      expect(f.setSelected).not.toHaveBeenCalled(); expect(f.setCollapsedLayerIds).not.toHaveBeenCalled();
      expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
      expect(f.layerSearch.current).toEqual(query); expect(f.document).toEqual(before);
      expect(f.nodes.get('group')!.focus).not.toHaveBeenCalled(); expect(f.nodes.get('group')!.scrollIntoView).not.toHaveBeenCalled();
    });
  }
});
