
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
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { createElement, Fragment } from 'react';
import { applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, decodeTiledGid, HUMAN_ACTOR, nowIso, planWangTerrainStroke, readTileAt, resolveTilesetForGid, writeTiles, type CanvasOperation, type CanvasTransaction, type PixelDocument, type WangTile } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { planWangTerrainSelection, wangTerrainSelectionPlansMatch } from '../../src/common/wang-terrain-authoring';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { parseTileStampAnchor } from '../../src/common/tile-stamp-placement';
import { resolveWritableMapTileLayer } from '../../src/renderer/canvas/map-layer-target';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';

const source = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8'), ast = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), declarations = new Map<string, ts.VariableStatement>();
let buttonNode: ts.JsxElement | undefined, dialogNode: ts.JsxSelfClosingElement | undefined, choiceEffect: string | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const entry of node.declarationList.declarations) if (ts.isIdentifier(entry.name)) declarations.set(entry.name.text, node);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindTerrainPlacementSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('terrainPlacementOpen.id')) dialogNode = node;
  if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useLayoutEffect' && node.arguments[0]?.getText(ast).includes('opening.choice !== terrainPlacementChoice')) choiceEffect = node.arguments[0].getText(ast);
  ts.forEachChild(node, visit);
}; visit(ast);
const evaluate = (body: string, context: object): any => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
function data(mode: 'atlas' | 'collection' = 'atlas') {
  const document = createPixelDocument('project', 'Terrain coordinate'); document.id = 'doc'; document.revision = 7;
  const pixels = createPixelSprite('Terrain pixels', 1028, 4), tileset = createPixelTileset('Terrain', pixels.id, 4, 4, 257, 1); tileset.firstGid = 1;
  const tiles: WangTile[] = []; for (let tileId = 0; tileId < 256; tileId++) { const wangId: WangTile['wangId'] = [0, 0, 0, 0, 0, 0, 0, 0]; for (let slot = 0; slot < 8; slot++) wangId[slot] = (tileId >> slot) & 1; tiles.push({ tileId, wangId }); }
  tileset.wangSets = [{ id: 'set', name: 'Mixed terrain', type: 'mixed', colors: [{ id: 1, name: 'Ground', color: '#55aa44', tileId: 255, probability: 1 }], tiles }];
  const map = createPixelTilemap('Map'); map.id = 'map'; map.width = 4; map.height = 4; map.tilesetIds = [tileset.id]; const layer = map.layers[map.layerIds[0]]; layer.id = 'layer'; layer.revision = 3; map.layers = { layer }; map.layerIds = ['layer'];
  document.pixelAssets = { [pixels.id]: pixels, [tileset.id]: tileset, map }; document.assetIds = Object.keys(document.pixelAssets); document.activeAssetId = 'map';
  if (mode === 'collection') {
    delete tileset.spriteAssetId; tileset.rows = 0; tileset.tiles = {};
    for (let tileId = 0; tileId < 256; tileId++) {
      const sprite = createPixelSprite('Terrain source ' + tileId, 4, 4); document.pixelAssets[sprite.id] = sprite; document.assetIds.push(sprite.id);
      tileset.tiles[tileId] = { id: tileId, sourceX: 0, sourceY: 0, imageAssetId: sprite.id, probability: 1, animation: [], collisions: [], properties: {} };
    }
  }
  return { document, pixels, tileset, map, layer, set: tileset.wangSets[0] };
}
function fixture(mode: 'atlas' | 'collection' = 'atlas', erase = false) {
  const names = ['terrainPlacementSourceLease', 'bindTerrainPlacementSource', 'observeWangTerrainGesturePlan', 'terrainPlacementCurrent', 'closeTerrainPlacement', 'openTerrainPlacement', 'terrainPlacementChanges', 'terrainPlacementError', 'previewTerrainPlacement', 'applyTerrainPlacement'];
  for (const name of names) expect(declarations.has(name), 'actual PixelCanvas ' + name).toBe(true);
  expect(buttonNode, 'native Wang coordinate command').toBeDefined(); expect(dialogNode, 'shared Wang EntryDialog').toBeDefined(); expect(choiceEffect, 'actual Wang choice retirement effect').toBeDefined();
  const f = data(mode), { document, map, layer, tileset, set } = f;
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'terrain', selectedEntityId: 'layer', selectedEntityIds: ['layer'] }, listeners = new Set<() => void>(), publish = () => listeners.forEach(fn => fn());
  const store: any = { getState: () => state, subscribe: (fn: () => void) => { listeners.add(fn); return vi.fn(() => listeners.delete(fn)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === 'map', retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0; const selection: { x: number; y: number }[] = [], selectionRef = { current: selection }, choice = JSON.stringify([{ documentId: 'doc', mapId: 'map', tilesetId: tileset.id }, 'set', 1, erase]);
  const context: any = {
    Error, React: { createElement, Fragment }, document, tilemap: map, tool: 'terrain', selectedEntityId: 'layer', activeTileLayerEntry: resolveWritableMapTileLayer(map, 'layer'), terrainTileset: tileset, terrainSet: set, terrainColor: set.colors[0], terrainErase: erase, terrainPlacementChoice: choice,
    terrainPlacementSourceRef: { current: undefined }, terrainPlacementButtonRef: { current: null }, terrainPlacementOpeningRef: { current: undefined }, mountedRef: { current: true }, frameActions,
    planWangTerrainSelection, wangTerrainSelectionPlansMatch, planWangTerrainStroke: vi.fn(planWangTerrainStroke), resolveWritableMapTileLayer, parseTileStampAnchor, decodeTiledGid, readTileAt, resolveTilesetForGid, pixelSelectionBounds, pixelGestureContextMatches, useEditorStore: store, createId: vi.fn(() => 'opening'), notify: vi.fn(),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: undefined, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch++; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: 'map', assetId: 'map', frameId: undefined, entityId: 'layer', tool: 'terrain' }, selection, epoch }; }),
    selectionActionCurrent: (action: any, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }, committed),
    setTerrainPlacementOpen: vi.fn((next: any) => { opening = next; context.terrainPlacementOpeningRef.current = next; }),
    applySelectionAction: vi.fn(async () => { state.snapshot.activeDocument = { ...document, revision: 8, pixelAssets: { ...document.pixelAssets, map: { ...map, revision: 1, layers: { layer: { ...layer, revision: 4 } } } } }; publish(); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const program = names.map(name => declarations.get(name)!.getText(ast)).join('\n') + '\n({bindTerrainPlacementSource,openTerrainPlacement,terrainPlacementCurrent,closeTerrainPlacement,terrainPlacementChanges,terrainPlacementError,previewTerrainPlacement,applyTerrainPlacement});', route = evaluate(program, context), native = { isConnected: true };
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, terrainPlacementOpen: opening }).props; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; }, dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, terrainPlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { ...f, state, context, route, button, native, open, dialog, opening: () => opening, publish, selectionRef, choice, changeChoice: (next: string) => evaluate('(' + choiceEffect + ')()', { ...context, terrainPlacementChoice: next }), lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, apply: context.applySelectionAction, replaceRoute: () => evaluate(program, { ...context }) };
}
function seedReady(f: ReturnType<typeof data>, anchor = { x: 1, y: 1 }) {
  const plan = planWangTerrainStroke(f.set, [anchor], 1, () => undefined, { contains: (x, y) => f.map.infinite || x >= 0 && y >= 0 && x < f.map.width && y < f.map.height });
  if (plan.status !== 'ready') throw new Error('Expected complete authored fixture signatures');
  writeTiles(f.layer.chunks!, plan.changes.map(point => ({ x: point.x, y: point.y, gid: point.tileId + f.tileset.firstGid })));
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }

