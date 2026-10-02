import { tilesetAnimationReplacementOperation } from '../../src/common/tileset-animation-replacement';
import { tilesetWangReplacementOperation } from '../../src/common/tileset-wang-replacement';
import { tilesetTileMetadataReplacementOperation } from '../../src/common/tileset-tile-metadata-replacement';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelTilemap, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import * as authoring from '../../src/common/image-collection-authoring';
import { upsertWangSet, upsertWangColor, deleteWangSet, deleteWangColor, assignWangTile } from '../../src/common/wang-authoring';
import { withWangSignatureSlot } from '../../src/renderer/wang-signature';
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
function fixture(imageCollection: boolean, route: typeof routes[number] | 'addWangColor') {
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
    ...authoring, tilesetAnimationReplacementOperation, tilesetTileMetadataReplacementOperation, tilesetWangReplacementOperation, upsertWangSet, upsertWangColor, deleteWangSet, deleteWangColor, assignWangTile, planImageCollectionWangMutation, withWangSignatureSlot, createId, structuredClone, Error,
    document, tileset, imageCollection, effectiveSelectedTileId: 0, selectedTile: tileset.tiles[0], collisionType: 'rectangle', selectedSource: undefined,
    selectedCollisionIds: ['a', 'b'], activeWangSet: tileset.wangSets[0], activeTileWangId: tileset.wangSets[0].tiles[0].wangId, tilesetActionLifetime: { current: lifetime }, notify: vi.fn(), setTilesetActionPending: vi.fn(),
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
  return { context, lifetime, document, tileset, apply, focus, run, settle, listeners, active: () => active, inverse: () => inverse, setActive: (next: PixelDocument) => { active = next; for (const listen of listeners) listen(); } };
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


function content(value: any): any {
  if (Array.isArray(value)) return value.map(content);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !['updatedAt', 'activity', 'provenance', 'dirty'].includes(key)).map(([key, field]) => [key, content(field)]));
  return value;
}

