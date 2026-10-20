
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
import { createElement, type ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import type { CollisionShape } from '@aidraw/core';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let expression = '';
const visit = (node: ts.Node) => {
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'MapObjectPropertyEditor') expression = ts.findAncestor(node, ts.isJsxExpression)!.expression!.getText(parsed);
  ts.forEachChild(node, visit);
}; visit(parsed);
function panel(context: Record<string, unknown>) {
  if (!expression) throw new Error('Selected map shapes have no property editor');
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, { React: { createElement }, MapObjectPropertyEditor: 'property-editor', ...context }) as ReactElement<any> | false;
}
function fixture(type: CollisionShape['type'] = 'rectangle') {
  const shape: CollisionShape = { id: 'selected-shape', type, x: -12.5, y: 3, width: 20, height: 30, properties: { retained: 'yes', ['__proto__']: 'exact' } };
  if (type === 'polygon' || type === 'polyline') shape.points = [{ x: 0, y: 0 }, { x: 1, y: 2 }, { x: 2, y: 0 }];
  const other = { ...shape, id: 'other-shape', properties: { sibling: true } }; const updateLayer = vi.fn(async () => false);
  const context = { document: { id: 'document' }, asset: { id: 'map' }, selectedLayer: { id: 'object-layer', objects: [shape, other] }, selectedMapShape: shape, tileObjectLayerError: undefined as string | undefined, updateLayer };
  return { shape, other, context, updateLayer };
}

describe('selected generic map object property wiring', () => {
  it.each(['rectangle', 'ellipse', 'polygon', 'polyline'] as const)('authors properties on the exact selected %s without replacing its geometry or sibling', async (type) => {
    const f = fixture(type); const editor = panel(f.context); if (!editor) throw new Error('Missing editor');
    expect(editor.props.shape).toBe(f.shape); const properties = { ...f.shape.properties, numericText: '00123', enabled: false, speed: 2.5 };
    await expect(editor.props.onChange(properties, 'set')).resolves.toBe(false);
    expect(f.updateLayer).toHaveBeenCalledExactlyOnceWith(f.context.selectedLayer, { objects: [{ ...f.shape, properties }, f.other] }, 'Set map object property');
    expect(f.shape.properties).toEqual({ retained: 'yes', ['__proto__']: 'exact' }); expect(Object.hasOwn(properties, '__proto__')).toBe(true);
  });

  it('uses the deletion label and isolates drafts across document, map, layer and object identities', async () => {
    const f = fixture(); const original = panel(f.context) as ReactElement<any>; await original.props.onChange({}, 'delete'); expect(f.updateLayer).toHaveBeenLastCalledWith(f.context.selectedLayer, { objects: [{ ...f.shape, properties: {} }, f.other] }, 'Delete map object property');
    for (const patch of [{ document: { id: 'other-document' } }, { asset: { id: 'other-map' } }, { selectedLayer: { ...f.context.selectedLayer, id: 'other-layer' } }, { selectedMapShape: { ...f.shape, id: 'other-object' } }]) expect((panel({ ...f.context, ...patch }) as ReactElement).key).not.toBe(original.key);
  });

  it('omits the generic editor for tile objects or no selection and passes protected ancestry', () => {
    const f = fixture(); expect(panel({ ...f.context, selectedMapShape: undefined })).toBeUndefined(); expect(panel({ ...f.context, selectedMapShape: { ...f.shape, type: 'tile' } })).toBe(false);
    const protectedEditor = panel({ ...f.context, tileObjectLayerError: 'The object layer is locked.' }) as ReactElement<any>; expect(protectedEditor.props.disabled).toBe(true);
  });
});
