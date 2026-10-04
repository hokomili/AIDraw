import { createPixelDocument, createPixelTilemap, createPixelTileset, type WangSet } from '@aidraw/core';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement, Fragment, type ReactElement } from 'react';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const canvas = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelCanvas') as ts.FunctionDeclaration;
if (!canvas?.body) throw new Error('Missing actual PixelCanvas');
const declarations = new Map<string, ts.VariableStatement>();
for (const statement of canvas.body.statements) if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) declarations.set(declaration.name.getText(parsed), statement);
const stateNames = ['[terrainSetId, setTerrainSetId]', '[terrainColorId, setTerrainColorId]', '[terrainErase, setTerrainErase]', '[terrainTilesetChoice, setTerrainTilesetChoice]'];
const nativeNames = ['terrainChoiceSourcesRef', 'terrainChoiceLease', 'bindTerrainChoice', 'ownsTerrainChoice'];
const valueNames = ['terrainTilesetId', 'selectedTerrainTileset', 'terrainTileset', 'terrainSet', 'terrainColor'];
const selectedDeclarations = [...stateNames, ...nativeNames.filter(name => declarations.has(name)), ...valueNames].map(name => {
  const declaration = declarations.get(name); if (!declaration) throw new Error(`Missing actual terrain declaration ${name}`); return declaration.getText(parsed);
});
const fragments: string[] = [];
const visit = (node: ts.Node) => { if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && node.left.getText(parsed) === "tool === 'terrain'" && ts.isJsxFragment(node.right)) fragments.push(node.getText(parsed)); ts.forEachChild(node, visit); };
visit(canvas); if (fragments.length !== 1) throw new Error('Expected the complete actual terrain JSX route');
const projection = ts.transpileModule(`function TerrainFields({ document, tilemap, wangTerrainTilesets }) { const tool = 'terrain', tileObjectTileset = undefined, currentMapTileTileset = undefined; ${selectedDeclarations.join('\n')} return (${fragments[0]}); }`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const labels = ['Wang terrain tileset', 'Active Wang set', 'Active Wang color'] as const;
type Field = { props: any; source: HTMLSelectElement };

function fixture() {
  const document = createPixelDocument('project', 'Terrain native choice');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const colors = [1, 2, 3].map(id => ({ id, name: `Color ${id}`, color: '#116633', tileId: 0, probability: 1 }));
  const sets: WangSet[] = ['old-set', 'new-set'].map(id => ({ id, name: id, type: 'mixed' as const, colors, tiles: [] }));
  const first = createPixelTileset('First terrain', sprite.id, 8, 8, 2, 1), second = createPixelTileset('Second terrain', sprite.id, 8, 8, 2, 1); first.wangSets = sets; second.wangSets = sets; second.firstGid = 17;
  const map = createPixelTilemap('Terrain map'); map.tilesetIds = [first.id, second.id];
  for (const asset of [first, second, map]) { document.pixelAssets[asset.id] = asset; document.assetIds.push(asset.id); }
  let props: any = { document, tilemap: map, wangTerrainTilesets: [first, second] };
  const hooks = { values: [] as any[], cursor: 0, writes: 0 };
  const useState = (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; };
  const useRef = (initial: any) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); };
  const route = runInNewContext(projection + '\nTerrainFields;', { React: { createElement, Fragment }, useState, useRef, Eraser: 'terrain-eraser' }) as (props: any) => ReactElement<any>;
  let fields = new Map<string, Field>();
  const render = () => {
    hooks.cursor = 0; const next = new Map<string, Field>();
    for (const node of descendants(route(props)).filter(entry => entry.type === 'select')) {
      const label = node.props['aria-label']; if (!labels.includes(label)) continue;
      const native = fields.get(label)?.source ?? ({ isConnected: true, value: '' } as HTMLSelectElement);
      native.value = String(node.props.value ?? ''); node.props.ref?.(native); next.set(label, { props: node.props, source: native });
    }
    fields = next;
  };
  const change = (label: string, value: string) => { const field = fields.get(label)!; field.source.value = value; field.props.onChange({ currentTarget: field.source, target: field.source }); };
  render(); change(labels[0], first.id); change(labels[1], 'old-set'); change(labels[2], '2'); render();
  return { first, second, map, hooks, render, field: (label: string) => fields.get(label)!,
    states: () => structuredClone(hooks.values.slice(0, 4)), document: () => JSON.stringify(props.document),
    refresh: () => { props = { ...props, document: { ...props.document, name: 'Refreshed terrain view' } }; render(); },
    documentSwitch: () => { props = { ...props, document: { ...props.document, id: 'other-document' } }; render(); },
    mapSwitch: () => { props = { ...props, tilemap: { ...props.tilemap, id: 'other-map' } }; render(); },
    removeMap: () => { props = { ...props, tilemap: undefined }; render(); },
  };
}
const retirements = ['detached', 'unregistered', 'physical replacement', 'props refresh', 'document switch', 'map switch', 'connected ref disposal'] as const;
describe('projected native terrain choice field source ownership', () => {
  it.each(labels.flatMap(label => retirements.map(retirement => [label, retirement] as const)))('refuses retired %s %s before scoped terrain choices change', (label, retirement) => {
    const f = fixture(), old = f.field(label); let native = old.source;
    if (retirement === 'detached') Object.assign(native, { isConnected: false });
    if (retirement === 'unregistered') native = { isConnected: true, value: '' } as HTMLSelectElement;
    if (retirement === 'physical replacement') old.props.ref?.({ isConnected: true, value: '' } as HTMLSelectElement);
    if (retirement === 'props refresh') f.refresh();
    if (retirement === 'document switch') f.documentSwitch();
    if (retirement === 'map switch') f.mapSwitch();
    if (retirement === 'connected ref disposal') old.props.ref?.(null);
    const writes = f.hooks.writes, state = f.states(), documentBefore = f.document(); native.value = label === labels[0] ? f.second.id : label === labels[1] ? 'new-set' : '3';
    old.props.onChange({ currentTarget: native, target: native });
    expect(f.hooks.writes).toBe(writes); expect(f.states()).toEqual(state); expect(f.document()).toBe(documentBefore);
  });

  it.each(labels.flatMap(label => ['ordinary', 'props refresh'].map(mode => [label, mode] as const)))('keeps current %s %s exact after older cleanup and target disagreement', (label, mode) => {
    const f = fixture(), old = f.field(label); if (mode === 'props refresh') { f.refresh(); old.props.ref?.(null); }
    const field = f.field(label), documentBefore = f.document(); field.source.value = label === labels[0] ? f.second.id : label === labels[1] ? 'new-set' : '3';
    field.props.onChange({ currentTarget: field.source, target: { value: label === labels[0] ? f.first.id : label === labels[1] ? 'old-set' : '1' } });
    const scope = { documentId: JSON.parse(documentBefore).id, mapId: f.map.id, tilesetId: label === labels[0] ? f.second.id : f.first.id };
    expect(f.states()).toEqual([label === labels[0] ? undefined : label === labels[1] ? 'new-set' : 'old-set', label === labels[2] ? 3 : undefined, false, scope]);
    expect(f.document()).toBe(documentBefore);
  });

  it('keeps a current tileset change inert without a map while preserving prior choices', () => {
    const f = fixture(); f.removeMap(); const field = f.field(labels[0]), writes = f.hooks.writes, state = f.states(); field.source.value = f.second.id;
    field.props.onChange({ currentTarget: field.source, target: field.source }); expect(f.hooks.writes).toBe(writes); expect(f.states()).toEqual(state);
  });
});
