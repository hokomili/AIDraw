import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, rebaseTransactionExpectedRevisions, type CanvasOperation, type CanvasTransaction, type CollisionShape, type PixelDocument, type PixelTilemap, type TilemapLayer } from '@aidraw/core';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';
import { deleteCustomProperty, replaceCustomProperty, setCustomProperty } from '../../src/renderer/custom-properties';
import { exportDocument } from '../../src/main/export-document';
import { importDocument } from '../../src/main/import-document';
import { readNativeDocument, writeNativeDocument } from '../../src/main/persistence';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const expressions: Record<string, string> = {};
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && ['updateAsset', 'updateLayer'].includes(node.name.getText(parsed))) expressions[node.name.getText(parsed)] = node.initializer!.getText(parsed);
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'MapObjectPropertyEditor') {
    const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onChange') as ts.JsxAttribute;
    expressions.onChange = (attribute.initializer as ts.JsxExpression).expression!.getText(parsed);
  }
  ts.forEachChild(node, visit);
};
visit(parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!);
function evaluate(name: string, context: Record<string, unknown>) {
  expect(expressions[name], name).toBeTruthy();
  return runInNewContext(ts.transpileModule(`(${expressions[name]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}

function fixture(type: CollisionShape['type'] = 'rectangle') {
  const document = createPixelDocument('tilemap', 'Selected shape properties'); const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  map.width = 2; map.height = 2;
  const shape: CollisionShape = { id: 'selected', type, x: -12.5, y: 3, width: 20, height: 30, properties: { name: 'Entrance', class: 'portal', '  code  ': '00123', code: 'alias', temporary: true, ['__proto__']: 'retained' } };
  if (type === 'polygon' || type === 'polyline') shape.points = [{ x: 0, y: 0 }, { x: 8.5, y: 0 }, { x: 4, y: 12 }];
  const sibling: CollisionShape = { id: 'sibling', type: 'ellipse', x: 5, y: 6, width: 7, height: 8, properties: { name: '', class: '', sibling: true } };
  const layer: TilemapLayer = { ...map.layers[map.layerIds[0]], id: 'objects', name: 'Objects', type: 'object', objects: [shape, sibling] }; delete layer.chunks;
  map.layers[layer.id] = layer; map.layerIds.push(layer.id);
  let live = document; const inverses: CanvasTransaction[] = [];
  const notify = vi.fn(); const apply = vi.fn(async (label: string, operations: CanvasOperation[], documentId: string, revision: number) => {
    expect(documentId).toBe(live.id); expect(revision).toBe(live.revision);
    const result = applyTransaction(live, { id: createId('tx'), clientOperationId: createId('op'), documentId, actor: HUMAN_ACTOR, label, createdAt: nowIso(), expectedDocumentRevision: revision, operations: operations.map((operation) => CanvasOperationSchema.parse(operation)) });
    live = result.document as PixelDocument; inverses.push(result.inverse); return true;
  });
  const callback = (current = live) => {
    const asset = current.pixelAssets[current.activeAssetId] as PixelTilemap; const selectedLayer = asset.layers[layer.id]; const selectedMapShape = selectedLayer.objects!.find((entry) => entry.id === shape.id)!;
    const context = { document: current, asset, selectedLayer, selectedMapShape, apply, notify, structuredClone, mapObjectLayerWriteError, mapObjectReplacementOperation, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } };
    const updateAsset = evaluate('updateAsset', context); const updateLayer = evaluate('updateLayer', { ...context, updateAsset }); return evaluate('onChange', { ...context, updateLayer });
  };
  return { document, map, layer, shape, sibling, callback, apply, notify, inverses, get live() { return live; }, setLive: (next: PixelDocument) => { live = next; } };
}
function objects(document: PixelDocument) {
  const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
  return map.layers[map.layerIds.find((id) => map.layers[id].type === 'object')!].objects!;
}
function content(document: PixelDocument) { return objects(document).map((object) => ({ ...object, id: undefined })); }

describe('production selected map shape property transactions', () => {
  it('preserves JSON false, absent and true ellipse markers with ordinary object classes', async () => {
    const f = fixture(); const data = JSON.parse((await exportDocument(f.document, 'tiled-json')).data.toString());
    const layer = data.layers.find((entry: any) => entry.type === 'objectgroup');
    layer.objects = [false, undefined, true].map((ellipse, index) => ({ ...layer.objects[0], id: index + 1, ellipse }));
    const root = await mkdtemp(join(tmpdir(), 'aidraw-json-ellipse-markers-'));
    try {
      const target = join(root, 'markers.tmj'); await writeFile(target, JSON.stringify(data));
      const imported = await importDocument(target, true); expect(imported.warnings).toEqual([]);
      expect(objects(imported.documents[0] as PixelDocument).map((object) => object.type)).toEqual(['rectangle', 'rectangle', 'ellipse']);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('imports empty XML ellipse markers on map objects and tile collisions with their exact metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-xml-ellipse-markers-'));
    const ellipse = '<object id="1" name="Entrance" type="portal" x="-12.5" y="3" width="20" height="30"><ellipse/><properties><property name="code" type="string" value="00123"/></properties></object>';
    try {
      const target = join(root, 'markers.tmx'); await writeFile(target, `<map orientation="orthogonal" width="1" height="1" tilewidth="16" tileheight="16"><tileset firstgid="1" name="Shapes" tilewidth="16" tileheight="16" tilecount="1" columns="1"><tile id="0"><objectgroup>${ellipse}</objectgroup></tile></tileset><objectgroup id="1" name="Objects">${ellipse}</objectgroup></map>`);
      const imported = await importDocument(target, true); expect(imported.warnings).toEqual([]); const document = imported.documents[0] as PixelDocument; const map = document.pixelAssets[document.activeAssetId] as PixelTilemap; const tileset = document.pixelAssets[map.tilesetIds[0]];
      if (tileset.type !== 'tileset') throw new Error('Expected tileset');
      const expected = { id: '1', type: 'ellipse', x: -12.5, y: 3, width: 20, height: 30, properties: { name: 'Entrance', class: 'portal', code: '00123' } };
      expect(objects(document)).toEqual([expected]); expect(tileset.tiles[0].collisions).toEqual([expected]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it.each(['document', 'map-revision', 'locked', 'hidden', 'parent-locked', 'parent-hidden', 'missing-parent'] as const)('refuses retained property commits against %s changes or protected ancestry', async (condition) => {
    const f = fixture(); const callback = f.callback();
    if (condition === 'document') { const next = structuredClone(f.document); next.id = 'other-document'; f.setLive(next); }
    else if (condition === 'map-revision') { const next = structuredClone(f.document); next.pixelAssets[f.map.id].revision++; f.setLive(next); }
    else if (condition === 'locked') f.layer.locked = true;
    else if (condition === 'hidden') f.layer.visible = false;
    else {
      const group: TilemapLayer = { ...f.map.layers[f.map.layerIds[0]], id: 'group', name: 'Group', type: 'group', childIds: [f.layer.id] }; delete group.chunks;
      group.locked = condition === 'parent-locked'; group.visible = condition !== 'parent-hidden'; f.layer.parentId = condition === 'missing-parent' ? 'missing' : group.id; f.map.layers[group.id] = group; f.map.layerIds = [f.map.layerIds[0], group.id];
    }
    const before = structuredClone(f.live); await callback({ changed: true }, 'set');
    expect(f.apply).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledOnce(); expect(f.live).toEqual(before);
  });

  it.each(['rectangle', 'ellipse', 'polygon', 'polyline'] as const)('preserves exact %s property edits through Undo/Redo, native and both Tiled formats', async (type) => {
    const f = fixture(type); const original = structuredClone(f.document);
    let properties = setCustomProperty(f.shape.properties, 'numberText', '123', 'string'); properties = setCustomProperty(properties, 'enabled', 'false', 'boolean'); properties = setCustomProperty(properties, 'speed', '2.5', 'number');
    await expect(f.callback()(properties, 'set')).resolves.toBe(true);
    properties = replaceCustomProperty(properties, '  code  ', 'true', 'string'); await expect(f.callback()(properties, 'set')).resolves.toBe(true);
    properties = deleteCustomProperty(properties, 'temporary'); await expect(f.callback()(properties, 'delete')).resolves.toBe(true);
    expect(objects(f.live)).toEqual([{ ...f.shape, properties }, f.sibling]); expect(f.document).toEqual(original);
    let reverted = f.live; const redos: CanvasTransaction[] = [];
    for (const inverse of [...f.inverses].reverse()) { const result = applyTransaction(reverted, rebaseTransactionExpectedRevisions(reverted, inverse)); reverted = result.document as PixelDocument; redos.push(result.inverse); }
    expect(objects(reverted)).toEqual([f.shape, f.sibling]);
    for (const redo of redos.reverse()) reverted = applyTransaction(reverted, rebaseTransactionExpectedRevisions(reverted, redo)).document as PixelDocument;
    expect(objects(reverted)).toEqual(objects(f.live));
    const root = await mkdtemp(join(tmpdir(), 'aidraw-map-object-properties-'));
    try {
      const native = join(root, 'objects.aidraw'); await writeNativeDocument(native, reverted, 'test'); const reopened = (await readNativeDocument(native)).document as PixelDocument;
      expect(objects(reopened)).toEqual(objects(f.live)); expect(Object.hasOwn(objects(reopened)[0].properties, '__proto__')).toBe(true);
      for (const format of ['tiled-json', 'tiled-xml'] as const) {
        const artifact = await exportDocument(reverted, format); expect(artifact.report.warnings).toEqual([]);
        const target = join(root, format === 'tiled-json' ? 'objects.tmj' : 'objects.tmx'); await writeFile(target, artifact.data);
        for (const companion of artifact.companions ?? []) await writeFile(join(root, companion.name), companion.data);
        const imported = await importDocument(target, true); expect(imported.warnings).toEqual([]); expect(content(imported.documents[0] as PixelDocument)).toEqual(content(reverted));
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
