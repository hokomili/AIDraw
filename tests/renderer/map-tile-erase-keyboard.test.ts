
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
import { applyTransaction, createId, createPixelDocument, createPixelTilemap, HUMAN_ACTOR, nowIso, readTileAt, writeTiles, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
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
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindCurrentTilePlacementSource') && node.getText(ast).includes('Erase tile at coordinates')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('currentTilePlacementOpen.id')) dialogNode = node;
  ts.forEachChild(node, visit);
}; visit(ast);
const evaluate = (body: string, context: object) => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];

function fixture() {
  expect(buttonNode, 'native single-tile erase command').toBeDefined();
  const document = createPixelDocument('project', 'Typed tile erase'), map = createPixelTilemap('Map'); document.id = 'doc'; document.revision = 7; map.id = 'map'; map.width = 4; map.height = 4; map.tilesetIds = [];
  const layer = map.layers[map.layerIds[0]]; layer.id = 'layer'; layer.revision = 3; map.layers = { layer }; map.layerIds = ['layer']; document.pixelAssets = { map }; document.assetIds = ['map']; document.activeAssetId = 'map';
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'eraser', selectedEntityId: 'layer', selectedEntityIds: ['layer'], pixelIndex: 200, brushSize: 7 };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === 'map', retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0; const selection: { x: number; y: number }[] = [], selectionRef = { current: selection };
  const context: any = {
    React: { createElement, Fragment }, structuredClone, document, tilemap: map, tool: 'eraser', activeTileStamp: { id: 'saved' }, selectedEntityId: 'layer', activeTileLayerEntry: resolveWritableMapTileLayer(map, 'layer'),
    mountedRef: { current: true }, frameActions, stampChoiceIntent: { current: 0 }, currentTilePlacementConfigurationEpochRef: { current: 0 }, currentTilePlacementOpeningRef: { current: undefined }, currentTilePlacementButtonRef: { current: null }, currentTilePlacementSourceRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, brushPlacementOpeningRef: { current: undefined },
    parseTileStampAnchor, planTileStampPlacement, pixelGestureContextMatches, pixelSelectionBounds, resolveWritableMapTileLayer, useEditorStore: store, notify: vi.fn(), createId: vi.fn(() => 'opening'), setStampCaptureOpen: vi.fn(), setStampLibraryOpen: vi.fn(),
    observeMapTileGesturePlan: vi.fn(() => { throw new Error('No tileset plan should be read for erasure'); }), readCurrentTilePlacementPlan: vi.fn(() => { throw new Error('No Current tile dependency'); }),
    setCurrentTilePlacementOpen: vi.fn((value: any) => { opening = value; context.currentTilePlacementOpeningRef.current = value; }),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: undefined, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: 'map', assetId: 'map', frameId: undefined, entityId: 'layer', tool: 'eraser' }, selection, epoch }; }),
    selectionActionCurrent: (action: any, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }, committed),
    applySelectionAction: vi.fn(async () => { const current = state.snapshot.activeDocument; state.snapshot.activeDocument = { ...current, revision: 8, pixelAssets: { map: { ...current.pixelAssets.map, revision: 1, layers: { layer: { ...current.pixelAssets.map.layers.layer, revision: 4 } } } } }; publish(); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned-lock' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const names = ['currentTilePlacementSourceLease', 'bindCurrentTilePlacementSource', 'currentTilePlacementCurrent', 'closeCurrentTilePlacement', 'openCurrentTilePlacement', 'currentTilePlacementError', 'previewCurrentTilePlacement', 'paintCurrentTilePlacement', 'previewTileStampPlacement'];
  const program = names.map(name => { expect(declarations.has(name), `actual PixelCanvas ${name}`).toBe(true); return declarations.get(name)!.getText(ast); }).join('\n') + '\n({bindCurrentTilePlacementSource,currentTilePlacementCurrent,closeCurrentTilePlacement,openCurrentTilePlacement,currentTilePlacementError,previewCurrentTilePlacement,paintCurrentTilePlacement});'; const route = evaluate(program, context);
  expect(dialogNode, 'shared map coordinate EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, currentTilePlacementOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, currentTilePlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, map, layer, state, context, route, button, native, open, dialog, publish, selectionRef, opening: () => opening, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, apply: context.applySelectionAction, replaceRoute: () => evaluate(program, { ...context }), detach: () => frameActions.detach() };
}

describe('single map tile erasure from the keyboard', () => {
  it('opens without tilesets, palette or saved-stamp dependencies and without editing', () => { const f = fixture(), opening = f.open(), dialog = f.dialog(); expect(text(f.button.children)).toBe('Erase tile at coordinates'); expect(f.button.type).toBe('button'); expect(dialog).toMatchObject({ title: 'Erase tile at coordinates', label: 'Coordinate (X, Y)', initialValue: '0, 0', submitLabel: 'Erase tile', maxLength: 48, returnFocusRef: f.context.currentTilePlacementButtonRef }); expect(opening).toMatchObject({ erase: true, layerId: 'layer', layerRevision: 3 }); expect(opening.plan).toBeUndefined(); expect(opening.stamp.cells).toEqual([{ x: 0, y: 0, gid: 0 }]); expect(f.context.observeMapTileGesturePlan).not.toHaveBeenCalled(); expect(f.context.readCurrentTilePlacementPlan).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['handled', 'detached', 'foreign', 'older-render', 'null', 'unmount', 'scope', 'revision', 'stale-map', 'layer', 'readonly', 'hidden', 'already-open', 'stamp-dialog', 'brush-dialog'] as const)('refuses %s opening before an action/lock', reason => {
    const f = fixture(); let native = f.native;
    if (reason === 'detached') native.isConnected = false;
    if (reason === 'foreign') native = { isConnected: true };
    if (reason === 'older-render') f.replaceRoute().bindCurrentTilePlacementSource(native);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'stale-map') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { map: { ...f.map } } };
    if (reason === 'layer') f.state.selectedEntityId = 'other';
    if (reason === 'readonly') f.layer.locked = true;
    if (reason === 'hidden') f.layer.visible = false;
    if (reason === 'already-open') f.context.currentTilePlacementOpeningRef.current = {};
    if (reason === 'stamp-dialog') f.context.tileStampPlacementOpeningRef.current = {};
    if (reason === 'brush-dialog') f.context.brushPlacementOpeningRef.current = {};
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined();
  });
  it('preserves a renewed registration after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindCurrentTilePlacementSource(native); f.button.ref(null); expect(f.context.currentTilePlacementButtonRef.current).toBe(native); route.openCurrentTilePlacement({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('previews one empty-cell marker and retains invalid/outside coordinates', () => { const f = fixture(); f.open(); const dialog = f.dialog(), preview = dialog.preview('1, 2'); expect(text(preview)).toContain('One addressed tile will be cleared'); expect(text(preview)).toContain('GID 0 (empty)'); expect(nodes(preview).filter(node => node.type === 'rect')).toHaveLength(1); expect(nodes(preview).find(node => node.type === 'rect')?.props).toMatchObject({ x: 1, y: 2 }); expect(dialog.validate('1.5,2')).toMatch(/whole X, Y/); expect(dialog.validate('-1,2')).toMatch(/outside/); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['orthogonal', 'isometric'] as const)('uses logical %s coordinates and allows negative infinite cells', orientation => { const f = fixture(); f.map.orientation = orientation; f.map.infinite = true; const opening = f.open(); expect(f.dialog().validate('-16777216,16777216')).toBeUndefined(); expect(planTileStampPlacement(opening.stamp, { x: -2, y: -3 }, opening.map).changes).toEqual([{ x: -2, y: -3, gid: 0 }]); });
  it('keeps erasure independent of transient Current tile, palette and brush choices', async () => { const f = fixture(), opening = f.open(); f.context.currentTilePlacementConfigurationEpochRef.current += 4; f.context.stampChoiceIntent.current += 2; f.state.pixelIndex = NaN; f.state.brushSize = 500; f.publish(); expect(opening.retired).toBe(false); await f.dialog().onSubmit('1, 2'); expect(f.context.observeMapTileGesturePlan).not.toHaveBeenCalled(); expect(f.context.readCurrentTilePlacementPlan).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledOnce(); });
  it.each(['tool-return', 'revision', 'layer', 'protection', 'selection', 'unmount', 'replacement', 'close'] as const)('refuses %s confirmation before lock/edit', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'eraser'; f.publish(); }
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'layer') f.state.selectedEntityId = 'other';
    if (reason === 'protection') f.layer.locked = true;
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'replacement') f.context.currentTilePlacementOpeningRef.current = {};
    if (reason === 'close') f.dialog().onClose();
    await expect(f.route.paintCurrentTilePlacement(opening, '1, 2')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
});

describe('captured map erasure and cleanup', () => {
  it('dispatches exactly one GID-zero tile edit with the captured revisions', async () => { const f = fixture(), opening = f.open(); await f.dialog().onSubmit('1, 2'); expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'tile', assetId: 'map', x: 1, y: 2, width: 1, height: 1 } }); expect(f.apply).toHaveBeenCalledExactlyOnceWith(opening.action, 'Erase tile at coordinates', [{ kind: 'pixel.tilemap.set', mapId: 'map', layerId: 'layer', changes: [{ x: 1, y: 2, gid: 0 }], expectedRevision: 3 }]); expect(f.opening()).toBeUndefined(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-lock'); });
  it.each(['denied', 'denied-owned-id', 'transport', 'apply-false', 'apply-throw'] as const)('retains the draft after %s without replay', async reason => { const f = fixture(), opening = f.open(); if (reason === 'denied') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy' }); if (reason === 'denied-owned-id') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy', lockId: 'denied-id' }); if (reason === 'transport') f.lock.mockRejectedValue(new Error('Unknown lock outcome')); if (reason === 'apply-false') f.apply.mockResolvedValue(false); if (reason === 'apply-throw') f.apply.mockRejectedValue(new Error('Unknown apply outcome')); await expect(f.route.paintCurrentTilePlacement(opening, '1, 2')).rejects.toThrow(); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false); if (['denied', 'transport'].includes(reason)) expect(f.release).not.toHaveBeenCalled(); else expect(f.release).toHaveBeenCalledExactlyOnceWith(reason === 'denied-owned-id' ? 'denied-id' : 'owned-lock'); });
  it('holds pending through cleanup and releases a late cancelled lock', async () => { const f = fixture(), opening = f.open(); f.apply.mockResolvedValue(false); let release!: () => void; f.release.mockImplementation(() => new Promise<void>(resolve => { release = resolve; })); const erase = f.route.paintCurrentTilePlacement(opening, '1, 2'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(opening.pending).toBe(true); await f.route.paintCurrentTilePlacement(opening, '2, 2'); expect(f.lock).toHaveBeenCalledOnce(); release(); await expect(erase).rejects.toThrow(/not erased/); expect(opening.pending).toBe(false); const late = fixture(), old = late.open(); let resolve!: (value: any) => void; late.lock.mockImplementation(() => new Promise(yes => { resolve = yes; })); const pending = late.route.paintCurrentTilePlacement(old, '1, 2'); late.dialog().onClose(); resolve({ acquired: true, lockId: 'late-lock' }); await expect(pending).rejects.toThrow(/Reopen/); expect(late.apply).not.toHaveBeenCalled(); expect(late.release).toHaveBeenCalledExactlyOnceWith('late-lock'); });
  it('clears pending after uncertain release and refuses accepted replay', async () => { const f = fixture(), opening = f.open(); f.release.mockRejectedValue(new Error('Release uncertain')); await expect(f.route.paintCurrentTilePlacement(opening, '1, 2')).rejects.toThrow(/Release uncertain/); expect(opening.pending).toBe(false); await expect(f.route.paintCurrentTilePlacement(opening, '1, 2')).rejects.toThrow(/Reopen/); expect(f.apply).toHaveBeenCalledOnce(); });
  it('does not close a replacement after an older reply', async () => { const f = fixture(), old = f.open(); let resolve!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; })); const pending = f.route.paintCurrentTilePlacement(old, '1, 2'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(f.apply).toHaveBeenCalledOnce(); const current = { ...old, id: 'replacement' }; f.context.currentTilePlacementOpeningRef.current = current; resolve(true); await pending; expect(f.context.currentTilePlacementOpeningRef.current).toBe(current); expect(f.release).toHaveBeenCalledOnce(); });
  it.each([false, true])('clears one populated finite/infinite=%s cell and exactly restores its inverse', async infinite => {
    const f = fixture(); f.map.infinite = infinite; const point = infinite ? { x: -2, y: -3 } : { x: 1, y: 2 }; writeTiles(f.layer.chunks!, [{ ...point, gid: 37 }, { x: 3, y: 3, gid: 7 }]); let applied!: ReturnType<typeof applyTransaction>;
    f.apply.mockImplementation(async (action: any, label: string, operations: CanvasOperation[]) => { const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: 'doc', expectedDocumentRevision: action.context.documentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; applied = applyTransaction(f.document, transaction); f.state.snapshot.activeDocument = applied.document; f.publish(); return true; });
    f.open(); await f.dialog().onSubmit(`${point.x}, ${point.y}`); const placed = (applied.document as PixelDocument).pixelAssets.map; if (placed.type !== 'tilemap') throw new Error('Expected map'); expect(readTileAt(placed.layers.layer.chunks!, point.x, point.y)).toBe(0); expect(readTileAt(placed.layers.layer.chunks!, 3, 3)).toBe(7); const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument, map = restored.pixelAssets.map; if (map.type !== 'tilemap') throw new Error('Expected restored map'); expect(readTileAt(map.layers.layer.chunks!, point.x, point.y)).toBe(37); expect(readTileAt(map.layers.layer.chunks!, 3, 3)).toBe(7); expect(f.opening()).toBeUndefined();
  });
});

describe('unchanged tile erasure kernels', () => {
  it('retains strict signed logical coordinate parsing', () => { expect(parseTileStampAnchor(' +002, -003 ')).toEqual({ x: 2, y: -3 }); expect(parseTileStampAnchor('1.5,0')).toBeUndefined(); });
  it('retains one-cell finite clipping of a GID-zero stamp', () => { expect(planTileStampPlacement({ id: 'erase', name: 'Erase', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, gid: 0 }] }, { x: -1, y: 0 }, { width: 4, height: 4, infinite: false })).toEqual({ changes: [], dropped: 1 }); });
  it('keeps pointer map erasure and the Current tile command', () => { expect(source).toContain("gid: tool === 'eraser'"); expect(source).toContain('>Place Current tile</button>'); });
});
