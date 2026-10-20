
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { shortcutSections } from '../../src/renderer/shortcuts';
import { menuTypeahead, type MenuTypeaheadState } from '../../src/renderer/popover-navigation';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
let action = ''; let keyHandler = ''; let refHandler = ''; let blurHandler = ''; let selectAction = ''; let resetSearch = ''; let searchScope = ''; let shortcuts = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'navigateMapObject') action = node.initializer!.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'selectMapObject') selectAction = node.initializer!.getText(parsed);
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useLayoutEffect' && node.arguments[0]?.getText(parsed).includes('mapObjectSearch.current')) {
    resetSearch = node.arguments[0].getText(parsed); searchScope = node.arguments[1].getText(parsed);
  }
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button' && node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'className' && attribute.initializer?.getText(parsed) === '"map-object-select"')) {
    for (const attribute of node.attributes.properties) if (ts.isJsxAttribute(attribute)) {
      const name = attribute.name.getText(parsed); const initial = attribute.initializer;
      if (name === 'aria-keyshortcuts' && initial && ts.isStringLiteral(initial)) shortcuts = initial.text;
      if (initial && ts.isJsxExpression(initial)) { if (name === 'onKeyDown') keyHandler = initial.expression!.getText(parsed); if (name === 'ref') refHandler = initial.expression!.getText(parsed); if (name === 'onBlur') blurHandler = initial.expression!.getText(parsed); }
    }
  }
  ts.forEachChild(node, visit);
} visit(panel);
function evaluate(expression: string, context: Record<string, unknown>): (...args: any[]) => any {
  if (!expression) throw new Error('Missing map-object keyboard binding');
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function fixture() {
  const document = createPixelDocument('tilemap'); const asset = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  const selectedLayer = { ...asset.layers[asset.layerIds[0]], id: 'objects', type: 'object' as const, objects: ['shape', 'tile', 'constructor'].map((id, index) => index === 1 ? { id, type: 'tile' as const, name: '', className: '', gid: 1, rotation: 0, x: 1, y: 2, width: 4, height: 4, properties: {} } : { id, type: 'rectangle' as const, x: 1, y: 2, width: 4, height: 4, properties: {} }) };
  delete selectedLayer.chunks; asset.layers.objects = selectedLayer; asset.layerIds.push('objects');
  const mapObjectButtons = { current: new Map<string, any>() }; const nodes = new Map(['shape', 'tile', 'constructor'].map((id) => [id, { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }]));
  for (const [id, node] of nodes) evaluate(refHandler, { object: { id }, mapObjectButtons })(node);
  let live: PixelDocument = document; const setSelected = vi.fn(); const deletionLifetime = { current: { mounted: true, pending: false } };
  const mapObjectSearch = { current: { query: '', at: 0 } as MenuTypeaheadState };
  const context = { document, asset, selectedLayer, mapObjectButtons, setSelected, deletionLifetime, mapObjectSearch, menuTypeahead, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } };
  const navigateMapObject = evaluate(action, context);
  const press = (key: string, id = 'tile', patch: Record<string, unknown> = {}) => {
    const node = nodes.get(id); const event = { key, timeStamp: 100, target: node, currentTarget: node, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...patch };
    evaluate(keyHandler, { object: { id }, navigateMapObject })(event); return event;
  };
  return { document, asset, selectedLayer, mapObjectButtons, nodes, context, press, setSelected, deletionLifetime, mapObjectSearch, setLive: (value: PixelDocument) => { live = value; } };
}

