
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
import { createPixelDocument, createPixelSprite, createPixelTilemap } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { MAX_GRID_LASSO_VERTICES, rasterizeGridLasso, rasterizeGridRectangle } from '../../src/common/grid-selection';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { composedVisibleTilemapLayers } from '../../src/common/tilemap-layer-composition';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';

const source = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8');
const ast = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, ts.VariableStatement | ts.FunctionDeclaration>();
let buttonNode: ts.JsxElement | undefined, dialogNode: ts.JsxSelfClosingElement | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const entry of node.declarationList.declarations) if (ts.isIdentifier(entry.name)) declarations.set(entry.name.text, node);
  if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindRectangleSelectionSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('rectangleSelectionOpen.id')) dialogNode = node;
  ts.forEachChild(node, visit);
}; visit(ast);
const code = (names: string[]) => names.map(name => { expect(declarations.has(name), 'actual PixelCanvas ' + name).toBe(true); return declarations.get(name)!.getText(ast); }).join('\n');
const evaluate = (body: string, context: object) => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
function geometry() {
  expect(declarations.has('lassoSelectionPoints'), 'actual typed grid-lasso planner').toBe(true);
  const context = { parsePixelStampAnchor, MAX_GRID_LASSO_VERTICES, rasterizeGridLasso: vi.fn(rasterizeGridLasso) };
  const plan = evaluate(code(['lassoSelectionPoints', 'rectangleSelectionPoints']) + '\nrectangleSelectionPoints;', context);
  const opening = (patch: any = {}) => ({ kind: 'pixel', lasso: true, size: { width: 4, height: 4 }, infinite: false, ...patch });
  return { context, plan, opening };
}
function fixture(kind: 'pixel' | 'tile' = 'pixel', infinite = false) {
  expect(declarations.has('lassoSelectionPoints'), 'actual native typed lasso admission').toBe(true);
  const document = createPixelDocument('project', 'Typed lasso'), asset: any = kind === 'pixel' ? createPixelSprite('Sprite', 4, 4) : createPixelTilemap('Map'); document.id = 'doc'; document.revision = 7; asset.id = kind === 'pixel' ? 'sprite' : 'map'; asset.width = 4; asset.height = 4;
  if (kind === 'tile') { asset.infinite = infinite; asset.tilesetIds = []; }
  const layer = asset.layers[asset.layerIds[0]], frameId = kind === 'pixel' ? asset.frameIds[0] : undefined;
  if (kind === 'tile') { layer.id = 'layer'; layer.revision = 3; asset.layers = { layer }; asset.layerIds = ['layer']; }
  document.pixelAssets = { [asset.id]: asset }; document.assetIds = [asset.id]; document.activeAssetId = asset.id;
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'lasso', selectedEntityId: layer.id, selectedEntityIds: [layer.id], pixelIndex: 1, brushSize: 7 };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === asset.id, retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0, currentFrame = frameId; const selection = [{ x: 3, y: 3 }], selectionRef = { current: selection };
  const context: any = {
    React: { createElement, Fragment }, document, sprite: kind === 'pixel' ? asset : undefined, tilemap: kind === 'tile' ? asset : undefined, activeFrameId: frameId, selectedEntityId: layer.id, tool: 'lasso',
    mountedRef: { current: true }, frameActions, frameEditRef: { current: undefined }, frameEditPending: false, rectangleSelectionOpeningRef: { current: undefined }, rectangleSelectionButtonRef: { current: null }, rectangleSelectionSourceRef: { current: undefined }, pixelSampleOpeningRef: { current: undefined }, regionPlacementOpeningRef: { current: undefined }, brushPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, currentTilePlacementOpeningRef: { current: undefined },
    useEditorStore: store, notify: vi.fn(), readFrameId: () => currentFrame, selectionRef, parsePixelStampAnchor, MAX_GRID_LASSO_VERTICES, rasterizeGridLasso, rasterizeGridRectangle, pixelSelectionBounds, composedVisibleTilemapLayers, pixelGestureContextMatches,
    lassoDraftRef: { current: {} }, setSelectionOffset: vi.fn(), setLassoPath: vi.fn(),
    createId: vi.fn(() => 'opening'), setRectangleSelectionOpen: vi.fn((value: any) => { opening = value; context.rectangleSelectionOpeningRef.current = value; }),
    setSelection: vi.fn((points: { x: number; y: number }[]) => { selectionRef.current = points; }), applySelectionAction: vi.fn(),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: currentFrame, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: asset.id, assetId: asset.id, frameId, entityId: layer.id, tool: 'lasso' }, selection, epoch }; }),
    selectionActionCurrent: (action: any) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }),
    window: { aidraw: { acquireHumanLock: vi.fn(), releaseHumanLock: vi.fn() } },
  };
  const program = code(['currentTimelineSprite', 'isCurrentFrameSource', 'lassoSelectionPoints', 'parsePixelShapeCoordinates', 'rectangleSelectionMapLayer', 'rectangleSelectionSourceLease', 'bindRectangleSelectionSource', 'rectangleSelectionCurrent', 'closeRectangleSelection', 'openRectangleSelection', 'rectangleSelectionPoints', 'rectangleSelectionError', 'previewRectangleSelection', 'confirmRectangleSelection']) + '\n({rectangleSelectionMapLayer,bindRectangleSelectionSource,rectangleSelectionCurrent,closeRectangleSelection,openRectangleSelection,rectangleSelectionPoints,rectangleSelectionError,previewRectangleSelection,confirmRectangleSelection});';
  const route = evaluate(program, context); expect(buttonNode, 'native rectangle command').toBeDefined(); expect(dialogNode, 'shared rectangle EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, rectangleSelectionOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, rectangleSelectionOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, asset, kind, layer, state, context, route, button, native, open, dialog, publish, selectionRef, opening: () => opening, setSelection: context.setSelection, apply: context.applySelectionAction, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, replaceRoute: () => evaluate(program, { ...context }), frame: (value: string) => { currentFrame = value; }, detach: () => frameActions.detach() };
}

