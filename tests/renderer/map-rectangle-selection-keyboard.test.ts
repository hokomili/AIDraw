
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
import { createPixelDocument, createPixelTilemap } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { rasterizeGridRectangle } from '../../src/common/grid-selection';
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
  expect(declarations.has('rectangleSelectionMapLayer'), 'actual map-selection admission').toBe(true);
  const context = { parsePixelStampAnchor, rasterizeGridRectangle: vi.fn(rasterizeGridRectangle) };
  const plan = evaluate(code(['parsePixelShapeCoordinates', 'rectangleSelectionPoints']) + '\nrectangleSelectionPoints;', context);
  const opening = (patch: any = {}) => ({ kind: 'tile', size: { width: 4, height: 4 }, infinite: false, ...patch });
  return { context, plan, opening };
}
function fixture(infinite = false, orientation: 'orthogonal' | 'isometric' = 'orthogonal') {
  expect(declarations.has('rectangleSelectionMapLayer'), 'native map rectangle admission').toBe(true);
  const document = createPixelDocument('project', 'Typed map selection'), map = createPixelTilemap('Map'); document.id = 'doc'; document.revision = 7; map.id = 'map'; map.width = 4; map.height = 4; map.infinite = infinite; map.orientation = orientation; map.tilesetIds = [];
  const layer = map.layers[map.layerIds[0]]; layer.id = 'layer'; layer.revision = 3; map.layers = { layer }; map.layerIds = ['layer']; document.pixelAssets = { map }; document.assetIds = ['map']; document.activeAssetId = 'map';
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'select', selectedEntityId: 'layer', selectedEntityIds: ['layer'], pixelIndex: 1, brushSize: 7 };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === 'map', retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0; const selection = [{ x: 3, y: 3 }], selectionRef = { current: selection };
  const context: any = {
    React: { createElement, Fragment }, document, sprite: undefined, tilemap: map, activeFrameId: undefined, selectedEntityId: 'layer', tool: 'select',
    mountedRef: { current: true }, frameActions, frameEditRef: { current: undefined }, frameEditPending: false, rectangleSelectionOpeningRef: { current: undefined }, rectangleSelectionButtonRef: { current: null }, rectangleSelectionSourceRef: { current: undefined }, pixelSampleOpeningRef: { current: undefined }, regionPlacementOpeningRef: { current: undefined }, brushPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, currentTilePlacementOpeningRef: { current: undefined },
    useEditorStore: store, notify: vi.fn(), readFrameId: () => undefined, selectionRef, parsePixelStampAnchor, rasterizeGridRectangle, pixelSelectionBounds, composedVisibleTilemapLayers, pixelGestureContextMatches,
    isCurrentFrameSource: vi.fn(() => { throw new Error('Map selection must not consult sprite admission'); }), lassoDraftRef: { current: {} }, setSelectionOffset: vi.fn(), setLassoPath: vi.fn(),
    createId: vi.fn(() => 'opening'), setRectangleSelectionOpen: vi.fn((value: any) => { opening = value; context.rectangleSelectionOpeningRef.current = value; }),
    setSelection: vi.fn((points: { x: number; y: number }[]) => { selectionRef.current = points; }), applySelectionAction: vi.fn(),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: undefined, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: 'map', assetId: 'map', frameId: undefined, entityId: 'layer', tool: 'select' }, selection, epoch }; }),
    selectionActionCurrent: (action: any) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }),
    window: { aidraw: { acquireHumanLock: vi.fn(), releaseHumanLock: vi.fn() } },
  };
  const program = code(['parsePixelShapeCoordinates', 'rectangleSelectionMapLayer', 'rectangleSelectionSourceLease', 'bindRectangleSelectionSource', 'rectangleSelectionCurrent', 'closeRectangleSelection', 'openRectangleSelection', 'rectangleSelectionPoints', 'rectangleSelectionError', 'previewRectangleSelection', 'confirmRectangleSelection']) + '\n({rectangleSelectionMapLayer,bindRectangleSelectionSource,rectangleSelectionCurrent,closeRectangleSelection,openRectangleSelection,rectangleSelectionPoints,rectangleSelectionError,previewRectangleSelection,confirmRectangleSelection});';
  const route = evaluate(program, context); expect(buttonNode, 'native rectangle command').toBeDefined(); expect(dialogNode, 'shared rectangle EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, rectangleSelectionOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, rectangleSelectionOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, map, layer, state, context, route, button, native, open, dialog, publish, selectionRef, opening: () => opening, setSelection: context.setSelection, apply: context.applySelectionAction, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, replaceRoute: () => evaluate(program, { ...context }), detach: () => frameActions.detach() };
}

