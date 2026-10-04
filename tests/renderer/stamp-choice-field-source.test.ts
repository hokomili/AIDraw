import { createPixelDocument, createPixelTilemap } from '@aidraw/core';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement, Fragment, type ReactElement } from 'react';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { resolveReusableStamp, reusableStampChoiceFromValue, reusableStampOptionValue } from '../../src/renderer/stamp-selection';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const canvas = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelCanvas') as ts.FunctionDeclaration;
if (!canvas?.body) throw new Error('Missing actual PixelCanvas');
const declarations = new Map<string, ts.VariableStatement>();
for (const statement of canvas.body.statements) if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) declarations.set(declaration.name.getText(parsed), statement);
const stateNames = ['[stampChoice, updateStampChoice]', '[tileStampChoice, updateTileStampChoice]'];
const ownerNames = ['stampChoiceIntent', 'setStampChoice', 'setTileStampChoice'];
const nativeNames = ['reusableStampChoiceSourcesRef', 'reusableStampChoiceLease', 'bindReusableStampChoice', 'ownsReusableStampChoice'];
const valueNames = ['activeStamp', 'activeTileStamp'];
const selectedDeclarations = [...stateNames, ...ownerNames, ...nativeNames.filter(name => declarations.has(name)), ...valueNames].map(name => {
  const declaration = declarations.get(name); if (!declaration) throw new Error(`Missing actual stamp choice declaration ${name}`); return declaration.getText(parsed);
});
let selector: ts.ConditionalExpression | undefined;
const visit = (node: ts.Node) => { if (ts.isConditionalExpression(node) && node.condition.getText(parsed) === 'sprite' && ts.isJsxElement(node.whenTrue) && ts.isJsxElement(node.whenFalse) && node.whenTrue.openingElement.tagName.getText(parsed) === 'select' && node.whenTrue.getText(parsed).includes('aria-label="Active reusable stamp"')) { if (selector) throw new Error('Duplicate native stamp choice selector'); selector = node; } ts.forEachChild(node, visit); };
visit(canvas); if (!selector) throw new Error('Missing complete actual native stamp selectors');
const projection = ts.transpileModule(`function StampFields({ document, sprite }) { ${selectedDeclarations.join('\n')} return { tree: (${selector.getText(parsed)}), stampChoiceIntent }; }`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
type Kind = 'pixel' | 'tile';
const kinds: Kind[] = ['pixel', 'tile'];
type Field = { props: any; source: HTMLSelectElement };
function fixture(kind: Kind) {
  const document = createPixelDocument('project', 'Native reusable stamp choice'), sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  const first = { id: 'builtin', name: 'Saved built-in ID', width: 1, height: 1, anchorX: 0, anchorY: 0 }, second = { ...first, id: '你好:saved:印章', name: 'Second saved stamp' };
  document.stamps = [first, second].map(stamp => ({ ...stamp, cells: [{ x: 0, y: 0, index: 1 }] })); document.tileStamps = [first, second].map(stamp => ({ ...stamp, cells: [{ x: 0, y: 0, gid: 1 }] }));
  const otherDocument = createPixelDocument('sprite', 'Other sprite scope'), otherSprite = otherDocument.pixelAssets[otherDocument.activeAssetId]; if (otherSprite.type !== 'sprite') throw new Error('Expected alternate sprite');
  const map = createPixelTilemap('Stamp map'), otherMap = createPixelTilemap('Other map scope');
  for (const asset of [otherSprite, map, otherMap]) { document.pixelAssets[asset.id] = asset; document.assetIds.push(asset.id); }
  if (kind === 'tile') document.activeAssetId = map.id;
  let props: any = { document, sprite: kind === 'pixel' ? sprite : undefined };
  const hooks = { values: [] as any[], cursor: 0, writes: 0 };
  const useState = (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; };
  const useRef = (initial: any) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); };
  const route = runInNewContext(projection + '\nStampFields;', { React: { createElement, Fragment }, useState, useRef, resolveReusableStamp, reusableStampChoiceFromValue, reusableStampOptionValue }) as (props: any) => { tree: ReactElement<any>; stampChoiceIntent: { current: number } };
  let field: Field | undefined, intentRef: { current: number };
  const render = () => { hooks.cursor = 0; const view = route(props), native = field?.source ?? ({ isConnected: true, value: '' } as HTMLSelectElement); intentRef = view.stampChoiceIntent; native.value = String(view.tree.props.value); view.tree.props.ref?.(native); field = { props: view.tree.props, source: native }; };
  render(); field!.source.value = reusableStampOptionValue(first.id); field!.props.onChange({ currentTarget: field!.source, target: field!.source }); render();
  return { first, second, hooks, render, field: () => field!, intent: () => intentRef.current, states: () => structuredClone(hooks.values.slice(0, 2)), document: () => JSON.stringify(props.document),
    refresh: () => { props = { ...props, document: { ...props.document, name: 'Refreshed stamp view' } }; render(); },
    documentSwitch: () => { props = { ...props, document: { ...props.document, id: 'other-document' } }; render(); },
    assetSwitch: () => { props = { ...props, document: { ...props.document, activeAssetId: kind === 'pixel' ? otherSprite.id : otherMap.id }, sprite: kind === 'pixel' ? otherSprite : undefined }; render(); },
  };
}
const retirements = ['detached', 'unregistered', 'physical replacement', 'props refresh', 'document switch', 'asset switch', 'connected ref disposal'] as const;
describe('projected native reusable stamp choice field source ownership', () => {
  it.each(kinds.flatMap(kind => retirements.map(retirement => [kind, retirement] as const)))('refuses retired %s %s before choice or shared intent changes', (kind, retirement) => {
    const f = fixture(kind), old = f.field(); let native = old.source;
    if (retirement === 'detached') Object.assign(native, { isConnected: false });
    if (retirement === 'unregistered') native = { isConnected: true, value: '' } as HTMLSelectElement;
    if (retirement === 'physical replacement') old.props.ref?.({ isConnected: true, value: '' } as HTMLSelectElement);
    if (retirement === 'props refresh') f.refresh();
    if (retirement === 'document switch') f.documentSwitch();
    if (retirement === 'asset switch') f.assetSwitch();
    if (retirement === 'connected ref disposal') old.props.ref?.(null);
    const writes = f.hooks.writes, states = f.states(), intent = f.intent(), documentBefore = f.document(); native.value = reusableStampOptionValue(f.second.id); old.props.onChange({ currentTarget: native, target: native });
    expect(f.hooks.writes).toBe(writes); expect(f.states()).toEqual(states); expect(f.intent()).toBe(intent); expect(f.document()).toBe(documentBefore);
  });
  it.each(kinds.flatMap(kind => ['ordinary', 'props refresh'].map(mode => [kind, mode] as const)))('keeps current %s %s exact after older cleanup and target disagreement', (kind, mode) => {
    const f = fixture(kind), old = f.field(); if (mode === 'props refresh') { f.refresh(); old.props.ref?.(null); }
    const field = f.field(), writes = f.hooks.writes, intent = f.intent(), documentBefore = f.document(); field.source.value = reusableStampOptionValue(f.second.id);
    field.props.onChange({ currentTarget: field.source, target: { value: reusableStampOptionValue(f.first.id) } });
    const choice = { kind: 'saved', id: f.second.id }; expect(f.states()).toEqual(kind === 'pixel' ? [choice, undefined] : [undefined, choice]); expect(f.hooks.writes).toBe(writes + 1); expect(f.intent()).toBe(intent + 1); expect(f.document()).toBe(documentBefore);
    f.render(); expect(f.field().props.value).toBe(reusableStampOptionValue(f.second.id));
  });
  it.each(kinds)('preserves current %s explicit built-in choice independently of the saved built-in ID', kind => {
    const f = fixture(kind), field = f.field(), intent = f.intent(); field.source.value = 'builtin'; field.props.onChange({ currentTarget: field.source, target: field.source });
    expect(f.states()).toEqual(kind === 'pixel' ? [{ kind: 'builtin' }, undefined] : [undefined, { kind: 'builtin' }]); expect(f.intent()).toBe(intent + 1); f.render(); expect(f.field().props.value).toBe('builtin');
  });
});