describe('strict bounded polygon coordinate planning', () => {
  it('accepts signed whole vertices and uses the actual closed-lasso footprint', () => { const g = geometry(), opening = g.opening(); expect(g.plan(opening, ' +000, 000; +001, 000; 000, +001').map((p: any) => `${p.x},${p.y}`).sort()).toEqual(['0,0', '0,1', '1,0']); expect(opening.lassoVertices).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]); });
  it('retains even-odd self-crossing membership and exact boundary cells', () => { const g = geometry(); expect(g.plan(g.opening(), '0,0;2,2;0,2;2,0').map((p: any) => `${p.x},${p.y}`).sort()).toEqual(['0,0', '0,2', '1,0', '1,1', '1,2', '2,0', '2,2']); });
  it('clips finite coordinates after the bounded raw lasso is evaluated', () => { const g = geometry(); expect(g.plan(g.opening(), '-1,-1;1,-1;1,1;-1,1').map((p: any) => `${p.x},${p.y}`).sort()).toEqual(['0,0', '0,1', '1,0', '1,1']); });
  it('preserves negative infinite-map cells', () => { const g = geometry(), opening = g.opening({ kind: 'tile', infinite: true }); expect(g.plan(opening, '-2,-3;-1,-3;-1,-2;-2,-2').map((p: any) => `${p.x},${p.y}`).sort()).toEqual(['-1,-2', '-1,-3', '-2,-2', '-2,-3']); });
  it('permits three distinct vertices at the strict signed coordinate boundary', () => { const g = geometry(); expect(g.plan(g.opening({ infinite: true }), '16777216,16777216;16777215,16777216;16777216,16777215')).toHaveLength(3); });
  it.each(['', '0,0;1,0', '0,0;1,0;', '0,0;1.5,0;0,1', '0,0;1e2,0;0,1', '0,0;1,0;0,16777217', '0,0;1,0;NaN,1'])('refuses invalid polygon draft %j before rasterization', raw => { const g = geometry(); expect(() => g.plan(g.opening(), raw)).toThrow(/vertices/); expect(g.context.rasterizeGridLasso).not.toHaveBeenCalled(); });
  it('requires three distinct vertices before rasterization', () => { const g = geometry(); expect(() => g.plan(g.opening(), '0,0;1,0;0,0')).toThrow(/three distinct/); expect(g.context.rasterizeGridLasso).not.toHaveBeenCalled(); });
  it('refuses oversized text before creating a vertex path', () => { const g = geometry(); expect(() => g.plan(g.opening(), '0'.repeat(131_073))).toThrow(/draft is too long/); expect(g.context.rasterizeGridLasso).not.toHaveBeenCalled(); });
  it('admits the exact raw vertex ceiling and rejects the next vertex before rasterization', () => { const g = geometry(), values = ['0,0', '1,0', '0,1']; expect(g.plan(g.opening(), Array.from({ length: MAX_GRID_LASSO_VERTICES }, (_, i) => values[i % 3]).join(';'))).toHaveLength(3); g.context.rasterizeGridLasso.mockClear(); expect(() => g.plan(g.opening(), Array.from({ length: MAX_GRID_LASSO_VERTICES + 1 }, (_, i) => values[i % 3]).join(';'))).toThrow(/4,096/); expect(g.context.rasterizeGridLasso).not.toHaveBeenCalled(); });
  it('refuses candidate overflow before finite clipping without a partial draft', () => { const g = geometry(), opening = g.opening(); expect(() => g.plan(opening, '0,0;1000,0;1000,999;0,999')).toThrow(/one million candidate cells/); expect(opening.cached).toBeUndefined(); expect(opening.lassoVertices).toBeUndefined(); });
  it('refuses a real boundary-step overflow without a partial draft', () => { const g = geometry(), opening = g.opening({ infinite: true }); expect(() => g.plan(opening, '0,0;0,999999;0,1;0,999998;0,2;0,999997')).toThrow(/four million boundary steps/); expect(opening.cached).toBeUndefined(); expect(opening.lassoVertices).toBeUndefined(); });
  it('refuses an entirely outside finite polygon after bounded rasterization', () => { const g = geometry(); expect(() => g.plan(g.opening(), '-3,-3;-2,-3;-2,-2;-3,-2')).toThrow(/outside the finite canvas/); expect(g.context.rasterizeGridLasso).toHaveBeenCalledOnce(); });
  it('caches only the most recent exact valid polygon draft', () => { const g = geometry(), opening = g.opening(), first = g.plan(opening, '0,0;1,0;0,1'); expect(g.plan(opening, '0,0;1,0;0,1')).toBe(first); expect(g.context.rasterizeGridLasso).toHaveBeenCalledOnce(); expect(g.plan(opening, '1,1;2,1;1,2')).toHaveLength(3); expect(opening.cached.value).toBe('1,1;2,1;1,2'); expect(g.context.rasterizeGridLasso).toHaveBeenCalledTimes(2); });
});