describe('finite and infinite typed map rectangles', () => {
  it('clips huge finite map bounds before rasterizing logical cells', () => { const g = geometry(), points = g.plan(g.opening(), '-16777216,-16777216;16777216,16777216'); expect(points).toHaveLength(16); expect(pixelSelectionBounds(points)).toEqual({ x: 0, y: 0, width: 4, height: 4 }); });
  it('retains negative infinite cells and reversed inclusive endpoints', () => { const g = geometry(); expect(g.plan(g.opening({ infinite: true }), '-1,-2;-2,-3')).toEqual([{ x: -2, y: -3 }, { x: -1, y: -3 }, { x: -2, y: -2 }, { x: -1, y: -2 }]); });
  it('accepts a degenerate signed-boundary infinite coordinate', () => { const g = geometry(); expect(g.plan(g.opening({ infinite: true }), '-16777216,16777216;-16777216,16777216')).toEqual([{ x: -16777216, y: 16777216 }]); });
  it.each(['', '0,0', '0,0;1.5,2', '0,0;1e2,2', '0,0;16777217,0', '0,0;1,1;2,2'])('refuses invalid endpoints %j before allocating a map rectangle', raw => { const g = geometry(); expect(() => g.plan(g.opening({ infinite: true }), raw)).toThrow(/whole coordinates/); expect(g.context.rasterizeGridRectangle).not.toHaveBeenCalled(); });
  it('refuses a finite outside rectangle and an oversized infinite footprint', () => { const g = geometry(); expect(() => g.plan(g.opening(), '-3,-3;-1,-1')).toThrow(/outside the finite map/); expect(() => g.plan(g.opening({ infinite: true }), '-500,-500;500,499')).toThrow(/one million cells/); });
  it('caches only the most recent map endpoint draft', () => { const g = geometry(), opening = g.opening({ infinite: true }), points = g.plan(opening, '-1,-1;0,0'); expect(g.plan(opening, '-1,-1;0,0')).toBe(points); expect(g.context.rasterizeGridRectangle).toHaveBeenCalledOnce(); expect(g.plan(opening, '2,2;2,2')).toEqual([{ x: 2, y: 2 }]); expect(opening.cached.value).toBe('2,2;2,2'); });
});

describe('captured map rectangle coordinate dialogs', () => {
  it.each(['orthogonal', 'isometric'] as const)('opens %s logical tile selection without a tileset or sprite dependency', orientation => { const f = fixture(true, orientation), opening = f.open(); expect(text(f.button.children)).toBe('Select rectangle at coordinates'); expect(f.button.type).toBe('button'); expect(f.dialog()).toMatchObject({ label: 'Start tile X, Y; end tile X, Y', initialValue: '0, 0; 0, 0', submitLabel: 'Select tiles', maxLength: 96, returnFocusRef: f.context.rectangleSelectionButtonRef }); expect(opening).toMatchObject({ kind: 'tile', infinite: true, layerId: 'layer', layerRevision: 3 }); expect(f.context.isCurrentFrameSource).not.toHaveBeenCalled(); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled(); });
  it.each(['handled', 'detached', 'foreign', 'older-render', 'null', 'unmount', 'scope', 'revision', 'stale-map', 'layer', 'hidden', 'object-layer', 'already-open', 'sample-dialog'] as const)('refuses %s admission before selecting cells', reason => {
    const f = fixture(); let native = f.native;
    if (reason === 'detached') native.isConnected = false;
    if (reason === 'foreign') native = { isConnected: true };
    if (reason === 'older-render') f.replaceRoute().bindRectangleSelectionSource(native);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'stale-map') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { map: { ...f.map } } };
    if (reason === 'layer') f.context.selectedEntityId = 'other';
    if (reason === 'hidden') f.layer.visible = false;
    if (reason === 'object-layer') (f.layer as any).type = 'object';
    if (reason === 'already-open') f.context.rectangleSelectionOpeningRef.current = {};
    if (reason === 'sample-dialog') f.context.pixelSampleOpeningRef.current = {};
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined(); expect(f.setSelection).not.toHaveBeenCalled();
  });
  it('preserves renewed source registration after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindRectangleSelectionSource(native); f.button.ref(null); expect(f.context.rectangleSelectionButtonRef.current).toBe(native); route.openRectangleSelection({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('previews negative logical cells with one bounds rectangle and raw invalid/outside refusals', () => { const f = fixture(true); f.open(); const preview = f.dialog().preview('-2,-3;-1,-2'); expect(text(preview)).toContain('4 selected tiles · logical bounds -2, -3, 2 × 2'); expect(nodes(preview).filter(n => n.type === 'rect')).toHaveLength(1); expect(nodes(preview).find(n => n.type === 'rect')?.props).toMatchObject({ x: -2, y: -3, width: 2, height: 2 }); expect(f.dialog().validate('0,0;1.5,1')).toMatch(/whole coordinates/); const finite = fixture(); finite.open(); expect(finite.dialog().validate('-3,-3;-2,-2')).toMatch(/outside the finite map/); });
  it('permits a locked visible tile layer and locked visible ancestors for selection', async () => { const f = fixture(), group: any = { ...f.layer, id: 'group', type: 'group', childIds: ['layer'], locked: true }; f.layer.locked = true; f.layer.parentId = 'group'; f.map.layers.group = group; f.map.layerIds = ['group']; f.open(); await f.dialog().onSubmit('0,0;1,1'); expect(f.selectionRef.current).toHaveLength(4); expect(f.opening()).toBeUndefined(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('refuses an invisible ancestor before admission', () => { const f = fixture(), group: any = { ...f.layer, id: 'group', type: 'group', childIds: ['layer'], visible: false }; f.layer.parentId = 'group'; f.map.layers.group = group; f.map.layerIds = ['group']; f.open(); expect(f.opening()).toBeUndefined(); expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('visible tile layer'), 'warning'); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); });
  it.each(['tool-return', 'layer-return', 'revision', 'layer-revision', 'hidden', 'selection', 'replacement', 'close', 'unmount'] as const)('refuses %s confirmation before selecting cells', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'select'; f.publish(); }
    if (reason === 'layer-return') { f.state.selectedEntityId = 'other'; f.publish(); f.state.selectedEntityId = 'layer'; f.publish(); }
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'layer-revision') f.layer.revision += 1;
    if (reason === 'hidden') f.layer.visible = false;
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'replacement') f.context.rectangleSelectionOpeningRef.current = {};
    if (reason === 'close') f.dialog().onClose();
    if (reason === 'unmount') f.context.mountedRef.current = false;
    await expect(f.route.confirmRectangleSelection(opening, '0,0;1,1')).rejects.toThrow(/Reopen/); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled();
  });
});

