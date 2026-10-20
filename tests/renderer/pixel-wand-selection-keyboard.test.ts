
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
import { createPixelCelReader, createPixelDocument, createPixelSprite, floodPixelRegion, pixelCelForFrame, wrapPixelPoint, writePixels } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { rasterizeGridRectangle } from '../../src/common/grid-selection';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { visibleSpriteLayers } from '../../src/renderer/canvas/pixel-bitmap';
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
  expect(declarations.has('wandSelectionPoints'), 'actual typed magic-wand planner').toBe(true);
  const context = { parsePixelStampAnchor, wrapPixelPoint, rasterizeGridRectangle, floodPixelRegion: vi.fn(floodPixelRegion) };
  const plan = evaluate(code(['parsePixelShapeCoordinates', 'pixelRegionPoints', 'pixelToolLimitMessage', 'wandSelectionPoints', 'rectangleSelectionPoints']) + '\nrectangleSelectionPoints;', context);
  const opening = (patch: any = {}, wand: any = {}) => ({ kind: 'pixel', size: { width: 4, height: 4 }, ...patch, wand: { wrap: false, configurationEpoch: 0, read: (x: number, y: number) => y === 0 && x < 2 || x === 3 && y === 3 ? 1 : 4, ...wand } });
  return { context, plan, opening };
}
function fixture(wrap = false) {
  expect(declarations.has('wandSelectionPoints'), 'actual native typed magic-wand admission').toBe(true);
  expect(buttonNode, 'native typed rectangle selection').toBeDefined();
  const document = createPixelDocument('project', 'Typed selection'), sprite = createPixelSprite('Sprite', 4, 4); document.id = 'doc'; document.revision = 7; sprite.id = 'sprite'; document.pixelAssets = { sprite }; document.assetIds = ['sprite']; document.activeAssetId = 'sprite';
  const layer = sprite.layers[sprite.layerIds[0]], frameId = sprite.frameIds[0], cel = pixelCelForFrame(sprite, layer.id, frameId)!;
  writePixels(cel, [{ x: 0, y: 0, index: 1 }, { x: 1, y: 0, index: 1 }, { x: 3, y: 3, index: 1 }, { x: 2, y: 2, index: 4 }]);
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'wand', selectedEntityId: layer.id, selectedEntityIds: [layer.id], pixelIndex: 1, brushSize: 7 };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === document.activeAssetId, retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0, currentFrame = frameId; const selection = [{ x: 3, y: 3 }], selectionRef = { current: selection };
  const context: any = {
    React: { createElement, Fragment }, document, sprite, activeFrameId: frameId, selectedEntityId: layer.id, tool: 'wand',
    mountedRef: { current: true }, frameActions, frameEditRef: { current: undefined }, frameEditPending: false, rectangleSelectionOpeningRef: { current: undefined }, rectangleSelectionButtonRef: { current: null }, rectangleSelectionSourceRef: { current: undefined }, pixelSampleOpeningRef: { current: undefined }, regionPlacementOpeningRef: { current: undefined }, brushPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, currentTilePlacementOpeningRef: { current: undefined },
    useEditorStore: store, notify: vi.fn(), readFrameId: () => currentFrame, selectionRef, parsePixelStampAnchor, rasterizeGridRectangle, pixelSelectionBounds, pixelGestureContextMatches, wrapPixelPoint, floodPixelRegion, visibleSpriteLayers, celFor: pixelCelForFrame, createPixelCelReader,
    wrapEditing: wrap, wrapEditingRef: { current: wrap }, stampPlacementConfigurationEpochRef: { current: 0 },
    lassoDraftRef: { current: { points: [{ x: 0, y: 0 }] } }, setSelectionOffset: vi.fn(), setLassoPath: vi.fn(), selectionCombination: { current: 'add' },
    createId: vi.fn(() => 'opening'), setRectangleSelectionOpen: vi.fn((value: any) => { opening = value; context.rectangleSelectionOpeningRef.current = value; }),
    setSelection: vi.fn((points: { x: number; y: number }[]) => { selectionRef.current = points; }), applySelectionAction: vi.fn(),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: 'sprite', frameId: currentFrame, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: document.activeAssetId, assetId: 'sprite', frameId, entityId: layer.id, tool: 'wand' }, selection, epoch }; }),
    selectionActionCurrent: (action: any) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }),
    window: { aidraw: { acquireHumanLock: vi.fn(), releaseHumanLock: vi.fn() } },
  };
  const program = code(['currentTimelineSprite', 'isCurrentFrameSource', 'parsePixelShapeCoordinates', 'compositePixelReader', 'pixelRegionPoints', 'pixelToolLimitMessage', 'wandSelectionPoints', 'rectangleSelectionSourceLease', 'bindRectangleSelectionSource', 'rectangleSelectionCurrent', 'closeRectangleSelection', 'openRectangleSelection', 'rectangleSelectionPoints', 'rectangleSelectionError', 'previewRectangleSelection', 'confirmRectangleSelection']) + '\n({bindRectangleSelectionSource,rectangleSelectionCurrent,closeRectangleSelection,openRectangleSelection,rectangleSelectionPoints,rectangleSelectionError,previewRectangleSelection,confirmRectangleSelection});';
  const route = evaluate(program, context); expect(dialogNode, 'rectangle selection EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, rectangleSelectionOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, rectangleSelectionOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, sprite, layer, cel, state, context, route, button, native, open, dialog, publish, selectionRef, opening: () => opening, setSelection: context.setSelection, apply: context.applySelectionAction, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, replaceRoute: () => evaluate(program, { ...context }), frame: (value: string) => { currentFrame = value; }, detach: () => frameActions.detach() };
}

