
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
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { createElement, Fragment, type ReactElement } from 'react';
import { CanvasOperationSchema, applyTransaction, createId, createPixelDocument, createPixelTilemap, HUMAN_ACTOR, nowIso, placeTileStamp, readTileAt, writeTiles, type CanvasOperation, type CanvasTransaction, type PixelDocument, type TileStamp } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { resolveWritableMapTileLayer } from '../../src/renderer/canvas/map-layer-target';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';

const helperPath = 'src/common/tile-stamp-placement.ts';
const canvasSource = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8');
const ast = ts.createSourceFile('PixelCanvas.tsx', canvasSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, ts.VariableStatement>();
let buttonNode: ts.JsxElement | undefined, dialogNode: ts.JsxSelfClosingElement | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const entry of node.declarationList.declarations) if (ts.isIdentifier(entry.name)) declarations.set(entry.name.text, node);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindTileStampPlacementSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('tileStampPlacementOpen.id')) dialogNode = node;
  ts.forEachChild(node, visit);
}; visit(ast);
const evaluate = (source: string, context: object) => runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
const stamp = (): TileStamp => ({ id: 'saved', name: 'Exact slope', width: 2, height: 1, anchorX: 1, anchorY: 0, cells: [{ x: 0, y: 0, gid: 0xa0000001 }, { x: 1, y: 0, gid: 0 }] });
type Geometry = { parseTileStampAnchor: typeof parsePixelStampAnchor; planTileStampPlacement(value: TileStamp, anchor: { x: number; y: number }, map: { width: number; height: number; infinite: boolean }): ReturnType<typeof placeTileStamp> };
function geometry(): Geometry {
  expect(existsSync(helperPath), 'private typed map stamp helper').toBe(true);
  const exports = {};
  const require = (name: string) => name === '@aidraw/core' ? { CanvasOperationSchema, placeTileStamp } : { parsePixelStampAnchor };
  runInNewContext(ts.transpileModule(readFileSync(helperPath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, require });
  return exports as Geometry;
}
function fixture() {
  const api = geometry(), document = createPixelDocument('project', 'Map stamp placement'), map = createPixelTilemap('Map');
  document.id = 'doc'; document.revision = 7; map.id = 'map'; map.width = 4; map.height = 4;
  const layer = map.layers[map.layerIds[0]]; layer.id = 'layer'; layer.revision = 3; map.layers = { layer }; map.layerIds = ['layer'];
  document.pixelAssets[map.id] = map; document.assetIds.push(map.id); document.activeAssetId = map.id;
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'stamp', selectedEntityId: layer.id, selectedEntityIds: [layer.id] };
  const listeners = new Set<() => void>(), publish = () => listeners.forEach(listener => listener());
  const store: any = { getState: () => state, subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === 'map', retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  const selection: { x: number; y: number }[] = [], selectionRef = { current: selection }; let epoch = 0, opening: any;
  const context: any = {
    ...api, React: { createElement, Fragment }, structuredClone,
    document, tilemap: map, activeTileStamp: stamp(), activeTileLayerEntry: resolveWritableMapTileLayer(map, layer.id), selectedEntityId: layer.id, tool: 'stamp',
    tileStampPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementButtonRef: { current: null }, tileStampPlacementSourceRef: { current: undefined }, mountedRef: { current: true }, stampChoiceIntent: { current: 0 },
    setTileStampPlacementOpen: vi.fn((value: any) => { opening = value; context.tileStampPlacementOpeningRef.current = value; }), setStampCaptureOpen: vi.fn(), setStampLibraryOpen: vi.fn(), createId: vi.fn(() => 'opening'),
    pixelGestureContextMatches, pixelSelectionBounds, resolveWritableMapTileLayer, frameActions, useEditorStore: store,
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: undefined, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: document.id, documentRevision: document.revision, activeAssetId: 'map', assetId: 'map', frameId: undefined, entityId: layer.id, tool: 'stamp' }, selection, epoch }; }),
    selectionActionCurrent: (action: any, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }, committed),
    applySelectionAction: vi.fn(async () => { const current = state.snapshot.activeDocument; state.snapshot.activeDocument = { ...current, revision: 8, pixelAssets: { ...current.pixelAssets, map: { ...current.pixelAssets.map, revision: 1, layers: { layer: { ...current.pixelAssets.map.layers.layer, revision: 4 } } } } }; publish(); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned-lock' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const names = ['tileStampPlacementSourceLease', 'bindTileStampPlacementSource', 'tileStampPlacementCurrent', 'closeTileStampPlacement', 'openTileStampPlacement', 'tileStampPlacementError', 'previewTileStampPlacement', 'paintPlacedTileStamp'];
  const source = names.map(name => { expect(declarations.has(name), `actual PixelCanvas ${name}`).toBe(true); return declarations.get(name)!.getText(ast); }).join('\n') + '\n({bindTileStampPlacementSource,tileStampPlacementCurrent,closeTileStampPlacement,openTileStampPlacement,tileStampPlacementError,previewTileStampPlacement,paintPlacedTileStamp});';
  const route = evaluate(source, context);
  expect(buttonNode, 'native saved-map-stamp command').toBeDefined(); expect(dialogNode, 'shared EntryDialog map wiring').toBeDefined();
  const renderButton = () => evaluate(buttonNode!.getText(ast), { ...context, ...route, tileStampPlacementOpen: opening }).props;
  const button = renderButton(), native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, tileStampPlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, map, layer, state, context, route, button, native, open, dialog, renderButton, opening: () => opening, publish, selectionRef, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, apply: context.applySelectionAction,
    replaceRoute: () => evaluate(source, { ...context }), departAndReturn: () => { state.selectedTool = 'brush'; publish(); state.selectedTool = 'stamp'; publish(); }, detach: () => frameActions.detach() };
}