describe('owned map grid selection publication', () => {
  it.each([false, true])('replaces finite/infinite=%s selection and preserves the whole document without tile edits', async infinite => { const f = fixture(infinite), before = JSON.stringify(f.document), opening = f.open(), raw = infinite ? '-2,-3;-1,-2' : '0,0;1,1'; await f.dialog().onSubmit(raw); expect(f.selectionRef.current).toHaveLength(4); expect(f.selectionRef.current).toBe(opening.cached.points); expect(f.opening()).toBeUndefined(); expect(opening.pending).toBe(false); expect(JSON.stringify(f.document)).toBe(before); expect(f.state.snapshot.activeDocument).toBe(f.document); expect(f.lock).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('ignores unrelated brush and palette choices while retaining the layer target', async () => { const f = fixture(), opening = f.open(); f.state.pixelIndex = 200; f.state.brushSize = 500; f.publish(); await f.route.confirmRectangleSelection(opening, '0,0;1,1'); expect(f.setSelection).toHaveBeenCalledOnce(); expect(f.opening()).toBeUndefined(); });
  it('ignores pending entry and refuses accepted replay', async () => { const f = fixture(), opening = f.open(); opening.pending = true; await f.route.confirmRectangleSelection(opening, '0,0;1,1'); expect(f.setSelection).not.toHaveBeenCalled(); opening.pending = false; await f.route.confirmRectangleSelection(opening, '0,0;1,1'); await expect(f.route.confirmRectangleSelection(opening, '0,0;1,1')).rejects.toThrow(/Reopen/); expect(f.setSelection).toHaveBeenCalledOnce(); });
  it('preserves a replacement after synchronous selection publication', async () => { const f = fixture(), opening = f.open(), replacement = { ...opening, id: 'replacement' }; f.setSelection.mockImplementation((points: any) => { f.selectionRef.current = points; f.context.rectangleSelectionOpeningRef.current = replacement; }); await f.route.confirmRectangleSelection(opening, '0,0;1,1'); expect(f.context.rectangleSelectionOpeningRef.current).toBe(replacement); expect(opening.pending).toBe(false); });
});

describe('unchanged map rectangle kernels', () => {
  it('retains bounded negative rectangles without finite limits', () => { expect(rasterizeGridRectangle({ x: -1, y: -1 }, { x: 0, y: 0 })).toEqual([{ x: -1, y: -1 }, { x: 0, y: -1 }, { x: -1, y: 0 }, { x: 0, y: 0 }]); });
  it('retains finite clipping before allocation', () => { expect(rasterizeGridRectangle({ x: -16777216, y: -16777216 }, { x: 16777216, y: 16777216 }, { width: 1, height: 1 })).toEqual([{ x: 0, y: 0 }]); });
  it('preserves pointer grid selection and tile-selection action routing', () => { expect(source).toContain('setPreview(rasterizeGridRectangle(from, point, tilemap?.infinite ? undefined'); expect(source).toContain("if (tool === 'select') { commitGridSelection(points); return; }"); });
});