describe('map-object keyboard navigation', () => {
  it('exposes four fixed keys on selection buttons and only in the pixel shortcut guide', () => {
    expect(shortcuts).toBe('ArrowUp ArrowDown Home End');
    expect(shortcutSections('pixel').flatMap((section) => section.entries).find((entry) => entry.id === 'map-objects')).toMatchObject({ keys: ['Arrow Up / Down', 'Home / End', 'Type a name or type'] });
    expect(shortcutSections('illustration').flatMap((section) => section.entries).some((entry) => entry.id === 'map-objects')).toBe(false);
  });
  it.each(['ArrowUp', 'ArrowDown', 'Home', 'End'])('%s follows authored row order with selection, focus and scroll', (key) => {
    const f = fixture(); const before = structuredClone(f.document); const target = key === 'ArrowUp' || key === 'Home' ? 'shape' : 'constructor'; const event = f.press(key);
    expect(f.setSelected).toHaveBeenCalledExactlyOnceWith(target); expect(f.nodes.get(target)!.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.nodes.get(target)!.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.document).toEqual(before);
  });
  it('keeps the first/last row at its boundary and permits inspection on protected layers and during deletion', () => {
    const f = fixture(); f.selectedLayer.locked = true; f.selectedLayer.visible = false; f.deletionLifetime.current.pending = true;
    f.press('ArrowUp', 'shape'); expect(f.setSelected).toHaveBeenLastCalledWith('shape'); f.press('ArrowDown', 'constructor'); expect(f.setSelected).toHaveBeenLastCalledWith('constructor');
  });
  it.each(['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'defaultPrevented', 'composing', 'descendant', 'unhandled'] as const)('leaves %s input with its existing owner', (condition) => {
    const f = fixture(); const patch = condition === 'composing' ? { nativeEvent: { isComposing: true } } : condition === 'descendant' ? { target: {} } : { [condition]: true };
    const event = f.press(condition === 'unhandled' ? 'Enter' : 'ArrowDown', 'tile', patch); expect(f.setSelected).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
  it.each(['document', 'asset', 'document-revision', 'asset-revision', 'unmounted', 'wrong-layer', 'missing-object', 'disconnected-source', 'replaced-source', 'disconnected-target', 'removed-ref'] as const)('ignores a %s ownership change', (condition) => {
    const f = fixture(); const live = structuredClone(f.document);
    if (condition === 'document') live.id = 'other'; if (condition === 'asset') live.activeAssetId = 'other'; if (condition === 'document-revision') live.revision++; if (condition === 'asset-revision') live.pixelAssets[f.asset.id].revision++;
    if (condition === 'unmounted') f.deletionLifetime.current.mounted = false; if (condition === 'wrong-layer') Object.assign(f.selectedLayer, { type: 'tile' }); if (condition === 'missing-object') f.selectedLayer.objects = f.selectedLayer.objects.filter((object) => object.id !== 'tile');
    if (condition === 'disconnected-source') f.nodes.get('tile')!.isConnected = false; if (condition === 'replaced-source') f.mapObjectButtons.current.set('tile', {}); if (condition === 'disconnected-target') f.nodes.get('constructor')!.isConnected = false;
    if (condition === 'removed-ref') evaluate(refHandler, { object: { id: 'constructor' }, mapObjectButtons: f.mapObjectButtons })(null);
    f.setLive(live); const event = f.press('ArrowDown'); expect(f.setSelected).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
  });
});

describe('map-object name and type navigation', () => {
  function namedFixture() {
    const f = fixture(); const [shape, tile, last] = f.selectedLayer.objects;
    if (tile.type !== 'tile') throw Error('Expected tile object');
    tile.name = 'Deer bridge'; f.selectedLayer.objects = [shape, tile, { ...tile, id: 'deerTwo', name: 'Deer gate' }, { ...tile, id: 'delta', name: 'Delta' }, last];
    for (const id of ['deerTwo', 'delta']) {
      const node = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; f.nodes.set(id, node); evaluate(refHandler, { object: { id }, mapObjectButtons: f.mapObjectButtons })(node);
    }
    return f;
  }
  it('selects exact tile-name prefixes and cycles repeated matches in authored order', () => {
    const f = namedFixture(); const before = structuredClone(f.document); f.press('d', 'shape'); f.press('e', 'tile'); expect(f.setSelected.mock.calls).toEqual([['tile'], ['tile']]);
    f.mapObjectSearch.current = { query: '', at: 0 }; f.setSelected.mockClear();
    for (const from of ['shape', 'tile', 'deerTwo', 'delta']) expect(f.press('d', from).preventDefault).toHaveBeenCalledOnce();
    expect(f.setSelected.mock.calls).toEqual([['tile'], ['deerTwo'], ['delta'], ['tile']]); expect(f.nodes.get('tile')!.focus).toHaveBeenCalled(); expect(f.document).toEqual(before);
  });
  it('uses unnamed shape and tile types without interpreting object properties as names', () => {
    const f = namedFixture(); f.selectedLayer.objects[0].properties = { name: 'Deer property' };
    f.press('r', 'tile'); f.press('e', 'constructor'); expect(f.setSelected.mock.calls).toEqual([['constructor'], ['constructor']]);
    f.mapObjectSearch.current = { query: '', at: 0 }; f.setSelected.mockClear(); f.press('r', 'constructor'); f.press('r', 'shape'); expect(f.setSelected.mock.calls).toEqual([['shape'], ['constructor']]);
    const tile = f.selectedLayer.objects[1]; if (tile.type !== 'tile') throw Error('Expected tile'); tile.name = '';
    f.press('t', 'constructor', { timeStamp: 801 }); expect(f.setSelected).toHaveBeenLastCalledWith('tile');
  });
  it('permits uppercase Shift names and consumes misses while leaving modified or composing input untouched', () => {
    const f = namedFixture(); expect(f.press('D', 'shape', { shiftKey: true }).preventDefault).toHaveBeenCalledOnce(); expect(f.setSelected).toHaveBeenCalledExactlyOnceWith('tile'); f.setSelected.mockClear();
    const miss = f.press('x', 'tile'); expect(miss.preventDefault).toHaveBeenCalledOnce(); expect(miss.stopPropagation).toHaveBeenCalledOnce();
    for (const patch of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { target: {} }]) expect(f.press('d', 'shape', patch).preventDefault).not.toHaveBeenCalled();
    expect(f.press('F1', 'shape').preventDefault).not.toHaveBeenCalled(); expect(f.press(' ', 'shape').preventDefault).not.toHaveBeenCalled(); expect(f.setSelected).not.toHaveBeenCalled();
  });
  it('keeps selection available for protected inspection and during pending deletion', () => {
    const f = namedFixture(); f.selectedLayer.visible = false; f.selectedLayer.locked = true; f.deletionLifetime.current.pending = true;
    const protectedDocument = structuredClone(f.document); f.press('d', 'shape'); expect(f.setSelected).toHaveBeenCalledExactlyOnceWith('tile'); expect(f.document).toEqual(protectedDocument);
  });
  it('retains exact document, asset, revision, mounted source and connected target ownership for typed input', () => {
    for (const condition of ['document', 'asset', 'document-revision', 'asset-revision', 'unmounted', 'wrong-layer', 'missing-object', 'disconnected-source', 'replaced-source', 'disconnected-target', 'removed-ref']) {
      const f = namedFixture(); const live = structuredClone(f.document);
      if (condition === 'document') live.id = 'other'; if (condition === 'asset') live.activeAssetId = 'other'; if (condition === 'document-revision') live.revision++; if (condition === 'asset-revision') live.pixelAssets[f.asset.id].revision++;
      if (condition === 'unmounted') f.deletionLifetime.current.mounted = false; if (condition === 'wrong-layer') Object.assign(f.selectedLayer, { type: 'tile' }); if (condition === 'missing-object') f.selectedLayer.objects = f.selectedLayer.objects.filter(o => o.id !== 'shape');
      if (condition === 'disconnected-source') f.nodes.get('shape')!.isConnected = false; if (condition === 'replaced-source') f.mapObjectButtons.current.set('shape', {}); if (condition === 'disconnected-target') f.nodes.get('tile')!.isConnected = false;
      if (condition === 'removed-ref') evaluate(refHandler, { object: { id: 'tile' }, mapObjectButtons: f.mapObjectButtons })(null);
      f.setLive(live); expect(f.press('d', 'shape').preventDefault).not.toHaveBeenCalled(); expect(f.setSelected).not.toHaveBeenCalled();
    }
  });
  it('preserves same-list prefixes and resets on geometry, another list, activation and owner cleanup', () => {
    const f = namedFixture(); const list = {}, otherList = {};
    class Element { constructor(readonly select: boolean, readonly list: object) {} matches() { return this.select; } closest() { return this.list; } }
    const source = new Element(true, list); const blur = evaluate(blurHandler, { mapObjectSearch: f.mapObjectSearch, HTMLElement: Element });
    f.press('d', 'shape'); blur({ currentTarget: source, relatedTarget: new Element(true, list) }); expect(f.mapObjectSearch.current.query).toBe('d');
    for (const relatedTarget of [new Element(false, list), new Element(true, otherList), null, {}]) { f.mapObjectSearch.current = { query: 'd', at: 100 }; blur({ currentTarget: source, relatedTarget }); expect(f.mapObjectSearch.current.query).toBe(''); }
    f.press('d', 'shape'); evaluate(selectAction, f.context)('constructor'); expect(f.mapObjectSearch.current.query).toBe(''); expect(f.setSelected).toHaveBeenLastCalledWith('constructor');
    f.mapObjectSearch.current = { query: 'd', at: 100 }; const cleanup = evaluate(resetSearch, { mapObjectSearch: f.mapObjectSearch })(); expect(f.mapObjectSearch.current.query).toBe('');
    f.mapObjectSearch.current = { query: 'd', at: 100 }; cleanup(); expect(f.mapObjectSearch.current.query).toBe(''); expect(searchScope).toBe('[document.id, asset?.id, selectedLayer?.id]');
  });
  it('restarts name search after timeout or arrow navigation', () => {
    const f = namedFixture(); Object.assign(f.selectedLayer.objects[0], { type: 'ellipse' }); f.press('d', 'shape', { timeStamp: 100 }); f.press('e', 'tile', { timeStamp: 801 }); expect(f.setSelected).toHaveBeenLastCalledWith('shape');
    f.press('d', 'shape', { timeStamp: 900 }); f.press('ArrowDown', 'tile', { timeStamp: 901 }); expect(f.setSelected).toHaveBeenLastCalledWith('deerTwo');
    f.press('e', 'deerTwo', { timeStamp: 902 }); expect(f.setSelected).toHaveBeenLastCalledWith('shape');
  });
});