describe('Wang terrain keyboard placement source routes', () => {
  it.each(['atlas', 'collection'] as const)('captures exact %s Wang source without locking or editing', mode => {
    const f = fixture(mode), before = JSON.stringify(f.document), opening = f.open(); expect(f.button.type).toBe('button'); expect(text(f.button.children)).toBe('Paint terrain at coordinates'); expect(f.dialog()).toMatchObject({ title: 'Paint terrain at coordinates', label: 'Target X, Y (tiles)', initialValue: '0, 0', maxLength: 48, returnFocusRef: f.context.terrainPlacementButtonRef }); expect(opening.terrain).toMatchObject({ mapId: 'map', colorId: 1, imageCollection: mode === 'collection' }); expect(JSON.stringify(f.document)).toBe(before); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each([false, true])('captures paint/erase=%s and its complete authored plan', erase => {
    const f = fixture('atlas', erase); if (erase) seedReady(f); const opening = f.open(), dialog = f.dialog(); expect(dialog.title).toBe(erase ? 'Erase terrain at coordinates' : 'Paint terrain at coordinates'); expect(dialog.validate('1, 1')).toBeUndefined(); expect(opening.cached.changes.find((p: any) => p.x === 1 && p.y === 1).gid).toBe(erase ? 1 : 256); expect(f.context.planWangTerrainStroke.mock.calls[0][4].erase).toBe(erase);
  });
  it.each([false, true])('previews finite/infinite=%s logical repairs without document mutation', infinite => {
    const f = fixture(); f.map.infinite = infinite; f.map.orientation = infinite ? 'isometric' : 'orthogonal'; const opening = f.open(), before = JSON.stringify(f.document), value = infinite ? '-2, -3' : '0, 0'; expect(f.dialog().validate(value)).toBeUndefined(); expect(opening.cached.changes).toHaveLength(infinite ? 9 : 4); expect(text(f.dialog().preview(value))).toContain('neighboring repairs'); expect(pixelSelectionBounds(opening.cached.changes)).toEqual(infinite ? { x: -3, y: -4, width: 3, height: 3 } : { x: 0, y: 0, width: 2, height: 2 }); expect(JSON.stringify(f.document)).toBe(before);
  });
  it.each(['', '1', '1.5, 2', 'NaN, 0', '1, 2, 3', '16777217, 0', '0x10, 0', '1'.repeat(49)])('refuses malformed or unbounded coordinate %s before locking', async value => { const f = fixture(); f.open(); expect(f.dialog().validate(value)).toMatch(/coordinate/i); await expect(f.dialog().onSubmit(value)).rejects.toThrow(/coordinate/i); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('refuses an out-of-map finite target', async () => { const f = fixture(); f.open(); expect(f.dialog().validate('4, 4')).toMatch(/outside the map/); await expect(f.dialog().onSubmit('4, 4')).rejects.toThrow(/outside the map/); expect(f.lock).not.toHaveBeenCalled(); });
  it('refuses the complete unmatched plan before any lock or mutation', async () => { const f = fixture(); f.set.tiles = f.set.tiles.filter(tile => tile.tileId !== 255); f.open(); expect(f.dialog().validate('1, 1')).toMatch(/exact Wang mappings/); await expect(f.dialog().onSubmit('1, 1')).rejects.toThrow(/exact Wang mappings/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('refuses a foreign neighboring GID without partially applying repairs', async () => { const f = fixture(), foreign = createPixelTileset('Foreign', f.pixels.id, 4, 4, 1, 1); foreign.firstGid = 1024; f.document.pixelAssets[foreign.id] = foreign; f.document.assetIds.push(foreign.id); f.map.tilesetIds.push(foreign.id); writeTiles(f.layer.chunks!, [{ x: 1, y: 0, gid: 1024 }]); f.open(); await expect(f.dialog().onSubmit('1, 1')).rejects.toThrow(/outside the captured tileset/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('refuses an already-matching stroke before a history entry', async () => { const f = fixture(); seedReady(f); f.open(); await expect(f.dialog().onSubmit('1, 1')).rejects.toThrow(/already matches/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('retains one weighted plan across equivalent drafts, invalid drafts and confirmation', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0); try {
      const f = fixture(); f.set.tiles.push({ tileId: 256, wangId: [1, 1, 1, 1, 1, 1, 1, 1] }); const opening = f.open(); expect(f.dialog().validate('1, 1')).toBeUndefined(); const cached = opening.cached; random.mockReturnValue(.99); expect(f.dialog().validate('draft')).toBeDefined(); expect(f.dialog().validate('+01, 001')).toBeUndefined(); f.dialog().preview('1, 1'); expect(opening.cached).toBe(cached); await f.dialog().onSubmit(' +1, 1 '); expect(f.context.planWangTerrainStroke).toHaveBeenCalledOnce(); expect(f.apply.mock.calls[0][2][0].changes).toEqual(cached.changes);
    } finally { random.mockRestore(); }
  });
  it.each(['handled', 'detached', 'foreign', 'old-render', 'wrong-tool', 'protected-layer'] as const)('refuses %s source admission', reason => {
    const f = fixture(); let event: any = { currentTarget: f.native, defaultPrevented: false }; if (reason === 'handled') event.defaultPrevented = true; if (reason === 'detached') f.native.isConnected = false; if (reason === 'foreign') event = { currentTarget: { isConnected: true }, defaultPrevented: false }; if (reason === 'old-render') f.replaceRoute().bindTerrainPlacementSource(f.native); if (reason === 'wrong-tool') { f.state.selectedTool = 'pencil'; f.publish(); } if (reason === 'protected-layer') f.layer.locked = true; f.button.onClick(event); expect(f.opening()).toBeUndefined(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('keeps newer registration when an old ref cleans up', () => { const f = fixture(), newer = f.replaceRoute(); newer.bindTerrainPlacementSource(f.native); f.route.bindTerrainPlacementSource(null); expect(f.context.terrainPlacementButtonRef.current).toBe(f.native); newer.openTerrainPlacement({ currentTarget: f.native, defaultPrevented: false }); expect(f.opening()).toBeDefined(); });
  it.each(['map-revision', 'doc-revision', 'tileset-revision', 'layer-revision', 'protection', 'tool-return', 'selection', 'unmount'] as const)('refuses %s before lock/edit', async reason => {
    const f = fixture(), opening = f.open(); if (reason === 'map-revision') f.map.revision++; if (reason === 'doc-revision') f.document.revision++; if (reason === 'tileset-revision') f.tileset.revision++; if (reason === 'layer-revision') f.layer.revision++; if (reason === 'protection') f.layer.locked = true; if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'terrain'; f.publish(); } if (reason === 'selection') f.selectionRef.current = []; if (reason === 'unmount') f.context.mountedRef.current = false; await expect(f.route.applyTerrainPlacement(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('retires a rendered local choice departure even after return', async () => { const f = fixture(), opening = f.open(); f.changeChoice('other-color'); f.changeChoice(f.choice); await expect(f.route.applyTerrainPlacement(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); });
  it.each(['metadata', 'collection-source'] as const)('rechecks actual %s meaning before locking', async reason => {
    const f = fixture(reason === 'collection-source' ? 'collection' : 'atlas'), opening = f.open(); if (reason === 'metadata') f.set.name = 'changed'; else { const sprite = f.document.pixelAssets[f.tileset.tiles[1].imageAssetId!]; if (sprite.type !== 'sprite') throw new Error('Expected source'); sprite.width++; } await expect(f.route.applyTerrainPlacement(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['cancel', 'replacement', 'protection'] as const)('releases a late lock after %s without submitting', async reason => {
    const f = fixture(), opening = f.open(), wait = deferred<{ acquired: boolean; lockId: string }>(); f.lock.mockReturnValueOnce(wait.promise); const pending = f.dialog().onSubmit('1, 1'); if (reason === 'cancel') f.route.closeTerrainPlacement(opening); if (reason === 'replacement') { f.route.closeTerrainPlacement(opening); f.open(); } if (reason === 'protection') f.layer.locked = true; wait.resolve({ acquired: true, lockId: 'late' }); await expect(pending).rejects.toThrow(/Reopen/); expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('late'); expect(opening.pending).toBe(false); if (reason === 'replacement') expect(f.opening()).not.toBe(opening);
  });
  it('blocks duplicate submissions while preserving a refused lock plan for retry', async () => {
    const f = fixture(), opening = f.open(), wait = deferred<{ acquired: boolean; reason?: string }>(); f.lock.mockReturnValueOnce(wait.promise); const pending = f.dialog().onSubmit('1, 1'); const cached = opening.cached; await f.route.applyTerrainPlacement(opening, '2, 2'); expect(f.lock).toHaveBeenCalledOnce(); wait.resolve({ acquired: false, reason: 'busy' }); await expect(pending).rejects.toThrow('busy'); expect(opening.cached).toBe(cached); expect(opening.pending).toBe(false); await f.dialog().onSubmit('1, 1'); expect(f.context.planWangTerrainStroke).toHaveBeenCalledOnce(); expect(f.apply).toHaveBeenCalledOnce();
  });
  it('retains an uncommitted draft and releases its lock', async () => { const f = fixture(), opening = f.open(); f.apply.mockResolvedValueOnce(false); await expect(f.dialog().onSubmit('1, 1')).rejects.toThrow(/not applied/); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); });
  it('preserves a replacement opening after an old apply completes', async () => { const f = fixture(), opening = f.open(), wait = deferred<boolean>(), dispatched = deferred<void>(); f.apply.mockImplementationOnce(() => { dispatched.resolve(); return wait.promise; }); const pending = f.dialog().onSubmit('1, 1'); await dispatched.promise; f.route.closeTerrainPlacement(opening); const replacement = f.open(); wait.resolve(true); await pending; expect(f.opening()).toBe(replacement); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); });
  it.each(['atlas', 'collection'] as const)('hands the captured %s plan to the real reducer and inverse with untouched cell/source bytes', async mode => {
    const f = fixture(mode); f.map.infinite = mode === 'collection'; f.map.orientation = mode === 'collection' ? 'isometric' : 'orthogonal'; writeTiles(f.layer.chunks!, [{ x: 3, y: 3, gid: 0xa0000001 }]); const before = structuredClone(f.document), opening = f.open(), value = mode === 'collection' ? '-2, -3' : '1, 1'; let applied!: ReturnType<typeof applyTransaction>;
    f.apply.mockImplementation(async (action: any, label: string, operations: CanvasOperation[]) => { const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: 'doc', expectedDocumentRevision: action.context.documentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; applied = applyTransaction(f.document, transaction); f.state.snapshot.activeDocument = applied.document; f.publish(); return true; });
    await f.dialog().onSubmit(value); const next = (applied.document as PixelDocument).pixelAssets.map; if (next.type !== 'tilemap') throw new Error('Expected map'); for (const point of opening.cached.changes) expect(readTileAt(next.layers.layer.chunks!, point.x, point.y)).toBe(point.gid); expect(readTileAt(next.layers.layer.chunks!, 3, 3)).toBe(0xa0000001); expect(f.apply.mock.calls[0][2]).toEqual([{ kind: 'pixel.tilemap.set', mapId: 'map', layerId: 'layer', changes: opening.cached.changes, expectedRevision: 3 }]); expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'tile', assetId: 'map', ...pixelSelectionBounds(opening.cached.changes) } }); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); expect(f.opening()).toBeUndefined();
    const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument; const restoredMap = restored.pixelAssets.map; if (restoredMap.type !== 'tilemap') throw new Error('Expected restored map'); expect(restoredMap.layers.layer.chunks).toEqual(f.layer.chunks); for (const id of before.assetIds.filter(id => id !== 'map')) expect(restored.pixelAssets[id]).toEqual(before.pixelAssets[id]);
  });
});

describe('unchanged Wang terrain controls', () => {
  it('retains strict signed logical tile anchors', () => { expect(parseTileStampAnchor(' +003, -002 ')).toEqual({ x: 3, y: -2 }); expect(parseTileStampAnchor('1.5, 2')).toBeUndefined(); });
  it('retains all-or-nothing shared planner refusal for missing final signatures', () => { const f = data(); f.set.tiles = f.set.tiles.filter(tile => tile.tileId !== 255); expect(planWangTerrainStroke(f.set, [{ x: 1, y: 1 }], 1, () => undefined)).toMatchObject({ status: 'unmatched', changes: [] }); });
  it('retains the pointer Wang stroke and guarded layer revision operation', () => { expect(source).toContain('planWangTerrainStroke(gestureSet, points, pendingWangTerrainPlan.colorId, terrainTileAt, { erase: terrainErase, contains })'); expect(source).toContain('expectedRevision: layer.revision'); });
});
