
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
import { createElement, Fragment, type ReactElement } from 'react';
import { applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, HUMAN_ACTOR, isImageCollectionTileset, nowIso, readTileAt, writeTiles, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { attachedMapTileAuthoringTilesets, imageCollectionAuthoringTileIds, mapTileAuthoringPlansMatch, planMapTileAuthoringSelection, resolveCurrentMapTileDraftValue } from '../../src/common/map-tile-authoring';
import { constrainTileTransformFlags } from '../../src/common/tile-transform-options';
import { parseTileStampAnchor, planTileStampPlacement } from '../../src/common/tile-stamp-placement';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { resolveWritableMapTileLayer } from '../../src/renderer/canvas/map-layer-target';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';

const source = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8');
const ast = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, ts.VariableStatement>();
let buttonNode: ts.JsxElement | undefined, dialogNode: ts.JsxSelfClosingElement | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const entry of node.declarationList.declarations) if (ts.isIdentifier(entry.name)) declarations.set(entry.name.text, node);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindCurrentTilePlacementSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('currentTilePlacementOpen.id')) dialogNode = node;
  ts.forEachChild(node, visit);
}; visit(ast);
const code = (names: string[]) => names.map(name => { expect(declarations.has(name), `actual PixelCanvas ${name}`).toBe(true); return declarations.get(name)!.getText(ast); }).join('\n');
const evaluate = (body: string, context: object) => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];

