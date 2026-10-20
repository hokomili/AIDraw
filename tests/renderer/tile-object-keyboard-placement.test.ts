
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
import { applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, encodeTiledGid, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { MAX_TILE_OBJECT_COORDINATE, planTileObjectCreation, requireTileObjectPlacementTileset } from '../../src/common/tile-object-authoring';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';

const source = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8');
const ast = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, ts.VariableStatement>();
let parser: ts.FunctionDeclaration | undefined, buttonNode: ts.JsxElement | undefined, dialogNode: ts.JsxSelfClosingElement | undefined, choiceEffect: string | undefined, cleanupEffect: string | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const entry of node.declarationList.declarations) if (ts.isIdentifier(entry.name)) declarations.set(entry.name.text, node);
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'parseTileObjectCoordinates') parser = node;
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindTileObjectPlacementSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('tileObjectPlacementOpen.id')) dialogNode = node;
  if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useLayoutEffect' && node.arguments[0]?.getText(ast).includes('opening.choice !== tileObjectPlacementChoice')) choiceEffect = node.arguments[0].getText(ast);
  if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('opening.retired = true; opening.unsubscribe?.()')) cleanupEffect = node.arguments[0].getText(ast);
  ts.forEachChild(node, visit);
}; visit(ast);
const evaluate = (body: string, context: object): any => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
function data(mode: 'atlas' | 'collection' = 'atlas') {
  const document = createPixelDocument('project', 'Tile object anchor'); document.id = 'doc'; document.revision = 7;
  const pixels = createPixelSprite('Atlas pixels', 8, 4), atlas = createPixelTileset('Atlas', pixels.id, 4, 4, 2, 1); atlas.firstGid = 1;
  const narrow = createPixelSprite('Narrow', 7, 13), wide = createPixelSprite('Wide', 19, 5), collection = createPixelTileset('Sparse collection', narrow.id, 19, 13, 1, 1);
  collection.spriteAssetId = undefined; collection.firstGid = 17; collection.columns = 2; collection.rows = 0;
  collection.tiles = { 0: { id: 0, sourceX: 0, sourceY: 0, imageAssetId: narrow.id, probability: 1, animation: [], collisions: [], properties: {} }, 3: { id: 3, sourceX: 0, sourceY: 0, imageAssetId: wide.id, probability: 1, animation: [], collisions: [], properties: {} } };
  const map = createPixelTilemap('Map'); map.id = 'map'; map.width = 4; map.height = 4; map.tilesetIds = [atlas.id, collection.id];
  const layer = map.layers[map.layerIds[0]]; layer.id = 'layer'; layer.type = 'object'; delete layer.chunks; layer.objects = [{ id: 'prior', type: 'rectangle', x: 2, y: 3, width: 4, height: 5, properties: { authored: true } }]; map.layers = { layer }; map.layerIds = ['layer'];
  document.pixelAssets = { [pixels.id]: pixels, [atlas.id]: atlas, [narrow.id]: narrow, [wide.id]: wide, [collection.id]: collection, map }; document.assetIds = Object.keys(document.pixelAssets); document.activeAssetId = 'map';
  const tileset = mode === 'atlas' ? atlas : collection, tileId = mode === 'atlas' ? 1 : 3, transforms = { hFlip: true, vFlip: false, diagonal: true };
  return { document, map, layer, atlas, collection, narrow, wide, tileset, tileId, transforms };
}
function fixture(mode: 'atlas' | 'collection' = 'atlas') {
  const names = ['tileObjectPlacementSourceLease', 'bindTileObjectPlacementSource', 'tileObjectPlacementCurrent', 'closeTileObjectPlacement', 'openTileObjectPlacement', 'tileObjectPlacementError', 'previewTileObjectPlacement', 'placeTileObjectAtCoordinates'];
  for (const name of names) expect(declarations.has(name), 'actual PixelCanvas ' + name).toBe(true);
  expect(parser, 'actual decimal map-pixel parser').toBeDefined(); expect(buttonNode, 'native tile object coordinate command').toBeDefined(); expect(dialogNode, 'shared tile object EntryDialog').toBeDefined(); expect(choiceEffect, 'actual local choice retirement effect').toBeDefined(); expect(cleanupEffect, 'actual unmount cleanup').toBeDefined();
  const f = data(mode), { document, map, layer, tileset, tileId, transforms } = f;
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'tile-object', selectedEntityId: 'layer', selectedEntityIds: ['layer'], pixelIndex: 2 };
  const listeners = new Set<() => void>(), publish = () => listeners.forEach(fn => fn()), store: any = { getState: () => state, subscribe: (fn: () => void) => { listeners.add(fn); return vi.fn(() => listeners.delete(fn)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === 'map', retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0, serial = 0; const selection: { x: number; y: number }[] = [], selectionRef = { current: selection }, choice = JSON.stringify([{ documentId: 'doc', mapId: 'map', tilesetId: tileset.id }, { documentId: 'doc', mapId: 'map', tilesetId: tileset.id, value: String(tileId) }]);
  const context: any = {
    React: { createElement, Fragment }, document, tilemap: map, tool: 'tile-object', selectedEntityId: 'layer', tileObjectTileset: tileset, tileObjectPlacementTileId: tileId, activeTileTransforms: transforms, activeObjectLayerEntry: { layer }, tileObjectPlacementChoice: choice,
    tileObjectPlacementSourceRef: { current: undefined }, tileObjectPlacementButtonRef: { current: null }, tileObjectPlacementOpeningRef: { current: undefined }, currentTilePlacementConfigurationEpochRef: { current: 0 }, mountedRef: { current: true },
    MAX_TILE_OBJECT_COORDINATE, planTileObjectCreation: vi.fn(planTileObjectCreation), requireTileObjectPlacementTileset, mapObjectLayerWriteError, pixelGestureContextMatches, frameActions, useEditorStore: store, notify: vi.fn(), createId: vi.fn(() => 'object-' + serial++),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: undefined, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch++; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: 'map', assetId: 'map', frameId: undefined, entityId: 'layer', tool: 'tile-object' }, selection, epoch }; }),
    selectionActionCurrent: (action: any, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }, committed),
    setTileObjectPlacementOpen: vi.fn((next: any) => { opening = next; context.tileObjectPlacementOpeningRef.current = next; }),
    setSelectedEntity: vi.fn(), setRightPanel: vi.fn(), setTool: vi.fn(),
    applySelectionAction: vi.fn(async () => { state.snapshot.activeDocument = { ...document, revision: 8, pixelAssets: { ...document.pixelAssets, map: { ...map, revision: map.revision + 1 } } }; publish(); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const program = parser!.getText(ast) + '\n' + names.map(name => declarations.get(name)!.getText(ast)).join('\n') + '\n({bindTileObjectPlacementSource,openTileObjectPlacement,tileObjectPlacementCurrent,closeTileObjectPlacement,tileObjectPlacementError,previewTileObjectPlacement,placeTileObjectAtCoordinates,parseTileObjectCoordinates});';
  const route = evaluate(program, context), native = { isConnected: true };
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, tileObjectPlacementOpen: opening }).props; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, tileObjectPlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  const changeLocalChoice = (next: string) => evaluate('(' + choiceEffect + ')()', { ...context, tileObjectPlacementChoice: next });
  return { ...f, state, context, route, button, native, open, dialog, opening: () => opening, publish, selectionRef, changeLocalChoice, choice, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, apply: context.applySelectionAction, replaceRoute: () => evaluate(program, { ...context }), cleanup: () => evaluate('(' + cleanupEffect + ')()()', context), detach: () => frameActions.detach() };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }

