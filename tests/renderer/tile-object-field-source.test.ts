import { createPixelDocument, createPixelTilemap, createPixelTileset, isImageCollectionTileset } from '@aidraw/core';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement, Fragment, type ReactElement } from 'react';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { attachedMapTileAuthoringTilesets, imageCollectionAuthoringTileIds, selectScopedMapTileId } from '../../src/common/map-tile-authoring';
import { CollectionTileChoice } from '../../src/renderer/components/CollectionTileChoice';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const canvas = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelCanvas') as ts.FunctionDeclaration;
if (!canvas?.body) throw new Error('Missing actual PixelCanvas');
const declarations = new Map<string, ts.VariableStatement>();
for (const statement of canvas.body.statements) if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) declarations.set(declaration.name.getText(parsed), statement);
const stateNames = ['[tileObjectTilesetChoice, setTileObjectTilesetChoice]', '[tileObjectTileDraft, setTileObjectTileDraft]'];
const nativeNames = ['tileObjectChoiceSourcesRef', 'tileObjectChoiceLease', 'bindTileObjectChoice', 'ownsTileObjectChoice'];
const valueNames = ['tileObjectTilesetId', 'tileObjectTileset', 'selectedTileId', 'tileObjectCollectionIds', 'tileObjectDefaultTileId', 'tileObjectTileDraftValue', 'tileObjectPlacementTileId'];
const registrationNames = ['tileTransformTilesetRef', 'tileTransformOriginalRef', 'tileTransformFallbackRef', 'tileTransformRegistrationLeasesRef', 'tileTransformRegistrationLease', 'registerTileTransformFallback', 'registerTileTransformOriginal'];
const selectedDeclarations = [...stateNames, ...nativeNames.filter(name => declarations.has(name)), ...valueNames, ...registrationNames].map(name => {
  const declaration = declarations.get(name); if (!declaration) throw new Error(`Missing actual tile object declaration ${name}`); return declaration.getText(parsed);
});
const fragments: string[] = [];
const visit = (node: ts.Node) => { if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && node.left.getText(parsed) === "tool === 'tile-object' && tilemap" && ts.isJsxFragment(node.right)) fragments.push(node.getText(parsed)); ts.forEachChild(node, visit); };
visit(canvas); if (fragments.length !== 1) throw new Error('Expected complete actual Tile Object JSX');
const projection = ts.transpileModule(`function TileObjectFields({ document, tilemap, authorableTileObjectTilesets }) { const tool = 'tile-object', storedPixelIndex = 3, activeObjectLayerEntry = undefined; ${selectedDeclarations.join('\n')} return { tree: (${fragments[0]}), tileTransformTilesetRef }; }`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const labels = ['Tile object tileset', 'Tile object local tile ID'] as const;
type Field = { type: ReactElement['type']; props: any; source: HTMLSelectElement | HTMLInputElement };
function fixture() {
  const document = createPixelDocument('project', 'Tile Object native choice'), sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const first = createPixelTileset('First atlas', sprite.id, 8, 8, 4, 4), second = createPixelTileset('Second atlas', sprite.id, 8, 8, 4, 4); second.firstGid = 17;
  const map = createPixelTilemap('Object map'); map.tilesetIds = [first.id, second.id];
  for (const asset of [first, second, map]) { document.pixelAssets[asset.id] = asset; document.assetIds.push(asset.id); }
  let props: any = { document, tilemap: map, authorableTileObjectTilesets: attachedMapTileAuthoringTilesets(document, map) };
  const hooks = { values: [] as any[], cursor: 0, writes: 0 }, setPixelIndex = vi.fn();
  const useState = (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; };
  const useRef = (initial: any) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); };
  const route = runInNewContext(projection + '\nTileObjectFields;', { React: { createElement, Fragment }, useState, useRef, CollectionTileChoice, isImageCollectionTileset, imageCollectionAuthoringTileIds, selectScopedMapTileId, setPixelIndex }) as (props: any) => { tree: ReactElement<any>; tileTransformTilesetRef: { current: HTMLSelectElement | null } };
  let fields = new Map<string, Field>(), focusRef: { current: HTMLSelectElement | null };
  const render = () => {
    hooks.cursor = 0; const view = route(props), next = new Map<string, Field>(); focusRef = view.tileTransformTilesetRef;
    for (const node of descendants(view.tree).filter(entry => entry.type === 'select' || entry.type === 'input')) {
      const label = node.props['aria-label']; if (!labels.includes(label)) continue;
      const old = fields.get(label), native = old && old.type === node.type ? old.source : ({ isConnected: true, value: '' } as HTMLSelectElement | HTMLInputElement);
      native.value = String(node.props.value ?? ''); node.props.ref?.(native); next.set(label, { type: node.type, props: node.props, source: native });
    }
    fields = next;
  };
  const change = (label: string, value: string) => { const field = fields.get(label)!; field.source.value = value; field.props.onChange({ currentTarget: field.source, target: field.source }); };
  render(); change(labels[0], first.id); change(labels[1], '2'); render();
  return { first, second, map, hooks, render, setPixelIndex, field: (label: string) => fields.get(label)!, focusTarget: () => focusRef.current,
    states: () => structuredClone(hooks.values.slice(0, 2)), document: () => JSON.stringify(props.document),
    refresh: () => { props = { ...props, document: { ...props.document, name: 'Refreshed object view' } }; render(); },
    documentSwitch: () => { props = { ...props, document: { ...props.document, id: 'other-document' } }; render(); },
    mapSwitch: () => { props = { ...props, tilemap: { ...props.tilemap, id: 'other-map' } }; render(); },
  };
}
const retirements = ['detached', 'unregistered', 'physical replacement', 'props refresh', 'document switch', 'map switch', 'connected ref disposal'] as const;
describe('projected native Tile Object field source ownership', () => {
  it.each(labels.flatMap(label => retirements.map(retirement => [label, retirement] as const)))('refuses retired %s %s before scoped choices and palette selection change', (label, retirement) => {
    const f = fixture(), old = f.field(label); let native = old.source;
    if (retirement === 'detached') Object.assign(native, { isConnected: false });
    if (retirement === 'unregistered') native = { isConnected: true, value: '' } as HTMLSelectElement | HTMLInputElement;
    if (retirement === 'physical replacement') old.props.ref?.({ isConnected: true, value: '' } as HTMLSelectElement | HTMLInputElement);
    if (retirement === 'props refresh') f.refresh();
    if (retirement === 'document switch') f.documentSwitch();
    if (retirement === 'map switch') f.mapSwitch();
    if (retirement === 'connected ref disposal') old.props.ref?.(null);
    const writes = f.hooks.writes, state = f.states(), paletteCalls = f.setPixelIndex.mock.calls.length, documentBefore = f.document(); native.value = label === labels[0] ? f.second.id : '5';
    old.props.onChange({ currentTarget: native, target: native });
    expect(f.hooks.writes).toBe(writes); expect(f.states()).toEqual(state); expect(f.setPixelIndex).toHaveBeenCalledTimes(paletteCalls); expect(f.document()).toBe(documentBefore);
  });
  it.each(labels.flatMap(label => ['ordinary', 'props refresh'].map(mode => [label, mode] as const)))('keeps current %s %s exact after older cleanup and target disagreement', (label, mode) => {
    const f = fixture(), old = f.field(label); if (mode === 'props refresh') { f.refresh(); old.props.ref?.(null); }
    const field = f.field(label), documentBefore = f.document(), paletteCalls = f.setPixelIndex.mock.calls.length; field.source.value = label === labels[0] ? f.second.id : '0005';
    field.props.onChange({ currentTarget: field.source, target: { value: label === labels[0] ? f.first.id : '1' } });
    const choice = { documentId: JSON.parse(documentBefore).id, mapId: f.map.id, tilesetId: label === labels[0] ? f.second.id : f.first.id };
    expect(f.states()).toEqual([choice, label === labels[0] ? undefined : { ...choice, value: '0005' }]); expect(f.document()).toBe(documentBefore);
    expect(f.setPixelIndex).toHaveBeenCalledTimes(paletteCalls + (label === labels[1] ? 1 : 0)); if (label === labels[1]) expect(f.setPixelIndex).toHaveBeenLastCalledWith(6);
    expect(f.focusTarget()).toBe(f.field(labels[0]).source);
  });
  it.each(['', '2.5'])('preserves a current atlas raw draft %j without changing palette selection', value => {
    const f = fixture(), field = f.field(labels[1]), before = f.setPixelIndex.mock.calls.length; field.source.value = value; field.props.onChange({ currentTarget: field.source, target: field.source });
    expect(f.states()).toEqual([{ documentId: JSON.parse(f.document()).id, mapId: f.map.id, tilesetId: f.first.id }, { documentId: JSON.parse(f.document()).id, mapId: f.map.id, tilesetId: f.first.id, value }]); expect(f.setPixelIndex).toHaveBeenCalledTimes(before);
  });
});