describe('Wang color structural admission', () => {
  it.each([false, true])('collection=%s blocks a synchronous repeated color addition', async imageCollection => {
    const f = fixture(imageCollection, 'addWangColor');
    try { f.run(); f.run(); expect(f.apply).toHaveBeenCalledOnce(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each([false, true])('collection=%s color addition blocks incoming collision creation', async imageCollection => {
    const f = fixture(imageCollection, 'addWangColor');
    try { f.run(); callback('addCollision', f.context)(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.context.updateSelectedCollisionIds).not.toHaveBeenCalled(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each([false, true])('collection=%s collision creation blocks incoming color addition', async imageCollection => {
    const f = fixture(imageCollection, 'addCollision');
    try { f.run(); callback('addWangColor', f.context)(); expect(f.apply).toHaveBeenCalledOnce(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each([false, true])('collection=%s retires a color callback after unmount', async imageCollection => {
    const f = fixture(imageCollection, 'addWangColor');
    try { f.lifetime.mounted = false; f.run(); expect(f.apply).not.toHaveBeenCalled(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each([false, true])('collection=%s retires a color callback after another asset is selected', async imageCollection => {
    const f = fixture(imageCollection, 'addWangColor');
    try { f.setActive({ ...f.document, activeAssetId: f.document.assetIds.find(id => id !== f.tileset.id)! }); f.run(); expect(f.apply).not.toHaveBeenCalled(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each([false, true].flatMap(imageCollection => [false, true].map(full => ({ imageCollection, full }))))('collection=$imageCollection preserves unavailable full=$full color control', async ({ imageCollection, full }) => {
    const f = fixture(imageCollection, 'addWangColor');
    f.context.activeWangSet = full ? { ...f.tileset.wangSets[0], colors: Array.from({ length: 255 }, (_, index) => ({ ...f.tileset.wangSets[0].colors[0], id: index + 1 })) } : undefined;
    f.run(); expect(f.apply).not.toHaveBeenCalled(); expect(f.lifetime.pending).toBe(false); expect(f.listeners.size).toBe(0);
  });
  it.each([false, true])('collection=%s keeps exact ordinary authored color and Undo without a local selection change', async imageCollection => {
    const f = fixture(imageCollection, 'addWangColor'); f.run(); expect(f.apply).toHaveBeenCalledOnce();
    const expected = structuredClone(f.document); expected.revision++;
    const atlas = expected.pixelAssets[f.tileset.id]; if (atlas.type !== 'tileset') throw Error('Missing tileset'); atlas.revision++; atlas.wangSets[0].colors.push({ id: 2, name: 'Terrain 2', color: f.document.palette[Math.min(5, f.document.palette.length - 1)]?.color ?? '#ff6b7a', tileId: 0, probability: 1 });
    f.settle(true); await flush(); expect(content(f.active())).toEqual(content(expected));
    expect(f.context.updateSelectedCollisionIds).not.toHaveBeenCalled(); expect(f.context.updateSelectedWangSetId).not.toHaveBeenCalled();
    expect(content(applyTransaction(f.active(), f.inverse()).document)).toEqual(content({ ...f.document, revision: f.active().revision + 1, pixelAssets: { ...f.document.pixelAssets, [f.tileset.id]: { ...f.tileset, revision: imageCollection ? f.tileset.revision + 1 : atlas.revision + 1 } } }));
    expect(f.lifetime.pending).toBe(false); expect(f.listeners.size).toBe(0);
  });
  it('keeps dependency-bound collection color admission after an unrelated document rename', async () => {
    const f = fixture(true, 'addWangColor'); f.setActive({ ...f.document, revision: 3, name: 'Renamed' }); f.run(); expect(f.apply).toHaveBeenCalledOnce(); f.settle(true); await flush(); expect(f.active().name).toBe('Renamed'); expect(f.active().revision).toBe(4); expect(f.listeners.size).toBe(0);
  });
});


const wangFields = ['set name', 'mode', 'RGB', 'color name', 'probability', 'signature'] as const;
function wangFieldEdit(f: ReturnType<typeof fixture>, field: typeof wangFields[number]) {
  const set = structuredClone(f.tileset.wangSets[0]);
  if (field === 'set name') { set.name = 'Moss terrain'; callback('updateWangSet', f.context)(set, 'Rename Wang set'); }
  if (field === 'mode') { set.type = 'edge'; callback('updateWangSet', f.context)(set, 'Change Wang set mode'); }
  if (field === 'RGB') { set.colors[0].color = '#aabbcc'; f.context.updateWangSet = callback('updateWangSet', f.context); callback('updateWangColor', f.context)(0, { color: '#aabbcc' }, 'Change Wang color'); }
  if (field === 'color name') { set.colors[0].name = 'Moss'; f.context.updateWangSet = callback('updateWangSet', f.context); callback('updateWangColor', f.context)(0, { name: 'Moss' }, 'Rename Wang color'); }
  if (field === 'probability') { set.colors[0].probability = 0.25; f.context.updateWangSet = callback('updateWangSet', f.context); callback('updateWangColor', f.context)(0, { probability: 0.25 }, 'Change Wang probability'); }
  if (field === 'signature') { set.tiles[0].wangId[0] = 0; callback('assignWangSlot', f.context)(0, 0); }
  return set;
}
const wangFieldCases = [false, true].flatMap(imageCollection => wangFields.map(field => ({ imageCollection, field })));
describe('Wang field shared request admission', () => {
  it.each(wangFieldCases)('collection=$imageCollection $field owns repeated and incoming color requests', async ({ imageCollection, field }) => {
    const f = fixture(imageCollection, 'addWangColor');
    try { wangFieldEdit(f, field); wangFieldEdit(f, field); f.run(); expect(f.apply).toHaveBeenCalledOnce(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each(wangFieldCases)('collection=$imageCollection $field waits for incoming color creation', async ({ imageCollection, field }) => {
    const f = fixture(imageCollection, 'addWangColor');
    try { f.run(); wangFieldEdit(f, field); expect(f.apply).toHaveBeenCalledOnce(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each(wangFieldCases)('collection=$imageCollection $field preserves exact ordinary content and Undo', async ({ imageCollection, field }) => {
    const f = fixture(imageCollection, 'addWangColor'); const changed = wangFieldEdit(f, field); expect(f.apply).toHaveBeenCalledOnce();
    const expected = structuredClone(f.document); expected.revision++; const atlas = expected.pixelAssets[f.tileset.id]; if (atlas.type !== 'tileset') throw Error('Missing tileset'); atlas.revision++; atlas.wangSets[0] = changed;
    f.settle(true); await flush(); expect(content(f.active())).toEqual(content(expected));
    expect(f.context.updateSelectedCollisionIds).not.toHaveBeenCalled(); expect(f.context.updateSelectedWangSetId).not.toHaveBeenCalled();
    expect(content(applyTransaction(f.active(), f.inverse()).document)).toEqual(content({ ...f.document, revision: f.active().revision + 1, pixelAssets: { ...f.document.pixelAssets, [f.tileset.id]: { ...f.tileset, revision: imageCollection ? f.tileset.revision + 1 : atlas.revision + 1 } } })); expect(f.listeners.size).toBe(0);
  });
});


const tileFields = ['probability', 'properties', 'collision geometry', 'animation', 'mixed animation/probability'] as const;
function tileFieldEdit(f: ReturnType<typeof fixture>, field: typeof tileFields[number]) {
  const tile = structuredClone(f.tileset.tiles[0]);
  let patch: Record<string, any> = {};
  if (field === 'probability') { tile.probability = 0.25; patch = { probability: tile.probability }; }
  if (field === 'properties') { tile.properties = JSON.parse('{"numericText":"0012","solid":true,"__proto__":"own"}'); patch = { properties: tile.properties }; }
  if (field === 'collision geometry') { tile.collisions[0].x = 2.5; patch = { collisions: tile.collisions }; }
  if (field === 'animation' || field === 'mixed animation/probability') { tile.animation = [{ tileId: 0, durationMs: 210 }]; patch = { animation: tile.animation }; }
  if (field === 'mixed animation/probability') { tile.probability = 0.5; patch.probability = tile.probability; }
  callback('updateTile', f.context)(patch, 'Edit tile metadata'); return tile;
}
const tileFieldCases = [false, true].flatMap(imageCollection => tileFields.map(field => ({ imageCollection, field })));
describe('Tile field shared request admission', () => {
  it.each(tileFieldCases)('collection=$imageCollection $field owns repeated and incoming Wang requests', async ({ imageCollection, field }) => {
    const f = fixture(imageCollection, 'addWangColor');
    try { tileFieldEdit(f, field); tileFieldEdit(f, field); f.run(); expect(f.apply).toHaveBeenCalledOnce(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each(tileFieldCases)('collection=$imageCollection $field waits for incoming Wang creation', async ({ imageCollection, field }) => {
    const f = fixture(imageCollection, 'addWangColor');
    try { f.run(); tileFieldEdit(f, field); expect(f.apply).toHaveBeenCalledOnce(); }
    finally { if (f.apply.mock.calls.length) f.settle(false); f.lifetime.retire?.(); await flush(); expect(f.listeners.size).toBe(0); }
  });
  it.each(tileFieldCases)('collection=$imageCollection $field preserves exact ordinary content and Undo', async ({ imageCollection, field }) => {
    const f = fixture(imageCollection, 'addWangColor'); const changed = tileFieldEdit(f, field); expect(f.apply).toHaveBeenCalledOnce();
    const expected = structuredClone(f.document); expected.revision++; const atlas = expected.pixelAssets[f.tileset.id]; if (atlas.type !== 'tileset') throw Error('Missing tileset'); atlas.revision++; atlas.tiles[0] = changed;
    f.settle(true); await flush(); expect(content(f.active())).toEqual(content(expected));
    expect(f.context.updateSelectedCollisionIds).not.toHaveBeenCalled(); expect(f.context.updateSelectedWangSetId).not.toHaveBeenCalled();
    const wholeAsset = imageCollection || field === 'mixed animation/probability';
    expect(content(applyTransaction(f.active(), f.inverse()).document)).toEqual(content({ ...f.document, revision: f.active().revision + 1, pixelAssets: { ...f.document.pixelAssets, [f.tileset.id]: { ...f.tileset, revision: wholeAsset ? f.tileset.revision + 1 : atlas.revision + 1 } } })); expect(f.listeners.size).toBe(0);
  });
});