describe('tile object keyboard placement source routes', () => {
  it.each(['atlas', 'collection'] as const)('captures the exact %s tile and exposes the decimal anchor field without a write', mode => {
    const f = fixture(mode), before = JSON.stringify(f.document), opening = f.open(), dialog = f.dialog();
    expect(f.button.type).toBe('button'); expect(text(f.button.children)).toBe('Place tile object at coordinates');
    expect(dialog).toMatchObject({ title: 'Place tile object at coordinates', label: 'Anchor X, Y (map pixels)', initialValue: '0, 0', maxLength: 96, submitLabel: 'Place tile object', returnFocusRef: f.context.tileObjectPlacementButtonRef });
    expect(opening.plan.object).toMatchObject({ gid: encodeTiledGid(f.tileset.firstGid + f.tileId, f.transforms), x: 0, y: 0, width: mode === 'atlas' ? 4 : 19, height: mode === 'atlas' ? 4 : 5 });
    expect(JSON.stringify(f.document)).toBe(before); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['orthogonal', 'isometric'] as const)('previews a fractional negative local anchor on %s without cloning per keystroke', orientation => {
    const f = fixture('collection'); f.map.orientation = orientation; f.map.infinite = orientation === 'isometric'; const opening = f.open(), dialog = f.dialog(), before = JSON.stringify(f.document);
    expect(dialog.validate(' -12.5, +.25 ')).toBeUndefined(); expect(text(dialog.preview('-12.5, +.25'))).toContain('map-pixel anchor -12.5, 0.25');
    expect(text(dialog.preview('1.5, 2.5'))).toContain('19 × 5 pixels'); expect(f.context.planTileObjectCreation).toHaveBeenCalledOnce(); expect(opening.request.point).toEqual({ x: 0, y: 0 }); expect(JSON.stringify(f.document)).toBe(before);
  });
  it.each(['', '1', '1, 2, 3', 'NaN, 2', 'Infinity, 0', '0x10, 2', '1e3, 2', '16777216.01, 0', '0, -16777217', '1'.repeat(97) + ', 0'])('rejects malformed or unbounded anchor %s before a lock', async value => {
    const f = fixture(); f.open(); expect(f.dialog().validate(value)).toMatch(/Enter decimal/); await expect(f.dialog().onSubmit(value)).rejects.toThrow(/Enter decimal/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('normalizes signed zero and keeps exact coordinate limits', () => { const f = fixture(); f.open(); expect(f.route.parseTileObjectCoordinates('-0, +0.0')).toEqual({ x: 0, y: 0 }); expect(f.dialog().validate('+16777216, -16777216')).toBeUndefined(); });
  it.each(['handled', 'detached', 'foreign', 'old-render', 'wrong-tool', 'protected-layer'] as const)('refuses %s opening at its native source boundary', reason => {
    const f = fixture(); let event: any = { currentTarget: f.native, defaultPrevented: false };
    if (reason === 'handled') event.defaultPrevented = true;
    if (reason === 'detached') f.native.isConnected = false;
    if (reason === 'foreign') event = { currentTarget: { isConnected: true }, defaultPrevented: false };
    if (reason === 'old-render') f.replaceRoute().bindTileObjectPlacementSource(f.native);
    if (reason === 'wrong-tool') { f.state.selectedTool = 'select'; f.publish(); }
    if (reason === 'protected-layer') f.layer.locked = true;
    f.button.onClick(event); expect(f.opening()).toBeUndefined(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('preserves a newer native registration when the older render cleans up', () => { const f = fixture(), newer = f.replaceRoute(); newer.bindTileObjectPlacementSource(f.native); f.route.bindTileObjectPlacementSource(null); expect(f.context.tileObjectPlacementButtonRef.current).toBe(f.native); newer.openTileObjectPlacement({ currentTarget: f.native, defaultPrevented: false }); expect(f.opening()).toBeDefined(); });
  it.each(['map-revision', 'doc-revision', 'tileset-revision', 'layer', 'tool-return', 'selection', 'unmount'] as const)('refuses %s confirmation before lock/edit', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'map-revision') f.map.revision++;
    if (reason === 'doc-revision') f.document.revision++;
    if (reason === 'tileset-revision') f.tileset.revision++;
    if (reason === 'layer') { f.state.selectedEntityId = 'other'; f.publish(); }
    if (reason === 'tool-return') { f.state.selectedTool = 'select'; f.publish(); f.state.selectedTool = 'tile-object'; f.publish(); }
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'unmount') f.context.mountedRef.current = false;
    await expect(f.route.placeTileObjectAtCoordinates(opening, '1.25, 2.5')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['local-choice-return', 'transform-return', 'pixel-choice-return'] as const)('retires %s even after returning to the captured value', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'local-choice-return') { f.changeLocalChoice('new-choice'); f.changeLocalChoice(f.choice); }
    if (reason === 'transform-return') f.context.currentTilePlacementConfigurationEpochRef.current += 2;
    if (reason === 'pixel-choice-return') { f.state.pixelIndex = 3; f.publish(); f.state.pixelIndex = 2; f.publish(); }
    await expect(f.route.placeTileObjectAtCoordinates(opening, '1, 2')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled();
  });
  it('keeps a refused lock draft retryable without editing or selection follow-up', async () => {
    const f = fixture(), opening = f.open(); f.lock.mockResolvedValueOnce({ acquired: false, reason: 'busy' }); await expect(f.dialog().onSubmit('2, 3')).rejects.toThrow('busy'); expect(opening.pending).toBe(false); expect(f.opening()).toBe(opening); expect(f.apply).not.toHaveBeenCalled(); expect(f.context.setSelectedEntity).not.toHaveBeenCalled();
  });
  it.each(['cancel', 'replacement', 'protected-layer'] as const)('releases a late acquired lock after %s without submitting', async reason => {
    const f = fixture(), opening = f.open(), wait = deferred<{ acquired: boolean; lockId: string }>(); f.lock.mockReturnValueOnce(wait.promise); const pending = f.dialog().onSubmit('2, 3');
    if (reason === 'cancel') f.route.closeTileObjectPlacement(opening);
    if (reason === 'replacement') { f.route.closeTileObjectPlacement(opening); f.open(); }
    if (reason === 'protected-layer') f.layer.locked = true;
    wait.resolve({ acquired: true, lockId: 'late' }); await expect(pending).rejects.toThrow(/Reopen/); expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('late'); expect(opening.pending).toBe(false); if (reason === 'replacement') expect(f.opening()).not.toBe(opening);
  });
  it('blocks duplicate submission while the first lock is pending', async () => {
    const f = fixture(), opening = f.open(), wait = deferred<{ acquired: boolean; lockId: string }>(); f.lock.mockReturnValueOnce(wait.promise); const pending = f.dialog().onSubmit('2, 3'); await f.route.placeTileObjectAtCoordinates(opening, '9, 9'); expect(f.lock).toHaveBeenCalledOnce(); wait.resolve({ acquired: true, lockId: 'once' }); await pending; expect(f.apply).toHaveBeenCalledOnce(); expect(f.release).toHaveBeenCalledExactlyOnceWith('once');
  });
  it('does not close a replacement opening when an old apply finishes', async () => {
    const f = fixture(), opening = f.open(), wait = deferred<boolean>(), dispatched = deferred<void>(); f.apply.mockImplementationOnce(() => { dispatched.resolve(); return wait.promise; }); const pending = f.dialog().onSubmit('2, 3'); await dispatched.promise; f.route.closeTileObjectPlacement(opening); const replacement = f.open(); wait.resolve(true); await pending; expect(f.opening()).toBe(replacement); expect(f.context.setSelectedEntity).not.toHaveBeenCalled(); expect(f.context.setTool).not.toHaveBeenCalled();
  });
  it('unsubscribes and retires the opening through actual unmount cleanup', () => { const f = fixture(), opening = f.open(); f.cleanup(); expect(opening.retired).toBe(true); expect(opening.unsubscribe).toHaveBeenCalledOnce(); });
  it.each(['atlas', 'collection'] as const)('hands exact fractional %s artwork to the real reducer and preserves sibling order through inverse', async mode => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-05T11:00:00.000Z')); try {
    const f = fixture(mode); f.map.orientation = mode === 'collection' ? 'isometric' : 'orthogonal'; f.map.infinite = mode === 'collection'; const before = structuredClone(f.document), opening = f.open(); let applied!: ReturnType<typeof applyTransaction>;
    f.apply.mockImplementation(async (action: any, label: string, operations: CanvasOperation[]) => {
      const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: 'doc', expectedDocumentRevision: action.context.documentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations };
      applied = applyTransaction(f.document, transaction); f.state.snapshot.activeDocument = applied.document; f.publish(); return true;
    });
    await f.dialog().onSubmit('-12.5, .25'); const next = (applied.document as PixelDocument).pixelAssets.map; if (next.type !== 'tilemap') throw new Error('Expected map');
    const created = next.layers.layer.objects![1]; expect(created).toEqual({ ...opening.plan.object, x: -12.5, y: .25 }); expect(next.layers.layer.objects![0]).toEqual(f.layer.objects![0]);
    expect(f.apply.mock.calls[0][2][0].kind).toBe(mode === 'atlas' ? 'pixel.tilemap.objects.replace' : 'pixel.asset.replace'); expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', objectIds: ['map', f.tileset.id] });
    expect(f.context.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(created.id); expect(f.context.setTool).toHaveBeenCalledExactlyOnceWith('select'); expect(f.opening()).toBeUndefined(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
    const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument; expect(restored.pixelAssets.map).toEqual({ ...before.pixelAssets.map, revision: mode === 'atlas' ? 2 : 1, updatedAt: applied.inverse.createdAt }); for (const id of before.assetIds.filter(id => id !== 'map')) expect(restored.pixelAssets[id]).toEqual(before.pixelAssets[id]);
    } finally { vi.useRealTimers(); }
  });
});

describe('unchanged tile-object creation controls', () => {
  it('retains fractional outside-map anchors and default atlas dimensions in the shared planner', () => { const f = data(), plan = planTileObjectCreation(f.document, { mapId: 'map', layerId: 'layer', tilesetId: f.tileset.id, tileId: f.tileId, transforms: f.transforms, point: { x: -4.5, y: 16777216 }, objectId: 'next' }); expect(plan.object).toMatchObject({ x: -4.5, y: 16777216, width: 4, height: 4 }); expect(plan.operation.kind).toBe('pixel.tilemap.objects.replace'); });
  it('retains sparse collection gap refusal and source-sized creation', () => { const f = data('collection'), request = { mapId: 'map', layerId: 'layer', tilesetId: f.tileset.id, tileId: 3, transforms: f.transforms, point: { x: 0, y: 0 }, objectId: 'next' }; expect(planTileObjectCreation(f.document, request).object).toMatchObject({ width: 19, height: 5 }); expect(() => planTileObjectCreation(f.document, { ...request, tileId: 2 })).toThrow(/sparse gap/); });
  it('retains the pointer coordinate conversion and guarded commit route', () => { expect(source).toContain('const point = clientPointToTilemapObjectAnchor(event.clientX, event.clientY, bounds, size, view, {'); expect(source).toContain("await applyGuarded('Place tile object', operations, plan.expectedDocumentRevision ?? action.context.documentRevision)"); });
});
