import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { shortcutSections } from '../../src/renderer/shortcuts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
let action = ''; let keyHandler = ''; let refHandler = ''; let shortcuts = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'navigateMapObject') action = node.initializer!.getText(parsed);
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button' && node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(parsed) === 'className' && attribute.initializer?.getText(parsed) === '"map-object-select"')) {
    for (const attribute of node.attributes.properties) if (ts.isJsxAttribute(attribute)) {
      const name = attribute.name.getText(parsed); const initial = attribute.initializer;
      if (name === 'aria-keyshortcuts' && initial && ts.isStringLiteral(initial)) shortcuts = initial.text;
      if (initial && ts.isJsxExpression(initial)) { if (name === 'onKeyDown') keyHandler = initial.expression!.getText(parsed); if (name === 'ref') refHandler = initial.expression!.getText(parsed); }
    }
  }
  ts.forEachChild(node, visit);
} visit(panel);
function evaluate(expression: string, context: Record<string, unknown>): (...args: any[]) => void {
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
  const context = { document, asset, selectedLayer, mapObjectButtons, setSelected, deletionLifetime, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } };
  const navigateMapObject = evaluate(action, context);
  const press = (key: string, id = 'tile', patch: Record<string, unknown> = {}) => {
    const node = nodes.get(id); const event = { key, target: node, currentTarget: node, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...patch };
    evaluate(keyHandler, { object: { id }, navigateMapObject })(event); return event;
  };
  return { document, asset, selectedLayer, mapObjectButtons, nodes, context, press, setSelected, deletionLifetime, setLive: (value: PixelDocument) => { live = value; } };
}

describe('map-object keyboard navigation', () => {
  it('exposes four fixed keys on selection buttons and only in the pixel shortcut guide', () => {
    expect(shortcuts).toBe('ArrowUp ArrowDown Home End');
    expect(shortcutSections('pixel').flatMap((section) => section.entries).find((entry) => entry.id === 'map-objects')).toMatchObject({ keys: ['Arrow Up / Down', 'Home / End'] });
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