describe('bounded typed magic-wand planning', () => {
  it('selects only the four-connected seed component and retains exact run metadata', () => { const g = geometry(), opening = g.opening(); expect(g.plan(opening, ' +000, 000 ')).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }]); expect(opening.wand.preview).toEqual({ seed: { x: 0, y: 0 }, sourceIndex: 1, runs: [{ x: 0, y: 0, length: 2 }] }); });
  it('keeps disconnected matching pixels outside the selection', () => { const g = geometry(); expect(g.plan(g.opening(), '3,3')).toEqual([{ x: 3, y: 3 }]); });
  it('accepts transparent index zero as a connected selection', () => { const g = geometry(), opening = g.opening({}, { read: (x: number, y: number) => y === 0 && x < 2 ? 0 : 1 }); expect(g.plan(opening, '0,0')).toHaveLength(2); expect(opening.wand.preview.sourceIndex).toBe(0); });
  it.each(['', '0', '1.5,0', '1e2,0', 'NaN,0', '16777217,0', '0,-16777217'])('refuses invalid seed %j before any source read or flood allocation', raw => { const g = geometry(), read = vi.fn(() => 1); expect(() => g.plan(g.opening({}, { read }), raw)).toThrow(/whole X, Y/); expect(read).not.toHaveBeenCalled(); expect(g.context.floodPixelRegion).not.toHaveBeenCalled(); });
  it('refuses finite outside seeds before source reads', () => { const g = geometry(), read = vi.fn(() => 1); expect(() => g.plan(g.opening({}, { read }), '-1,0')).toThrow(/outside/); expect(read).not.toHaveBeenCalled(); expect(g.context.floodPixelRegion).not.toHaveBeenCalled(); });
  it('normalizes signed Wrap boundary seeds without joining opposite edges', () => { const g = geometry(), opening = g.opening({}, { wrap: true, read: (x: number, y: number) => y === 0 && (x === 0 || x === 3) ? 1 : 4 }); expect(g.plan(opening, '-16777213,16777216')).toEqual([{ x: 3, y: 0 }]); expect(opening.wand.preview.seed).toEqual({ x: 3, y: 0 }); });
  it('caches only the latest exact valid seed without reflooding for validation and preview', () => { const g = geometry(), opening = g.opening(), points = g.plan(opening, '0,0'); expect(g.plan(opening, '0,0')).toBe(points); expect(g.context.floodPixelRegion).toHaveBeenCalledOnce(); expect(g.plan(opening, '3,3')).toHaveLength(1); expect(opening.cached.value).toBe('3,3'); expect(g.context.floodPixelRegion).toHaveBeenCalledTimes(2); });
  it('refuses a real connected cell overflow without a partial cached selection', () => { const g = geometry(), opening = g.opening({ size: { width: 1001, height: 1000 } }, { read: () => 1 }); expect(() => g.plan(opening, '0,0')).toThrow(/one million cells/); expect(opening.cached).toBeUndefined(); expect(opening.wand.preview).toBeUndefined(); });
  it('refuses a real connected row-run overflow without partial points', () => { const g = geometry(), opening = g.opening({ size: { width: 520, height: 520 } }, { read: (x: number, y: number) => y % 2 === 0 || x % 2 === 0 ? 1 : 4 }); expect(() => g.plan(opening, '0,0')).toThrow(/65,536 row runs/); expect(opening.cached).toBeUndefined(); expect(opening.wand.preview).toBeUndefined(); });
});