function fixture(mode: 'atlas' | 'collection' = 'atlas') {
  const document = createPixelDocument('project', 'Current tile anchor'); document.id = 'doc'; document.revision = 7;
  const pixels = createPixelSprite('Atlas pixels', 8, 4), atlas = createPixelTileset('Atlas', pixels.id, 4, 4, 2, 1); atlas.firstGid = 1;
  const narrow = createPixelSprite('Narrow', 7, 13), wide = createPixelSprite('Wide', 19, 5), collection = createPixelTileset('Sparse collection', narrow.id, 19, 13, 1, 1);
  collection.spriteAssetId = undefined; collection.firstGid = 17; collection.columns = 2; collection.rows = 0;
  collection.tiles = { 0: { id: 0, sourceX: 0, sourceY: 0, imageAssetId: narrow.id, probability: 1, animation: [], collisions: [], properties: {} }, 3: { id: 3, sourceX: 0, sourceY: 0, imageAssetId: wide.id, probability: 1, animation: [], collisions: [], properties: {} } };
  const map = createPixelTilemap('Map'); map.id = 'map'; map.width = 4; map.height = 4; map.tilesetIds = [atlas.id, collection.id];
  const layer = map.layers[map.layerIds[0]]; layer.id = 'layer'; layer.revision = 3; map.layers = { layer }; map.layerIds = ['layer'];
  document.pixelAssets = { [pixels.id]: pixels, [atlas.id]: atlas, [narrow.id]: narrow, [wide.id]: wide, [collection.id]: collection, map }; document.assetIds = Object.keys(document.pixelAssets); document.activeAssetId = 'map';
  const tileset = mode === 'atlas' ? atlas : collection, tileId = mode === 'atlas' ? 1 : 3, transforms = { hFlip: true, vFlip: false, diagonal: true };
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'stamp', selectedEntityId: 'layer', selectedEntityIds: ['layer'], pixelIndex: 2 };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === 'map', retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0; const selection: { x: number; y: number }[] = [], selectionRef = { current: selection };
  const choice = { documentId: 'doc', mapId: 'map', tilesetId: tileset.id }, draft = { ...choice, value: String(tileId) };
  const context: any = {
    React: { createElement, Fragment }, structuredClone, document, tilemap: map, sprite: undefined, tool: 'stamp', activeTileStamp: undefined, selectedEntityId: 'layer', activeTileLayerEntry: resolveWritableMapTileLayer(map, 'layer'),
    currentMapTileTilesetId: tileset.id, currentMapTileTileset: tileset, currentMapTileId: tileId, activeTileTransforms: transforms, tileTransforms: transforms,
    currentMapTileChoiceRef: { current: choice }, currentMapTileDraftRef: { current: draft }, tileTransformsRef: { current: transforms }, currentTilePlacementConfigurationEpochRef: { current: 0 },
    mountedRef: { current: true }, frameActions, stampChoiceIntent: { current: 0 }, currentTilePlacementOpeningRef: { current: undefined }, currentTilePlacementButtonRef: { current: null }, currentTilePlacementSourceRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, brushPlacementOpeningRef: { current: undefined },
    attachedMapTileAuthoringTilesets, imageCollectionAuthoringTileIds, mapTileAuthoringPlansMatch, planMapTileAuthoringSelection, resolveCurrentMapTileDraftValue, constrainTileTransformFlags, isImageCollectionTileset, parseTileStampAnchor, planTileStampPlacement, pixelGestureContextMatches, pixelSelectionBounds, resolveWritableMapTileLayer,
    useEditorStore: store, notify: vi.fn(), createId: vi.fn(() => 'opening'), setStampCaptureOpen: vi.fn(), setStampLibraryOpen: vi.fn(),
    updateCurrentMapTileChoice: vi.fn((value: any) => { context.currentMapTileChoiceRef.current = value; }), updateCurrentMapTileDraft: vi.fn((value: any) => { context.currentMapTileDraftRef.current = value; }), updateTileTransforms: vi.fn((value: any) => { context.tileTransformsRef.current = value; }),
    setCurrentTilePlacementOpen: vi.fn((value: any) => { opening = value; context.currentTilePlacementOpeningRef.current = value; }),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: undefined, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: 'map', assetId: 'map', frameId: undefined, entityId: 'layer', tool: 'stamp' }, selection, epoch }; }),
    selectionActionCurrent: (action: any, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }, committed),
    applySelectionAction: vi.fn(async () => { const current = state.snapshot.activeDocument; state.snapshot.activeDocument = { ...current, revision: 8, pixelAssets: { ...current.pixelAssets, map: { ...current.pixelAssets.map, revision: 1, layers: { layer: { ...current.pixelAssets.map.layers.layer, revision: 4 } } } } }; publish(); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned-lock' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const names = ['readCurrentTilePlacementPlan', 'currentTilePlacementCurrent', 'closeCurrentTilePlacement', 'currentTilePlacementSourceLease', 'bindCurrentTilePlacementSource', 'openCurrentTilePlacement', 'currentTilePlacementError', 'previewCurrentTilePlacement', 'paintCurrentTilePlacement', 'previewTileStampPlacement', 'observeMapTileGesturePlan', 'setCurrentMapTileChoice', 'setCurrentMapTileDraft', 'setTileTransforms'];
  const program = code(names) + '\n({readCurrentTilePlacementPlan,currentTilePlacementCurrent,closeCurrentTilePlacement,bindCurrentTilePlacementSource,openCurrentTilePlacement,currentTilePlacementError,previewCurrentTilePlacement,paintCurrentTilePlacement,setCurrentMapTileChoice,setCurrentMapTileDraft,setTileTransforms});'; const route = evaluate(program, context);
  expect(buttonNode, 'native Current tile command').toBeDefined(); expect(dialogNode, 'shared Current tile EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, currentTilePlacementOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, currentTilePlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, map, layer, atlas, collection, narrow, wide, tileset, tileId, state, context, route, button, native, open, dialog, publish, selectionRef, opening: () => opening, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, apply: context.applySelectionAction, replaceRoute: () => evaluate(program, { ...context }), detach: () => frameActions.detach() };
}

describe('native Current tile keyboard placement', () => {
  it.each(['atlas', 'collection'] as const)('captures an exact transformed %s tile without a lock or edit', mode => {
    const f = fixture(mode), opening = f.open(), dialog = f.dialog(); expect(f.button.type).toBe('button'); expect(text(f.button.children)).toBe('Place Current tile');
    expect(dialog).toMatchObject({ title: 'Place Current tile', label: 'Anchor (X, Y)', initialValue: '0, 0', submitLabel: 'Paint tile', returnFocusRef: f.context.currentTilePlacementButtonRef }); expect(opening.plan).toMatchObject({ tilesetId: f.tileset.id, tileId: f.tileId, rawGid: mode === 'atlas' ? 0xa0000002 : 0xa0000014, imageCollection: mode === 'collection' }); expect(opening.plan.tileset).not.toBe(f.tileset); expect(opening.stamp.cells).toEqual([{ x: 0, y: 0, gid: opening.plan.rawGid }]); expect(opening).toMatchObject({ layerId: 'layer', layerRevision: 3 }); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['handled', 'detached', 'foreign', 'older-render', 'null', 'unmount', 'scope', 'revision', 'stale-map', 'tool', 'layer', 'readonly', 'saved-stamp', 'no-map', 'already-open', 'stamp-dialog', 'brush-dialog', 'stale-choice', 'stale-draft', 'stale-transform', 'invalid-tile', 'no-tileset', 'sparse-gap', 'source-change'] as const)('refuses %s before capturing an action', reason => {
    const f = fixture(reason === 'sparse-gap' || reason === 'source-change' ? 'collection' : 'atlas'); let native = f.native;
    if (reason === 'detached') native.isConnected = false;
    if (reason === 'foreign') native = { isConnected: true };
    if (reason === 'older-render') f.replaceRoute().bindCurrentTilePlacementSource(native);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'stale-map') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { ...f.document.pixelAssets, map: { ...f.map } } };
    if (reason === 'tool') f.state.selectedTool = 'pencil';
    if (reason === 'layer') f.state.selectedEntityId = 'other';
    if (reason === 'readonly') f.layer.locked = true;
    if (reason === 'saved-stamp') f.context.activeTileStamp = {};
    if (reason === 'no-map') f.context.tilemap = undefined;
    if (reason === 'already-open') f.context.currentTilePlacementOpeningRef.current = {};
    if (reason === 'stamp-dialog') f.context.tileStampPlacementOpeningRef.current = {};
    if (reason === 'brush-dialog') f.context.brushPlacementOpeningRef.current = {};
    if (reason === 'stale-choice') f.route.setCurrentMapTileChoice({ ...f.context.currentMapTileChoiceRef.current, tilesetId: f.collection.id });
    if (reason === 'stale-draft') f.route.setCurrentMapTileDraft({ ...f.context.currentMapTileDraftRef.current, value: '0' });
    if (reason === 'stale-transform') f.route.setTileTransforms({ hFlip: false, vFlip: false, diagonal: false });
    if (reason === 'invalid-tile' || reason === 'sparse-gap') f.context.currentMapTileId = reason === 'sparse-gap' ? 1 : NaN;
    if (reason === 'no-tileset') f.context.currentMapTileTilesetId = undefined;
    if (reason === 'source-change') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { ...f.document.pixelAssets, [f.wide.id]: { ...f.wide, revision: 1 } } };
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined(); expect(f.lock).not.toHaveBeenCalled();
  });
  it('preserves a replacement registration after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindCurrentTilePlacementSource(native); f.button.ref(null); expect(f.context.currentTilePlacementButtonRef.current).toBe(native); route.openCurrentTilePlacement({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('uses the existing atlas-first fallback and ignores an unrelated scoped draft', () => { const f = fixture(); f.map.tilesetIds.reverse(); f.context.currentMapTileChoiceRef.current = undefined; f.context.currentMapTileDraftRef.current = { documentId: 'other', mapId: 'map', tilesetId: f.atlas.id, value: '0' }; expect(f.route.readCurrentTilePlacementPlan()).toMatchObject({ tilesetId: f.atlas.id, tileId: 1 }); });
  it('previews exact collection ID/GID and retains raw invalid/outside coordinates', () => { const f = fixture('collection'); f.open(); const dialog = f.dialog(), preview = dialog.preview('1, 2'); expect(text(preview)).toContain('local tile ID 3'); expect(text(preview)).toContain('image collection'); expect(text(preview)).toContain('0xa0000014'); expect(nodes(preview).find(node => node.type === 'rect')?.props).toMatchObject({ x: 1, y: 2 }); expect(dialog.validate('1.5,0')).toMatch(/whole X, Y/); expect(dialog.validate('-1,0')).toMatch(/outside/); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['orthogonal', 'isometric'] as const)('uses logical %s cells and negative infinite-map anchors', orientation => { const f = fixture(); f.map.orientation = orientation; f.map.infinite = true; const opening = f.open(); expect(f.dialog().validate('-16777216,16777216')).toBeUndefined(); expect(planTileStampPlacement(opening.stamp, parseTileStampAnchor('-2,-3')!, opening.map).changes).toEqual([{ x: -2, y: -3, gid: 0xa0000002 }]); });
  it.each(['tileset', 'draft', 'transform'] as const)('retires a transient local %s choice before React repaint', async choice => {
    const f = fixture(), opening = f.open(), epoch = f.context.currentTilePlacementConfigurationEpochRef.current;
    if (choice === 'tileset') { const old = f.context.currentMapTileChoiceRef.current; f.route.setCurrentMapTileChoice({ ...old, tilesetId: f.collection.id }); f.route.setCurrentMapTileChoice(old); }
    if (choice === 'draft') { const old = f.context.currentMapTileDraftRef.current; f.route.setCurrentMapTileDraft({ ...old, value: '0' }); f.route.setCurrentMapTileDraft(old); }
    if (choice === 'transform') { const old = f.context.tileTransformsRef.current; f.route.setTileTransforms({ ...old, hFlip: false }); f.route.setTileTransforms(old); }
    expect(f.context.currentTilePlacementConfigurationEpochRef.current).toBe(epoch + 2); await expect(f.route.paintCurrentTilePlacement(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled();
  });
  it('preserves equal local choices and setter functions', async () => { const f = fixture(), opening = f.open(); f.route.setCurrentMapTileChoice((old: any) => ({ ...old })); f.route.setCurrentMapTileDraft((old: any) => ({ ...old })); f.route.setTileTransforms((old: any) => ({ ...old })); expect(f.context.currentTilePlacementConfigurationEpochRef.current).toBe(0); await f.route.paintCurrentTilePlacement(opening, '1, 1'); expect(f.apply).toHaveBeenCalledOnce(); });
  it('retires a transient fallback palette tile change but keeps an explicit collection choice', async () => { const f = fixture(); f.context.currentMapTileDraftRef.current = undefined; const opening = f.open(); f.state.pixelIndex = 1; f.publish(); f.state.pixelIndex = 2; f.publish(); expect(opening.retired).toBe(true); await expect(f.route.paintCurrentTilePlacement(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); const exact = fixture('collection'), current = exact.open(); exact.state.pixelIndex = 1000; exact.publish(); expect(current.retired).toBe(false); await exact.route.paintCurrentTilePlacement(current, '1, 1'); expect(exact.apply).toHaveBeenCalledOnce(); });
  it.each(['tool-return', 'stamp-choice', 'revision', 'layer', 'protection', 'selection', 'unmount', 'replacement', 'close'] as const)('refuses %s confirmation before lock/edit', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'stamp'; f.publish(); }
    if (reason === 'stamp-choice') f.context.stampChoiceIntent.current += 2;
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'layer') f.state.selectedEntityId = 'other';
    if (reason === 'protection') f.layer.locked = true;
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'replacement') f.context.currentTilePlacementOpeningRef.current = {};
    if (reason === 'close') f.route.closeCurrentTilePlacement(opening);
    await expect(f.route.paintCurrentTilePlacement(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('cancels only its own opening and unsubscribes once', () => { const f = fixture(), old = f.open(); f.dialog().onClose(); expect(old.unsubscribe).toHaveBeenCalledOnce(); const current = f.open(); f.route.closeCurrentTilePlacement(old); expect(f.opening()).toBe(current); expect(f.apply).not.toHaveBeenCalled(); });
});

describe('Current tile confirmation and owned cleanup', () => {
  it.each(['atlas', 'collection'] as const)('submits one exact %s tile with captured document/layer revisions', async mode => { const f = fixture(mode), opening = f.open(); await f.dialog().onSubmit('1, 2'); expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'tile', assetId: 'map', x: 1, y: 2, width: 1, height: 1 } }); expect(f.apply).toHaveBeenCalledExactlyOnceWith(opening.action, 'Place Current tile', [{ kind: 'pixel.tilemap.set', mapId: 'map', layerId: 'layer', changes: [{ x: 1, y: 2, gid: opening.plan.rawGid }], expectedRevision: 3 }]); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-lock'); expect(f.opening()).toBeUndefined(); });
  it.each(['denied', 'denied-owned-id', 'transport', 'apply-false', 'apply-throw'] as const)('retains the draft after %s without replay', async reason => { const f = fixture(), opening = f.open(); if (reason === 'denied') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy' }); if (reason === 'denied-owned-id') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy', lockId: 'denied-id' }); if (reason === 'transport') f.lock.mockRejectedValue(new Error('Unknown lock outcome')); if (reason === 'apply-false') f.apply.mockResolvedValue(false); if (reason === 'apply-throw') f.apply.mockRejectedValue(new Error('Unknown apply outcome')); await expect(f.route.paintCurrentTilePlacement(opening, '1, 1')).rejects.toThrow(); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false); if (['denied', 'transport'].includes(reason)) expect(f.release).not.toHaveBeenCalled(); else expect(f.release).toHaveBeenCalledExactlyOnceWith(reason === 'denied-owned-id' ? 'denied-id' : 'owned-lock'); });
  it('holds pending through cleanup and releases a late cancelled lock', async () => { const f = fixture(), opening = f.open(); f.apply.mockResolvedValue(false); let release!: () => void; f.release.mockImplementation(() => new Promise<void>(resolve => { release = resolve; })); const paint = f.route.paintCurrentTilePlacement(opening, '1, 1'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(opening.pending).toBe(true); await f.route.paintCurrentTilePlacement(opening, '2, 2'); expect(f.lock).toHaveBeenCalledOnce(); release(); await expect(paint).rejects.toThrow(/not applied/); expect(opening.pending).toBe(false); const late = fixture(), old = late.open(); let resolve!: (value: any) => void; late.lock.mockImplementation(() => new Promise(yes => { resolve = yes; })); const pending = late.route.paintCurrentTilePlacement(old, '1, 1'); late.route.closeCurrentTilePlacement(old); resolve({ acquired: true, lockId: 'late-lock' }); await expect(pending).rejects.toThrow(/Reopen/); expect(late.apply).not.toHaveBeenCalled(); expect(late.release).toHaveBeenCalledExactlyOnceWith('late-lock'); });
  it('does not close a replacement after an older confirmation', async () => { const f = fixture(), old = f.open(); let resolve!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; })); const paint = f.route.paintCurrentTilePlacement(old, '1, 1'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(f.apply).toHaveBeenCalledOnce(); const current = { ...old, id: 'replacement' }; f.context.currentTilePlacementOpeningRef.current = current; resolve(true); await paint; expect(f.context.currentTilePlacementOpeningRef.current).toBe(current); expect(f.release).toHaveBeenCalledOnce(); });
  it('clears pending after uncertain release and refuses an accepted replay', async () => { const f = fixture(), opening = f.open(); f.release.mockRejectedValue(new Error('Release uncertain')); await expect(f.route.paintCurrentTilePlacement(opening, '1, 1')).rejects.toThrow(/Release uncertain/); expect(opening.pending).toBe(false); await expect(f.route.paintCurrentTilePlacement(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.apply).toHaveBeenCalledOnce(); });
  it.each(['atlas', 'collection'] as const)('hands exact %s GIDs to the in-memory core and restores the inverse', async mode => {
    const f = fixture(mode); writeTiles(f.layer.chunks!, [{ x: 1, y: 1, gid: 1 }, { x: 3, y: 3, gid: 2 }]); let applied!: ReturnType<typeof applyTransaction>;
    f.apply.mockImplementation(async (action: any, label: string, operations: CanvasOperation[]) => { const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: 'doc', expectedDocumentRevision: action.context.documentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; applied = applyTransaction(f.document, transaction); f.state.snapshot.activeDocument = applied.document; f.publish(); return true; });
    const opening = f.open(); await f.dialog().onSubmit('1, 1'); const placed = (applied.document as PixelDocument).pixelAssets.map; if (placed.type !== 'tilemap') throw new Error('Expected map'); expect(readTileAt(placed.layers.layer.chunks!, 1, 1)).toBe(opening.plan.rawGid); expect(readTileAt(placed.layers.layer.chunks!, 3, 3)).toBe(2);
    const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument, map = restored.pixelAssets.map; if (map.type !== 'tilemap') throw new Error('Expected restored map'); expect(readTileAt(map.layers.layer.chunks!, 1, 1)).toBe(1); expect(readTileAt(map.layers.layer.chunks!, 3, 3)).toBe(2); expect(f.opening()).toBeUndefined();
  });
});

describe('unchanged logical tile and pointer contracts', () => {
  it('keeps strict signed anchors and one-cell unsigned footprints', () => { expect(parseTileStampAnchor(' +002, -003 ')).toEqual({ x: 2, y: -3 }); expect(planTileStampPlacement({ id: 'single', name: 'Single', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, gid: 0xa0000014 }] }, { x: -2, y: -3 }, { width: 4, height: 4, infinite: true }).changes).toEqual([{ x: -2, y: -3, gid: 0xa0000014 }]); });
  it('keeps existing pointer Current tile and image-collection guarded dispatch', () => { expect(source).toContain("await applyGuarded('Place Current tile stamp', operations, pendingMapTilePlan.expectedDocumentRevision)"); expect(source).toContain('mapTileAuthoringPlansMatch(observed, current)'); });
  it('keeps the saved map stamp and sprite brush commands', () => { expect(source).toContain('title="Place saved map stamp"'); expect(source).toContain('onSubmit={(value) => paintPlacedBrush(brushPlacementOpen, value)}'); });
});
