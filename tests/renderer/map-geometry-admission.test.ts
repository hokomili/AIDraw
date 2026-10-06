import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { mapGeometryReplacementOperation } from '../../src/common/map-geometry-replacement';
import { mapModeReplacementOperation } from '../../src/common/map-mode-replacement';

const parsed = ts.createSourceFile('App.tsx', readFileSync(process.env.AIDRAW_MAP_GEOMETRY_TEST_SOURCE ?? new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['updateAsset', 'updateMapMode', 'runMapGeometryAction'].includes(node.name.getText(parsed))) expressions[node.name.getText(parsed)] = node.initializer!.getText(parsed);
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'ConfirmedNumberInput') {
    const label = node.attributes.properties.find(attr => ts.isJsxAttribute(attr) && attr.name.getText(parsed) === 'aria-label') as ts.JsxAttribute | undefined;
    const action = node.attributes.properties.find(attr => ts.isJsxAttribute(attr) && attr.name.getText(parsed) === 'onCommit') as ts.JsxAttribute | undefined;
    if (label?.initializer && ts.isStringLiteral(label.initializer) && action?.initializer && ts.isJsxExpression(action.initializer)) expressions[label.initializer.text] = action.initializer.expression!.getText(parsed);
  }
  ts.forEachChild(node, visit);
}; visit(panel);
const kinds = ['width', 'height', 'tileWidth', 'tileHeight', 'orientation', 'storage'] as const;
type Kind = typeof kinds[number];
function fixture() {
  const document = createPixelDocument('tilemap'); const asset = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  Object.assign(asset, { width: 16, height: 12, tileWidth: 8, tileHeight: 8, orientation: 'orthogonal', infinite: false });
  const replies: ((value: boolean) => void)[] = []; const failures: ((error: Error) => void)[] = []; const apply = vi.fn(() => new Promise<boolean>((resolve, reject) => { replies.push(resolve); failures.push(reject); })); const notify = vi.fn();
  const mapGeometryOwner = { current: { mounted: true, pending: false, documentId: document.id, assetId: asset.id } };
  const setMapGeometryPending = vi.fn(); const context: Record<string, unknown> = { document, asset, apply, mapGeometryOwner, setMapGeometryPending, mapGeometryReplacementOperation, mapModeReplacementOperation, notify, useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) } };
  context.mapModeLease = {}; context.mapModeLeaseRef = { current: context.mapModeLease }; context.mapSetupExpanded = true; const setupStore = context.useEditorStore as { getState: () => Record<string, unknown> }; context.useEditorStore = { ...setupStore, getState: () => ({ ...setupStore.getState(), workspaceLayoutPreferences: { mapSetupExpanded: true } }) };
  const bind = (name: string) => runInNewContext(ts.transpileModule(`(${expressions[name]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  if (expressions.runMapGeometryAction) context.runMapGeometryAction = bind('runMapGeometryAction');
  context.updateAsset = bind('updateAsset'); const mode = bind('updateMapMode');
  const labels = { width: 'Map width', height: 'Map height', tileWidth: 'Map tile width', tileHeight: 'Map tile height' };
  const values = { width: 20, height: 14, tileWidth: 10, tileHeight: 12 };
  const titles = { width: 'Resize tilemap width', height: 'Resize tilemap height', tileWidth: 'Change map tile width', tileHeight: 'Change map tile height', orientation: 'Change map orientation', storage: 'Enable infinite map' };
  const act = (kind: Kind): Promise<boolean> => kind === 'orientation' ? mode({ ...asset, orientation: 'isometric' }, titles[kind]) : kind === 'storage' ? mode({ ...asset, infinite: true }, titles[kind]) : bind(labels[kind])(values[kind]);
  const expected = (kind: Kind) => [titles[kind], [kind === 'orientation' || kind === 'storage' ? { kind: 'pixel.tilemap.mode.replace', mapId: asset.id, expectedRevision: 0, mode: { orientation: kind === 'orientation' ? 'isometric' : 'orthogonal', infinite: kind === 'storage' } } : { kind: 'pixel.tilemap.geometry.replace', mapId: asset.id, expectedRevision: 0, changes: { [kind]: values[kind] } }], document.id, 0];
  return { document, asset, act, apply, expected, mapGeometryOwner, setMapGeometryPending, notify, reply: (at: number, value: boolean) => replies[at](value), reject: (at: number) => failures[at](new Error('Reply lost')) };
}

describe('map geometry shared admission', () => {
  it.each(kinds)('excludes repeated and sibling requests while %s owns a held acknowledgement', async kind => {
    const f = fixture(); const first = f.act(kind); expect(f.apply.mock.calls[0]).toEqual(f.expected(kind)); f.act(kind); f.act(kind === 'width' ? 'storage' : 'width'); expect(f.apply).toHaveBeenCalledOnce();
    f.reply(0, true); expect(await first).toBe(true); expect(f.mapGeometryOwner.current.pending).toBe(false); const next = f.act(kind === 'width' ? 'storage' : 'width'); expect(f.apply).toHaveBeenCalledTimes(2); f.reply(1, false); expect(await next).toBe(false); expect(f.mapGeometryOwner.current.pending).toBe(false);
  });
  it.each(kinds)('retains the ordinary exact compact %s command and refusal result', async kind => {
    const f = fixture(); const before = structuredClone(f.document); const request = f.act(kind); expect(f.apply.mock.calls[0]).toEqual(f.expected(kind)); f.reply(0, false); expect(await request).toBe(false); expect(f.document).toEqual(before);
  });
  it.each(['unmounted', 'another map'] as const)('rejects old geometry callbacks after %s scope retirement', condition => {
    const f = fixture(); if (condition === 'unmounted') f.mapGeometryOwner.current.mounted = false; else f.mapGeometryOwner.current.assetId = 'another-map'; f.act('width'); f.act('storage'); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['unmounted', 'another map'] as const)('keeps an already dispatched reply separate from %s UI availability', async condition => {
    const f = fixture(); const request = f.act('width'); const original = f.mapGeometryOwner.current; original.mounted = false;
    if (condition === 'another map') f.mapGeometryOwner.current = { ...original, mounted: true, assetId: 'another-map', pending: true };
    f.setMapGeometryPending.mockClear(); f.reply(0, true); expect(await request).toBe(true); expect(f.setMapGeometryPending).not.toHaveBeenCalled();
    if (condition === 'another map') expect(f.mapGeometryOwner.current.pending).toBe(true); expect(f.apply).toHaveBeenCalledOnce();
  });

  it('contains an uncertain mode reply and reopens the current geometry owner', async () => {
    const f = fixture(); const request = f.act('storage'); f.reject(0); await expect(request).resolves.toBe(false); expect(f.notify).toHaveBeenCalledOnce(); expect(f.mapGeometryOwner.current.pending).toBe(false);
  });
  it('contains an old map rejection without changing or notifying the new owner', async () => {
    const f = fixture(); const request = f.act('orientation'); f.mapGeometryOwner.current.mounted = false; f.mapGeometryOwner.current = { ...f.mapGeometryOwner.current, mounted: true, assetId: 'another-map', pending: true }; f.setMapGeometryPending.mockClear(); f.reject(0);
    await expect(request).resolves.toBe(false); expect(f.notify).not.toHaveBeenCalled(); expect(f.setMapGeometryPending).not.toHaveBeenCalled(); expect(f.mapGeometryOwner.current.pending).toBe(true);
  });

});