describe('captured typed magic-wand dialogs', () => {
  it('opens the native seed action on the captured frame without editing or locking', () => { const f = fixture(), opening = f.open(); expect(text(f.button.children)).toBe('Select connected pixels at coordinates'); expect(f.button.type).toBe('button'); expect(f.dialog()).toMatchObject({ title: 'Select connected pixels at coordinates', label: 'Seed X, Y', initialValue: '0, 0', submitLabel: 'Select pixels', maxLength: 64, returnFocusRef: f.context.rectangleSelectionButtonRef }); expect(opening).toMatchObject({ kind: 'pixel', size: { width: 4, height: 4 }, wand: { wrap: false, configurationEpoch: 0 } }); expect(opening.wand.read(0, 0)).toBe(1); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled(); });
  it.each(['handled', 'detached', 'foreign', 'older-render', 'null', 'unmount', 'scope', 'revision', 'stale-sprite', 'frame', 'wrap', 'frame-edit', 'already-open', 'region-dialog', 'map'] as const)('refuses %s admission before starting a selection action', reason => {
    const f = fixture(); let native = f.native;
    if (reason === 'detached') native.isConnected = false;
    if (reason === 'foreign') native = { isConnected: true };
    if (reason === 'older-render') f.replaceRoute().bindRectangleSelectionSource(native);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'stale-sprite') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { sprite: { ...f.sprite } } };
    if (reason === 'frame') f.frame('other');
    if (reason === 'wrap') f.context.wrapEditingRef.current = true;
    if (reason === 'frame-edit') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'already-open') f.context.rectangleSelectionOpeningRef.current = {};
    if (reason === 'region-dialog') f.context.regionPlacementOpeningRef.current = {};
    if (reason === 'map') { f.context.sprite = undefined; f.context.tilemap = {}; }
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined(); expect(f.setSelection).not.toHaveBeenCalled();
  });
  it('preserves a renewed source registration after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindRectangleSelectionSource(native); f.button.ref(null); expect(f.context.rectangleSelectionButtonRef.current).toBe(native); route.openRectangleSelection({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('previews exact connected row runs and retains invalid or outside drafts', () => { const f = fixture(); f.open(); const dialog = f.dialog(), preview = dialog.preview('0,0'); expect(text(preview)).toContain('Seed 0, 0 · index 1 · 2 connected pixels · 1 row runs'); expect(nodes(preview).filter(n => n.type === 'rect')).toHaveLength(1); expect(nodes(preview).find(n => n.type === 'rect')?.props).toMatchObject({ x: 0, y: 0, width: 2, height: '1' }); expect(dialog.validate('1.5,0')).toMatch(/whole X, Y/); expect(dialog.validate('-1,0')).toMatch(/outside/); expect(f.setSelection).not.toHaveBeenCalled(); });
  it('keeps larger valid previews to counts instead of rendering over twenty thousand runs', () => { const f = fixture(), opening = f.open(); opening.size = { width: 64, height: 2000 }; opening.wand.read = (x: number, y: number) => y % 2 === 0 || x % 2 === 0 ? 1 : 4; const preview = f.dialog().preview('0,0'); expect(text(preview)).toContain('33000 row runs'); expect(text(preview)).toContain('Large selection: cell and run counts shown.'); expect(nodes(preview).some(n => n.type === 'svg')).toBe(false); });
  it('reads locked visible source layers while unrelated palette, brush and symmetry choices change', async () => { const f = fixture(); f.layer.locked = true; f.open(); f.state.pixelIndex = 200; f.state.brushSize = 500; f.state.symmetryPreferences = { mode: 'both' }; f.publish(); await f.dialog().onSubmit('0,0'); expect(f.selectionRef.current).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }]); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it.each([true, false])('uses actual visible-composite layer composition with top visibility=%s', visible => { const f = fixture(), top = { ...f.layer, id: 'top', visible }, cel = { ...f.cel, id: 'top-cel', layerId: 'top', chunks: {} }; f.sprite.layers.top = top; f.sprite.layerIds.push('top'); f.sprite.cels[cel.id] = cel; writePixels(cel, [{ x: 0, y: 0, index: 2 }]); f.open(); const preview = f.dialog().preview('0,0'); expect(text(preview)).toContain(visible ? 'index 2 · 1 connected pixels' : 'index 1 · 2 connected pixels'); });
  it.each(['tool-return', 'layer-return', 'frame', 'revision', 'wrap-return', 'selection', 'replacement', 'close', 'unmount'] as const)('refuses %s confirmation before publishing selection', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'wand'; f.publish(); }
    if (reason === 'layer-return') { f.state.selectedEntityId = 'other'; f.publish(); f.state.selectedEntityId = f.layer.id; f.publish(); }
    if (reason === 'frame') f.frame('other');
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'wrap-return') f.context.stampPlacementConfigurationEpochRef.current += 2;
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'replacement') f.context.rectangleSelectionOpeningRef.current = {};
    if (reason === 'close') f.dialog().onClose();
    if (reason === 'unmount') f.context.mountedRef.current = false;
    await expect(f.route.confirmRectangleSelection(opening, '0,0')).rejects.toThrow(/Reopen Select connected pixels/); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled();
  });
});

