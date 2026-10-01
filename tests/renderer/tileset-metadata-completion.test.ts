import { tilesetWangReplacementOperation } from '../../src/common/tileset-wang-replacement';
import { tilesetTileMetadataReplacementOperation } from '../../src/common/tileset-tile-metadata-replacement';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelTilemap, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import * as authoring from '../../src/common/image-collection-authoring';
import { upsertWangSet, deleteWangSet, deleteWangColor } from '../../src/common/wang-authoring';
import { planImageCollectionWangMutation } from '../../src/common/wang-terrain-authoring';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!;
function callback(name: string, context: Record<string, any>) {
  let expression = ''; const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed);
    const jsx = ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node);
    if (jsx && ((name === 'onDelete' || name === 'onDeleteSelected') && node.tagName.getText(parsed) === 'CollisionShapeManager'
      || name === 'deleteTerrain' && node.tagName.getText(parsed) === 'button' && node.getText(parsed).includes('Delete Wang terrain set'))) {
      const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === (name === 'deleteTerrain' ? 'onClick' : name));
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer)) expression = attribute.initializer.expression!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(panel); expect(expression).not.toBe('');
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
const routes = ['addCollision', 'onDelete', 'onDeleteSelected', 'addTerrain', 'deleteTerrain', 'deleteWangColorAction'] as const;
const cases = [false, true].flatMap((imageCollection) => routes.map((route) => ({ imageCollection, route })));
function fixture(imageCollection: boolean, route: typeof routes[number]) {
  const document = createPixelDocument('project', 'Metadata completion');
  const tileset = imageCollection ? authoring.createImageCollectionTileset(document, 'Collection', [document.activeAssetId]) : createPixelTileset('Atlas', document.activeAssetId, 16, 16, 4, 4);
  tileset.tiles[0] = { ...tileset.tiles[0], id: 0, sourceX: 0, sourceY: 0, probability: 1, animation: [], collisions: ['a', 'b'].map((id) => ({ id, type: 'rectangle', x: 0, y: 0, width: 4, height: 4, properties: {} })), properties: {} };
  tileset.wangSets = [{ id: 'terrain', name: 'Grass', type: 'mixed', colors: [{ id: 1, name: 'Grass', color: '#55aa66', tileId: 0, probability: 1 }], tiles: [{ tileId: 0, wangId: [1, 1, 1, 1, 1, 1, 1, 1] }] }];
  document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id); document.activeAssetId = tileset.id;
  if (imageCollection) { const map = createPixelTilemap('Terrain map'); map.tilesetIds = [tileset.id]; document.pixelAssets[map.id] = map; document.assetIds.push(map.id); }
  let active = structuredClone(document); let inverse!: CanvasTransaction;
  let resolve!: (value: boolean) => void;
  const listeners = new Set<() => void>(); const lifetime = { mounted: true, pending: false, choice: 0, retire: undefined as (() => void) | undefined };
  const focus = Object.assign(vi.fn(), { dispose: vi.fn() });
  const context: Record<string, any> = {
    ...authoring, tilesetTileMetadataReplacementOperation, tilesetWangReplacementOperation, upsertWangSet, deleteWangSet, deleteWangColor, planImageCollectionWangMutation, createId, structuredClone, Error,
    document, tileset, imageCollection, effectiveSelectedTileId: 0, selectedTile: tileset.tiles[0], collisionType: 'rectangle', selectedSource: undefined,
    selectedCollisionIds: ['a', 'b'], activeWangSet: tileset.wangSets[0], tilesetActionLifetime: { current: lifetime }, notify: vi.fn(), setTilesetActionPending: vi.fn(),
    updateSelectedCollisionIds: vi.fn(), updateSelectedWangSetId: vi.fn(),
    prepareWangColorDeletionFocus: vi.fn(() => focus),
    prepareCollisionDeletionFocus: vi.fn(() => focus),
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: active }, selectedTool: 'select' }), subscribe: (listen: () => void) => { listeners.add(listen); return () => listeners.delete(listen); } },
  };
  const apply = vi.fn<(label: string, operations: CanvasOperation[], id: string, revision?: number) => Promise<boolean>>(() => new Promise<boolean>((yes) => { resolve = yes; })); context.apply = apply;
  for (const name of ['runTilesetAction', 'replace', 'replaceWang', 'updateTile', 'setSelectedCollisionIds', 'setSelectedWangSetId', 'deleteCollisionAction']) context[name] = callback(name, context);
  const run = () => callback(route, context)(route === 'onDeleteSelected' ? ['a'] : route === 'deleteWangColorAction' ? 1 : 'a');
  const settle = (committed: boolean) => {
    if (committed) {
      const [label, operations, documentId, expectedDocumentRevision] = apply.mock.calls.at(-1)!;
      const result = applyTransaction(active, { id: createId('tx'), clientOperationId: createId('op'), label, operations, documentId, expectedDocumentRevision, actor: HUMAN_ACTOR, createdAt: nowIso() });
      active = result.document as PixelDocument; inverse = result.inverse; for (const listen of listeners) listen();
    }
    resolve(committed);
  };
  return { context, lifetime, document, tileset, apply, focus, run, settle, active: () => active, inverse: () => inverse, setActive: (next: PixelDocument) => { active = next; for (const listen of listeners) listen(); } };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe('collision and Wang selection completion', () => {
  it.each(cases)('$route collection=$imageCollection keeps pending/refused selection and completes once with authored Undo', async ({ imageCollection, route }) => {
    const f = fixture(imageCollection, route); f.run();
    expect(f.context.updateSelectedCollisionIds).not.toHaveBeenCalled(); expect(f.context.updateSelectedWangSetId).not.toHaveBeenCalled();
    expect(f.focus).not.toHaveBeenCalled();
    f.run(); expect(f.apply, JSON.stringify(f.context.notify.mock.calls)).toHaveBeenCalledOnce(); f.settle(false); await flush();
    expect(f.context.updateSelectedCollisionIds).not.toHaveBeenCalled(); expect(f.context.updateSelectedWangSetId).not.toHaveBeenCalled();
    f.run(); f.settle(true); await flush();
    const current = f.active().pixelAssets[f.tileset.id]; if (current.type !== 'tileset') throw new Error('Missing tileset');
    if (route === 'addCollision') expect(f.context.updateSelectedCollisionIds).toHaveBeenCalledExactlyOnceWith([current.tiles[0].collisions.at(-1)!.id]);
    else if (route === 'onDelete' || route === 'onDeleteSelected') expect(f.context.updateSelectedCollisionIds).toHaveBeenCalledExactlyOnceWith(['b']);
    else if (route === 'deleteWangColorAction') { expect(f.focus).toHaveBeenCalledOnce(); expect(f.focus.dispose).toHaveBeenCalledTimes(2); expect(f.context.prepareWangColorDeletionFocus).toHaveBeenCalledTimes(2); }
    else expect(f.context.updateSelectedWangSetId).toHaveBeenCalledExactlyOnceWith(route === 'deleteTerrain' ? undefined : current.wangSets.at(-1)!.id);
    if (route === 'onDelete') { expect(f.focus).toHaveBeenCalledExactlyOnceWith(1); expect(f.focus.dispose).toHaveBeenCalledTimes(2); expect(f.context.prepareCollisionDeletionFocus).toHaveBeenCalledTimes(2); }
    const restored = applyTransaction(f.active(), f.inverse()).document as PixelDocument; const asset = restored.pixelAssets[f.tileset.id];
    expect(asset).toEqual({ ...f.tileset, revision: asset.revision, updatedAt: asset.updatedAt });
    expect(f.context.setTilesetActionPending.mock.calls.map(([pending]: [boolean]) => pending)).toEqual([true, false, true, false]);
  });

  it.each(cases)('$route collection=$imageCollection preserves a newer Wang or collision choice, even after returning', async ({ imageCollection, route }) => {
    const f = fixture(imageCollection, route); f.run(); expect(f.apply, JSON.stringify(f.context.notify.mock.calls)).toHaveBeenCalledOnce();
    f.context.setSelectedWangSetId('new'); f.context.setSelectedWangSetId('terrain');
    f.context.setSelectedCollisionIds(['b']); f.context.setSelectedCollisionIds(['a', 'b']);
    f.context.updateSelectedCollisionIds.mockClear(); f.context.updateSelectedWangSetId.mockClear();
    f.settle(true); await flush(); expect(f.context.updateSelectedCollisionIds).not.toHaveBeenCalled(); expect(f.context.updateSelectedWangSetId).not.toHaveBeenCalled();
    expect(f.focus).not.toHaveBeenCalled();
  });

  it('preserves dependency-bound collection metadata admission after unrelated document revisions', async () => {
    const f = fixture(true, 'addCollision'); f.setActive({ ...f.document, revision: 3, name: 'Renamed' });
    f.run(); expect(f.apply, JSON.stringify(f.context.notify.mock.calls)).toHaveBeenCalledOnce(); f.settle(true); await flush(); expect(f.context.updateSelectedCollisionIds).toHaveBeenCalledOnce(); expect(f.active().name).toBe('Renamed');
  });
});