describe('typed saved map stamp geometry', () => {
  it.each([['0,0', 0, 0], [' +002, -003 ', 2, -3], ['-16777216,16777216', -16777216, 16777216]] as const)('accepts whole logical tile anchors %s', (raw, x, y) => { expect(geometry().parseTileStampAnchor(raw)).toEqual({ x, y }); });
  it.each(['', '1', '1x2', '1.5,0', '1e2,0', 'NaN,0', 'Infinity,0', '16777217,0', '0,-16777217'])('rejects raw anchor %j without a clamp', raw => { expect(geometry().parseTileStampAnchor(raw)).toBeUndefined(); });
  it('preserves unsigned transformed GIDs, empty cells and the saved anchor', () => {
    const value = stamp(), before = structuredClone(value);
    expect(geometry().planTileStampPlacement(value, { x: 2, y: 1 }, { width: 4, height: 4, infinite: false })).toEqual({ changes: [{ x: 1, y: 1, gid: 0xa0000001 }, { x: 2, y: 1, gid: 0 }], dropped: 0 }); expect(value).toEqual(before);
  });
  it('clips a finite footprint and permits negative infinite-map cells', () => {
    const api = geometry(); expect(api.planTileStampPlacement(stamp(), { x: 0, y: 1 }, { width: 4, height: 4, infinite: false })).toEqual({ changes: [{ x: 0, y: 1, gid: 0 }], dropped: 1 });
    expect(api.planTileStampPlacement(stamp(), { x: -1, y: -2 }, { width: 4, height: 4, infinite: true })).toEqual({ changes: [{ x: -2, y: -2, gid: 0xa0000001 }, { x: -1, y: -2, gid: 0 }], dropped: 0 });
  });
  it('refuses an infinite footprint crossing canonical coordinate bounds', () => { const api = geometry(); expect(() => api.planTileStampPlacement(stamp(), { x: -16777216, y: 0 }, { width: 4, height: 4, infinite: true })).toThrow(/footprint exceeds/); });
  it.each([{ ...stamp(), anchorX: 2 }, { ...stamp(), width: 0 }, { ...stamp(), cells: [...stamp().cells, stamp().cells[0]] }, { ...stamp(), cells: [{ x: 0, y: 0, gid: -1 }] }, { ...stamp(), cells: [{ x: 0, y: 0, gid: 0x100000000 }] }])('refuses invalid saved stamp payload %#', value => { const api = geometry(); expect(() => api.planTileStampPlacement(value, { x: 0, y: 0 }, { width: 4, height: 4, infinite: true })).toThrow(/saved stamp is invalid/); });
  it('validates direct anchors and map dimensions before placement', () => { const api = geometry(); expect(() => api.planTileStampPlacement(stamp(), { x: 0.5, y: 0 }, { width: 4, height: 4, infinite: true })).toThrow(/whole X, Y/); expect(() => api.planTileStampPlacement(stamp(), { x: 0, y: 0 }, { width: 0, height: 4, infinite: true })).toThrow(/map dimensions/); });
});

