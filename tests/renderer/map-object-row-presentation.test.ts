import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { applyTransaction, CanvasOperationSchema, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type MapObject, type PixelDocument, type PixelTilemap, type TilemapLayer } from '@aidraw/core';
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const tree = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers');
if (!panel) throw new Error('Missing actual layer panel');
function expression(name: string): string {
  let found = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) found = node.initializer.getText(tree); ts.forEachChild(node, visit); };
  visit(panel!); if (!found) throw new Error('Missing actual panel expression ' + name); return found;
}
function rowExpressions(): { className: string; pressed: string } {
  const classes: string[] = [], pressed: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(tree) === 'className' && node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression?.getText(tree).includes('collision-row map-object-row ')) classes.push(node.initializer.expression.getText(tree));
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(tree) === 'button' && node.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === 'className' && attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'map-object-select')) {
      const attribute = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === 'aria-pressed');
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) pressed.push(attribute.initializer.expression.getText(tree));
    }
    ts.forEachChild(node, visit);
  };
  visit(panel!); if (classes.length !== 1 || pressed.length !== 1) throw new Error('Expected one actual map object row and selection button'); return { className: classes[0], pressed: pressed[0] };
}
function evaluate(text: string, context: Record<string, unknown>): any {
  const code = ts.transpileModule('const actual = (' + text + ');', { compilerOptions: { target: ts.ScriptTarget.ES2023 } }).outputText;
  return runInNewContext('(() => {' + code + ';return actual;})()', context);
}

const subject = process.env.AIDRAW_MAP_OBJECT_ROW_PRESENTATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted map-object row presentation subject is required.');
const finalSubject = subject === 'final';
const kinds = ['rectangle', 'ellipse', 'polygon', 'polyline', 'tile'] as const;
const modes = ['layer-collision', 'scoped-collision', 'ordinary-layer', 'different-row', 'legacy-object'] as const;
type Mode = typeof modes[number];
function makeObject(type: MapObject['type'], id: string): MapObject {
  const base = { id, type, x: -3.5, y: 7.25, width: 12, height: 9, properties: { authored: 'retained' } };
  if (type === 'tile') return { ...base, type, gid: 0x80000001, rotation: 30, name: 'Named', className: 'Class' };
  return { ...base, type, ...(type === 'polygon' || type === 'polyline' ? { points: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 5, y: 9 }] } : {}) };
}
function fixture(type: MapObject['type'], mode: Mode): Record<string, any> {
  const initial = createPixelDocument('tilemap'), base = initial.pixelAssets[initial.activeAssetId] as PixelTilemap, next = structuredClone(base), ground = next.layers[next.layerIds[0]];
  const objectId = mode === 'ordinary-layer' || mode === 'legacy-object' ? 'ordinary-object' : 'layer-and-object';
  const layer: TilemapLayer = { ...structuredClone(ground), id: 'layer-and-object', name: 'Objects', type: 'object', objects: [makeObject(type, objectId), makeObject('rectangle', 'another-object')] };
  delete layer.chunks; next.layers[layer.id] = layer; next.layerIds.push(layer.id);
  const operation = { kind: 'pixel.asset.replace' as const, asset: next, expectedRevision: base.revision };
  expect(CanvasOperationSchema.safeParse(operation).success).toBe(true);
  const result = applyTransaction(initial, { id: createId('tx'), clientOperationId: createId('op'), documentId: initial.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Map object row fixture', operations: [operation], expectedDocumentRevision: initial.revision });
  const document = result.document as PixelDocument, asset = document.pixelAssets[base.id] as PixelTilemap, acceptedLayer = asset.layers[layer.id];
  const scoped = mode === 'scoped-collision' || mode === 'different-row';
  const context: Record<string, any> = { document, asset, layers: Object.values(asset.layers), selected: mode === 'legacy-object' ? objectId : layer.id,
    selectedMapObjectOwner: scoped ? { documentId: document.id, mapId: asset.id, layerId: layer.id, objectId } : undefined,
    mapObjectSelectionLayer, resolveMapObjectSelection, object: acceptedLayer.objects![mode === 'different-row' ? 1 : 0] };
  context.selectedLayer = evaluate(expression('selectedLayer'), context);
  context.mapObjectSelection = evaluate(expression('mapObjectSelection'), context);
  expect(context.selectedLayer.id).toBe(layer.id);
  expect(context.mapObjectSelection?.object.id).toBe(mode === 'layer-collision' || mode === 'ordinary-layer' ? undefined : objectId);
  return context;
}
const actual = rowExpressions();
describe('map object row selection identity', () => {
  it.each(modes.flatMap(mode => kinds.map(type => [mode, type] as const)))('%s / %s row state respects selection identity', (mode, type) => {
    const context = fixture(type, mode);
    const expected = mode === 'layer-collision' ? !finalSubject : mode === 'scoped-collision' || mode === 'legacy-object';
    expect(evaluate(actual.pressed, context)).toBe(expected);
    expect(String(evaluate(actual.className, context)).includes('is-selected')).toBe(expected);
  });
});