describe('owned local connected selection publication', () => {
  it('replaces the prior selection and obsolete drafts while preserving the entire document', async () => { const f = fixture(), before = JSON.stringify(f.document), opening = f.open(); await f.dialog().onSubmit('0,0'); expect(f.selectionRef.current).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }]); expect(f.selectionRef.current).toBe(opening.cached.points); expect(f.context.lassoDraftRef.current).toBeUndefined(); expect(f.context.setSelectionOffset).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.context.setLassoPath).toHaveBeenCalledExactlyOnceWith([]); expect(f.opening()).toBeUndefined(); expect(opening.pending).toBe(false); expect(f.state.snapshot.activeDocument).toBe(f.document); expect(JSON.stringify(f.document)).toBe(before); expect(f.lock).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('uses captured Wrap for a normalized seed without joining opposite edges', async () => { const f = fixture(true); f.open(); await f.dialog().onSubmit('-1,-1'); expect(f.selectionRef.current).toEqual([{ x: 3, y: 3 }]); expect(f.opening()).toBeUndefined(); });
  it('ignores pending submission and refuses accepted replay', async () => { const f = fixture(), opening = f.open(); opening.pending = true; await f.route.confirmRectangleSelection(opening, '0,0'); expect(f.setSelection).not.toHaveBeenCalled(); opening.pending = false; await f.route.confirmRectangleSelection(opening, '0,0'); await expect(f.route.confirmRectangleSelection(opening, '0,0')).rejects.toThrow(/Reopen/); expect(f.setSelection).toHaveBeenCalledOnce(); });
  it('preserves a replacement installed during selection publication', async () => { const f = fixture(), opening = f.open(), replacement = { ...opening, id: 'replacement' }; f.setSelection.mockImplementation((points: any) => { f.selectionRef.current = points; f.context.rectangleSelectionOpeningRef.current = replacement; }); await f.route.confirmRectangleSelection(opening, '0,0'); expect(f.context.rectangleSelectionOpeningRef.current).toBe(replacement); expect(opening.pending).toBe(false); });
  it('retains the editable current draft and clears pending after publication failure', async () => { const f = fixture(), opening = f.open(); f.setSelection.mockImplementation(() => { throw new Error('Selection publication failed'); }); await expect(f.route.confirmRectangleSelection(opening, '0,0')).rejects.toThrow(/publication failed/); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false); expect(f.apply).not.toHaveBeenCalled(); });
});

describe('unchanged connected selection controls', () => {
  it('retains four-connected region semantics', () => { const result = floodPixelRegion({ width: 2, height: 2, start: { x: 0, y: 0 }, read: (x, y) => x === y ? 1 : 0 }); expect(result).toEqual({ ok: true, runs: [{ x: 0, y: 0, length: 1 }], cellCount: 1 }); });
  it('retains finite rectangle clipping independently of wand mode', () => { expect(rasterizeGridRectangle({ x: -16777216, y: -16777216 }, { x: 16777216, y: 16777216 }, { width: 1, height: 1 })).toEqual([{ x: 0, y: 0 }]); });
  it('preserves pointer wand and selection combination routing', () => { expect(source).toContain("if (tool === 'wand' && sprite && activeFrameId)"); expect(source).toContain('else commitGridSelection(pixelRegionPoints(selected.runs));'); expect(source).toContain('setSelection(combineGridSelection(selectionRef.current, points, selectionCombination.current))'); });
});
