import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { mapPropertyFixture } from '../support/map-property-fixture';
import { mapGeometryReplacementOperation } from '../../src/common/map-geometry-replacement';
import { mapPropertyReplacementOperation } from '../../src/common/map-property-replacement';
const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!; const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['updateAsset', 'runMapGeometryAction'].includes(node.name.getText(parsed))) expressions[node.name.getText(parsed)] = node.initializer!.getText(parsed);
  if (ts.isJsxSelfClosingElement(node)) {
    const attr = (name: string) => node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(parsed) === name) as ts.JsxAttribute | undefined;
    const label = attr('aria-label')?.initializer;
    if (node.tagName.getText(parsed) === 'ConfirmedNumberInput' && label && ts.isStringLiteral(label) && label.text === 'Map width') expressions.width = (attr('onCommit')!.initializer as ts.JsxExpression).expression!.getText(parsed);
    if (node.tagName.getText(parsed) === 'MapPropertyEditor') expressions.property = (attr('onChange')!.initializer as ts.JsxExpression).expression!.getText(parsed);
  }
  ts.forEachChild(node, visit);
}; visit(panel);
const variants = ['string', 'boolean', 'delete-own-proto'] as const; type Variant = typeof variants[number];
function fixture() {
  const { document, map: asset } = mapPropertyFixture(); asset.width = 16; const replies: ((value: boolean) => void)[] = []; const apply = vi.fn(() => new Promise<boolean>(resolve => { replies.push(resolve); })); const mapGeometryOwner = { current: { mounted: true, pending: false, documentId: document.id, assetId: asset.id } };
  const context: Record<string, unknown> = { document, asset, apply, mapGeometryOwner, setMapGeometryPending: vi.fn(), mapPropertyReplacementOperation, mapGeometryReplacementOperation, notify: vi.fn(), useEditorStore: { getState: () => ({ snapshot: { activeDocument: document } }) } };
  context.mapSetupExpanded = true; const setupStore = context.useEditorStore as { getState: () => Record<string, unknown> }; context.useEditorStore = { ...setupStore, getState: () => ({ ...setupStore.getState(), workspaceLayoutPreferences: { mapSetupExpanded: true } }) };
  const bind = (name: string) => runInNewContext(ts.transpileModule(`(${expressions[name]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context); context.updateAsset = bind('updateAsset'); context.runMapGeometryAction = bind('runMapGeometryAction'); const width = bind('width'), property = bind('property');
  const properties = (variant: Variant) => { const next = structuredClone(asset.properties); if (variant === 'string') next.numericText = '0042'; else if (variant === 'boolean') next.enabled = true; else Reflect.deleteProperty(next, '__proto__'); return next; };
  const act = (variant: Variant): Promise<boolean> => property(properties(variant), variant === 'delete-own-proto' ? 'delete' : 'set'); const expected = (variant: Variant) => [variant === 'delete-own-proto' ? 'Delete map property' : 'Set map property', [{ kind: 'pixel.tilemap.properties.replace', mapId: asset.id, expectedRevision: asset.revision, properties: properties(variant) }], document.id, document.revision];
  return { document, asset, apply, act, expected, mapGeometryOwner, width: () => width(20) as Promise<boolean>, reply: (at: number, value: boolean) => replies[at](value) };
}
describe('map property shared admission', () => {
  it.each(variants)('excludes repeated properties and sibling geometry while %s owns the acknowledgement', async variant => {
    const f = fixture(); const first = f.act(variant); f.act(variant); f.width(); expect(f.apply).toHaveBeenCalledExactlyOnceWith(...f.expected(variant)); f.reply(0, true); expect(await first).toBe(true); const next = f.width(); expect(f.apply).toHaveBeenCalledTimes(2); f.reply(1, false); expect(await next).toBe(false);
  });
  it.each(variants)('guards incoming %s before property submission during a geometry request', async variant => {
    const f = fixture(); const first = f.width(); f.act(variant); expect(f.apply).toHaveBeenCalledOnce(); f.reply(0, true); expect(await first).toBe(true); const next = f.act(variant); expect(f.apply.mock.calls[1]).toEqual(f.expected(variant)); f.reply(1, false); expect(await next).toBe(false);
  });
  it.each(variants)('retains the ordinary exact %s dictionary, source and refusal result', async variant => {
    const f = fixture(); const before = structuredClone(f.document); const request = f.act(variant); expect(f.apply).toHaveBeenCalledExactlyOnceWith(...f.expected(variant)); f.reply(0, false); expect(await request).toBe(false); expect(f.document).toEqual(before);
  });
  it.each(['unmounted', 'another map'] as const)('blocks an old property callback after %s retirement', condition => {
    const f = fixture(); if (condition === 'unmounted') f.mapGeometryOwner.current.mounted = false; else f.mapGeometryOwner.current.assetId = 'another-map'; f.act('string'); expect(f.apply).not.toHaveBeenCalled();
  });
});