describe('native Place saved stamp opening and logical footprint', () => {
  it('opens without a lock/edit, captures immutable payload and forwards focus', () => {
    const f = fixture(), opening = f.open(), dialog = f.dialog(); expect(f.button.type).toBe('button'); expect(f.button.disabled).not.toBe(true);
    expect(dialog).toMatchObject({ title: 'Place saved map stamp', label: 'Anchor (X, Y)', initialValue: '0, 0', submitLabel: 'Paint stamp', maxLength: 48, returnFocusRef: f.context.tileStampPlacementButtonRef });
    expect(opening.stamp).toEqual(stamp()); expect(opening.stamp).not.toBe(f.context.activeTileStamp); expect(opening).toMatchObject({ layerId: 'layer', layerRevision: 3, map: { width: 4, height: 4, infinite: false, orientation: 'orthogonal' } });
    expect(f.context.beginSelectionAction).toHaveBeenCalledOnce(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['handled', 'detached', 'foreign', 'retired-render', 'null', 'unmount', 'scope', 'revision', 'stale-map', 'tool', 'layer', 'readonly', 'no-saved-stamp', 'no-map', 'already-open', 'sprite-dialog-open'] as const)('refuses a %s command before capturing an action', reason => {
    const f = fixture(); let source = f.native;
    if (reason === 'detached') source.isConnected = false;
    if (reason === 'foreign') source = { isConnected: true };
    if (reason === 'retired-render') f.replaceRoute().bindTileStampPlacementSource(source);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'stale-map') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { ...f.document.pixelAssets, map: structuredClone(f.map) } };
    if (reason === 'tool') f.state.selectedTool = 'brush';
    if (reason === 'layer') f.state.selectedEntityId = 'other';
    if (reason === 'readonly') f.layer.locked = true;
    if (reason === 'no-saved-stamp') f.context.activeTileStamp = undefined;
    if (reason === 'no-map') f.context.tilemap = undefined;
    if (reason === 'already-open') f.context.tileStampPlacementOpeningRef.current = {};
    if (reason === 'sprite-dialog-open') f.context.stampPlacementOpeningRef.current = {};
    f.button.onClick({ currentTarget: source, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.context.setTileStampPlacementOpen).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled();
  });
  it('preserves newer registration and focus after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), source = { isConnected: true }; route.bindTileStampPlacementSource(source); f.button.ref(null); expect(f.context.tileStampPlacementButtonRef.current).toBe(source); route.openTileStampPlacement({ currentTarget: source }); expect(f.opening()).toBeDefined(); });
  it.each(['orthogonal', 'isometric'] as const)('previews %s logical cells with exact GID titles and empty erasures', orientation => {
    const f = fixture(); f.map.orientation = orientation; f.open(); const preview = f.dialog().preview('2, 1'), rects = nodes(preview).filter(node => node.type === 'rect');
    expect(nodes(preview).find(node => node.type === 'svg')?.props.viewBox).toBe('1 1 2 1'); expect(rects.map(node => ({ x: node.props.x, y: node.props.y }))).toEqual([{ x: 1, y: 1 }, { x: 2, y: 1 }]);
    expect(rects.map(node => text(node.props.children))).toEqual(['GID 0xa0000001', 'GID 0 (empty)']); expect(text(preview)).toContain(orientation); expect(text(preview)).toContain('empty cells erase'); expect(f.lock).not.toHaveBeenCalled();
  });
  it('retains invalid and clipped drafts and shows clipping without an edit', () => { const f = fixture(); f.open(); const dialog = f.dialog(); expect(dialog.validate('1.5, 0')).toMatch(/whole X, Y/); expect(dialog.validate('-4, 0')).toMatch(/outside/); expect(text(dialog.preview('0, 0'))).toContain('1 clipped cells'); expect(f.apply).not.toHaveBeenCalled(); });
  it('bounds large previews while preserving the full footprint count', () => {
    const f = fixture(); f.map.width = 256; f.map.height = 256; f.context.activeTileStamp = { ...stamp(), width: 256, height: 256, anchorX: 0, cells: Array.from({ length: 65536 }, (_, i) => ({ x: i % 256, y: Math.floor(i / 256), gid: 1 })) }; f.open(); const preview = f.dialog().preview('0, 0'); expect(nodes(preview).filter(node => node.type === 'rect')).toHaveLength(0); expect(text(preview)).toContain('65536 addressed cells'); expect(text(preview)).toContain('Large footprint');
  });
  it.each(['revision', 'layer-revision', 'readonly', 'layer', 'selection', 'tool-return', 'stamp-return', 'asset', 'unmount', 'replacement', 'close'] as const)('requires reopening after %s before lock/edit', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'layer-revision') f.layer.revision = 4;
    if (reason === 'readonly') f.layer.visible = false;
    if (reason === 'layer') f.state.selectedEntityId = 'other';
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'tool-return') f.departAndReturn();
    if (reason === 'stamp-return') f.context.stampChoiceIntent.current += 2;
    if (reason === 'asset') { f.document.activeAssetId = 'other'; f.publish(); }
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'replacement') f.context.tileStampPlacementOpeningRef.current = {};
    if (reason === 'close') f.route.closeTileStampPlacement(opening);
    await expect(f.route.paintPlacedTileStamp(opening, '2, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('closes only its own opening and does not paint on Cancel', () => { const f = fixture(), old = f.open(); f.dialog().onClose(); expect(f.opening()).toBeUndefined(); const current = f.open(); f.route.closeTileStampPlacement(old); expect(f.opening()).toBe(current); expect(f.apply).not.toHaveBeenCalled(); });
});

describe('explicit map stamp Paint, captured layer revisions and lock lifetime', () => {
  it('paints the exact transformed GIDs and zero cell on the captured tile layer', async () => {
    const f = fixture(), opening = f.open(); await f.dialog().onSubmit('2, 1');
    expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'tile', assetId: 'map', x: 1, y: 1, width: 2, height: 1 } });
    expect(f.apply).toHaveBeenCalledExactlyOnceWith(opening.action, 'Place saved tile stamp', [{ kind: 'pixel.tilemap.set', mapId: 'map', layerId: 'layer', changes: [{ x: 1, y: 1, gid: 0xa0000001 }, { x: 2, y: 1, gid: 0 }], expectedRevision: 3 }]); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-lock'); expect(f.opening()).toBeUndefined(); expect(opening.pending).toBe(false);
  });
  it('places negative infinite-map cells without applying sprite Wrap or symmetry', async () => { const f = fixture(); f.map.infinite = true; const opening = f.open(); await f.route.paintPlacedTileStamp(opening, '-1, -2'); expect(f.apply.mock.calls[0][2][0].changes).toEqual([{ x: -2, y: -2, gid: 0xa0000001 }, { x: -1, y: -2, gid: 0 }]); });
  it('holds single pending ownership until cleanup settles', async () => {
    const f = fixture(), opening = f.open(); f.apply.mockResolvedValue(false); let release!: () => void; f.release.mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    const pending = f.route.paintPlacedTileStamp(opening, '2, 1'); for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(f.release).toHaveBeenCalledOnce(); expect(opening.pending).toBe(true); await f.route.paintPlacedTileStamp(opening, '3, 2'); expect(f.lock).toHaveBeenCalledOnce();
    release(); await expect(pending).rejects.toThrow(/not applied/); expect(opening.pending).toBe(false);
  });
  it('clears pending even when owned release fails', async () => { const f = fixture(), opening = f.open(); f.release.mockRejectedValue(new Error('Release uncertain')); await expect(f.route.paintPlacedTileStamp(opening, '2, 1')).rejects.toThrow(/Release uncertain/); expect(opening.pending).toBe(false); expect(f.apply).toHaveBeenCalledOnce(); });
  it('releases a late lock after Cancel and never dispatches the stale placement', async () => {
    const f = fixture(), opening = f.open(); let resolve!: (value: any) => void; f.lock.mockImplementation(() => new Promise(yes => { resolve = yes; })); const pending = f.route.paintPlacedTileStamp(opening, '2, 1');
    f.route.closeTileStampPlacement(opening); resolve({ acquired: true, lockId: 'late-lock' }); await expect(pending).rejects.toThrow(/Reopen/); expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('late-lock'); expect(opening.pending).toBe(false);
  });
  it.each(['denied', 'denied-owned-id', 'transport', 'apply-false', 'apply-throw'] as const)('keeps the opening and clears pending after %s', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'denied') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy' });
    if (reason === 'denied-owned-id') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy', lockId: 'denied-id' });
    if (reason === 'transport') f.lock.mockRejectedValue(new Error('Unknown lock outcome'));
    if (reason === 'apply-false') f.apply.mockResolvedValue(false);
    if (reason === 'apply-throw') f.apply.mockRejectedValue(new Error('Unknown apply outcome'));
    await expect(f.route.paintPlacedTileStamp(opening, '2, 1')).rejects.toThrow(); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false);
    if (['denied', 'transport'].includes(reason)) expect(f.release).not.toHaveBeenCalled(); else expect(f.release).toHaveBeenCalledExactlyOnceWith(reason === 'denied-owned-id' ? 'denied-id' : 'owned-lock');
  });
  it('does not close a replacement on an older reply or replay an accepted placement', async () => {
    const f = fixture(), old = f.open(); let resolve!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; })); const pending = f.route.paintPlacedTileStamp(old, '2, 1'); for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(f.apply).toHaveBeenCalledOnce(); const current = { ...old, id: 'replacement' }; f.context.tileStampPlacementOpeningRef.current = current; resolve(true); await pending; expect(f.context.tileStampPlacementOpeningRef.current).toBe(current); expect(f.release).toHaveBeenCalledOnce();
    const fresh = fixture(), opening = fresh.open(); await fresh.route.paintPlacedTileStamp(opening, '2, 1'); await expect(fresh.route.paintPlacedTileStamp(opening, '2, 1')).rejects.toThrow(/Reopen/); expect(fresh.apply).toHaveBeenCalledOnce();
  });
  it('applies and exactly undoes the handed-off operation in the real in-memory core', async () => {
    const f = fixture(); if (f.layer.type !== 'tile' || !f.layer.chunks) throw new Error('Expected tile layer'); writeTiles(f.layer.chunks, [{ x: 2, y: 1, gid: 2 }, { x: 3, y: 3, gid: 9 }]);
    let applied!: ReturnType<typeof applyTransaction>;
    f.apply.mockImplementation(async (action: any, label: string, operations: CanvasOperation[]) => {
      const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, expectedDocumentRevision: action.context.documentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations };
      applied = applyTransaction(f.document, transaction); f.state.snapshot.activeDocument = applied.document; f.publish(); return true;
    });
    f.open(); await f.dialog().onSubmit('2, 1'); const placed = (applied.document as PixelDocument).pixelAssets.map;
    if (placed.type !== 'tilemap' || placed.layers.layer.type !== 'tile' || !placed.layers.layer.chunks) throw new Error('Expected placed map');
    expect(readTileAt(placed.layers.layer.chunks, 1, 1)).toBe(0xa0000001); expect(readTileAt(placed.layers.layer.chunks, 2, 1)).toBe(0); expect(readTileAt(placed.layers.layer.chunks, 3, 3)).toBe(9);
    const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument, restoredMap = restored.pixelAssets.map;
    if (restoredMap.type !== 'tilemap' || restoredMap.layers.layer.type !== 'tile' || !restoredMap.layers.layer.chunks) throw new Error('Expected restored map');
    expect(readTileAt(restoredMap.layers.layer.chunks, 1, 1)).toBe(0); expect(readTileAt(restoredMap.layers.layer.chunks, 2, 1)).toBe(2); expect(readTileAt(restoredMap.layers.layer.chunks, 3, 3)).toBe(9); expect(f.opening()).toBeUndefined();
  });
});

describe('unchanged pointer saved-stamp and Current tile controls', () => {
  it('keeps pointer tile-stamp placement on its established core path', () => { expect(canvasSource).toContain('placeTileStamp(exactPlacementStamp, entry.x, entry.y, bounds).changes'); expect(placeTileStamp(stamp(), 0, 0, { width: 4, height: 4 })).toEqual({ changes: [{ x: 0, y: 0, gid: 0 }], dropped: 1 }); });
  it('retains exact transformed GIDs in the existing canonical library schema', () => { expect(CanvasOperationSchema.safeParse({ kind: 'pixel.tile-stamps.replace', stamps: [stamp()] }).success).toBe(true); });
  it('keeps saved map and explicit Current tile choices distinct', () => { expect(canvasSource).toContain('<option value="builtin">Current tile</option>'); expect(canvasSource).toContain("if (!tilemap || tool === 'eraser' || tool === 'terrain' || tool === 'tile-object' || tool === 'select' || (tool === 'stamp' && activeTileStamp)) return undefined;"); });
});