describe('owned native polygon coordinate dialogs', () => {
  it.each(['pixel', 'tile'] as const)('opens the %s logical-cell polygon action without edits or locks', kind => { const f = fixture(kind), opening = f.open(); expect(text(f.button.children)).toBe('Select polygon at coordinates'); expect(f.button.type).toBe('button'); expect(f.dialog()).toMatchObject({ title: 'Select polygon at coordinates', label: 'Vertices X, Y; X, Y; X, Y', initialValue: '0, 0; 1, 0; 0, 1', maxLength: 131_072, submitLabel: kind === 'pixel' ? 'Select pixels' : 'Select tiles', returnFocusRef: f.context.rectangleSelectionButtonRef }); expect(opening).toMatchObject({ kind, lasso: true, size: { width: 4, height: 4 } }); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled(); });
  it.each(['handled', 'detached', 'foreign', 'older-render', 'null', 'unmount', 'scope', 'revision', 'stale-asset', 'frame-edit', 'already-open', 'region-dialog'] as const)('refuses %s admission before starting a selection action', reason => {
    const f = fixture(); let native = f.native;
    if (reason === 'detached') native.isConnected = false;
    if (reason === 'foreign') native = { isConnected: true };
    if (reason === 'older-render') f.replaceRoute().bindRectangleSelectionSource(native);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'stale-asset') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { sprite: { ...f.asset } } };
    if (reason === 'frame-edit') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'already-open') f.context.rectangleSelectionOpeningRef.current = {};
    if (reason === 'region-dialog') f.context.regionPlacementOpeningRef.current = {};
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined(); expect(f.setSelection).not.toHaveBeenCalled();
  });
  it('refuses a retired sprite frame before admission', () => { const f = fixture(); f.frame('other'); f.open(); expect(f.opening()).toBeUndefined(); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); });
  it('refuses a hidden map tile layer and an object layer before admission', () => { const f = fixture('tile'); f.layer.visible = false; f.open(); expect(f.opening()).toBeUndefined(); f.layer.visible = true; f.layer.type = 'object'; f.open(); expect(f.opening()).toBeUndefined(); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); });
  it('preserves renewed source registration after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindRectangleSelectionSource(native); f.button.ref(null); expect(f.context.rectangleSelectionButtonRef.current).toBe(native); route.openRectangleSelection({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('previews bounded cell counts with a polygon outline and a mode-correct invalid hint', () => { const f = fixture(); f.open(); const dialog = f.dialog(), preview = dialog.preview('0,0;1,0;0,1'); expect(text(preview)).toContain('3 selected pixels · 3 polygon vertices · clipped bounds 0, 0, 2 × 2'); expect(nodes(preview).find(n => n.type === 'polygon')?.props).toMatchObject({ points: '0.5,0.5 1.5,0.5 0.5,1.5', fill: 'none' }); expect(text(preview)).toContain('Outline preview.'); expect(text(dialog.preview('0,0;1,0;'))).toContain('at least three X, Y vertices'); expect(dialog.validate('0,0;1.5,0;0,1')).toMatch(/whole signed/); expect(f.setSelection).not.toHaveBeenCalled(); });
  it.each(['orthogonal', 'isometric'] as const)('previews negative infinite %s map cells independently of artwork', orientation => { const f = fixture('tile', true); f.asset.orientation = orientation; f.open(); const preview = f.dialog().preview('-2,-3;-1,-3;-1,-2;-2,-2'); expect(text(preview)).toContain('4 selected tiles · 4 polygon vertices · logical bounds -2, -3, 2 × 2'); expect(nodes(preview).find(n => n.type === 'svg')?.props.viewBox).toBe('-2 -3 2 2'); expect(f.lock).not.toHaveBeenCalled(); });
  it.each(['pixel', 'tile'] as const)('permits locked %s layers and ignores palette, brush, Wrap and symmetry choices', async kind => { const f = fixture(kind); f.layer.locked = true; f.open(); f.state.pixelIndex = 200; f.state.brushSize = 500; f.state.symmetryPreferences = { mode: 'both' }; f.context.wrapEditingRef = { current: true }; f.context.stampPlacementConfigurationEpochRef = { current: 9 }; f.publish(); await f.dialog().onSubmit('-1,-1;1,-1;1,1;-1,1'); expect(f.selectionRef.current).toHaveLength(4); expect(f.opening()).toBeUndefined(); expect(f.apply).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled(); });
  it.each(['tool-return', 'layer-return', 'frame', 'revision', 'selection', 'replacement', 'close', 'unmount'] as const)('refuses %s confirmation before publishing cells', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'lasso'; f.publish(); }
    if (reason === 'layer-return') { f.state.selectedEntityId = 'other'; f.publish(); f.state.selectedEntityId = f.layer.id; f.publish(); }
    if (reason === 'frame') f.frame('other');
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'replacement') f.context.rectangleSelectionOpeningRef.current = {};
    if (reason === 'close') f.dialog().onClose();
    if (reason === 'unmount') f.context.mountedRef.current = false;
    await expect(f.route.confirmRectangleSelection(opening, '0,0;1,0;0,1')).rejects.toThrow(/Reopen Select polygon/); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled();
  });
  it.each(['revision', 'layer-revision', 'hidden'] as const)('refuses stale map %s confirmation', async reason => { const f = fixture('tile'), opening = f.open(); if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 }; if (reason === 'layer-revision') f.layer.revision += 1; if (reason === 'hidden') f.layer.visible = false; await expect(f.route.confirmRectangleSelection(opening, '0,0;1,0;0,1')).rejects.toThrow(/Reopen Select polygon/); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
});

describe('local bounded polygon selection publication', () => {
  it.each([['pixel', false], ['tile', false], ['tile', true]] as const)('replaces %s infinite=%s selection while preserving the whole document', async (kind, infinite) => { const f = fixture(kind, infinite), before = JSON.stringify(f.document), opening = f.open(); await f.dialog().onSubmit(infinite ? '-2,-3;-1,-3;-1,-2;-2,-2' : '0,0;1,0;0,1'); expect(f.selectionRef.current).toHaveLength(infinite ? 4 : 3); expect(f.selectionRef.current).toBe(opening.cached.points); expect(f.context.lassoDraftRef.current).toBeUndefined(); expect(f.context.setSelectionOffset).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.context.setLassoPath).toHaveBeenCalledExactlyOnceWith([]); expect(f.opening()).toBeUndefined(); expect(opening.pending).toBe(false); expect(JSON.stringify(f.document)).toBe(before); expect(f.state.snapshot.activeDocument).toBe(f.document); expect(f.lock).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('ignores pending submission and refuses accepted replay', async () => { const f = fixture(), opening = f.open(); opening.pending = true; await f.route.confirmRectangleSelection(opening, '0,0;1,0;0,1'); expect(f.setSelection).not.toHaveBeenCalled(); opening.pending = false; await f.route.confirmRectangleSelection(opening, '0,0;1,0;0,1'); await expect(f.route.confirmRectangleSelection(opening, '0,0;1,0;0,1')).rejects.toThrow(/Reopen/); expect(f.setSelection).toHaveBeenCalledOnce(); });
  it('preserves a replacement installed during publication', async () => { const f = fixture(), opening = f.open(), replacement = { ...opening, id: 'replacement' }; f.setSelection.mockImplementation((points: any) => { f.selectionRef.current = points; f.context.rectangleSelectionOpeningRef.current = replacement; }); await f.route.confirmRectangleSelection(opening, '0,0;1,0;0,1'); expect(f.context.rectangleSelectionOpeningRef.current).toBe(replacement); expect(opening.pending).toBe(false); });
  it('retains the current editable draft and clears pending after a setter failure', async () => { const f = fixture(), opening = f.open(); f.setSelection.mockImplementation(() => { throw new Error('Selection publication failed'); }); await expect(f.route.confirmRectangleSelection(opening, '0,0;1,0;0,1')).rejects.toThrow(/publication failed/); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false); expect(f.apply).not.toHaveBeenCalled(); });
});

describe('unchanged lasso kernels and pointer controls', () => {
  it('retains exact negative polygon boundary cells', () => { expect(rasterizeGridLasso([{ x: -1, y: -1 }, { x: 0, y: -1 }, { x: 0, y: 0 }, { x: -1, y: 0 }])).toHaveLength(4); });
  it('retains finite rectangle clipping independently of lasso work limits', () => { expect(rasterizeGridRectangle({ x: -16777216, y: -16777216 }, { x: 16777216, y: 16777216 }, { width: 1, height: 1 })).toEqual([{ x: 0, y: 0 }]); });
  it('preserves pointer lasso and shared selection combination routing', () => { expect(source).toContain('const selected = rasterizeGridLasso(pendingLassoPath)'); expect(source).toContain('commitGridSelection(selected);'); expect(source).toContain('setSelection(combineGridSelection(selectionRef.current, points, selectionCombination.current))'); });
});
