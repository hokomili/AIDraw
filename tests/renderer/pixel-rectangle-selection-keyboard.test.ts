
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
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { rasterizeGridRectangle } from '../../src/common/grid-selection';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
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
  const context = { parsePixelStampAnchor, rasterizeGridRectangle: vi.fn(rasterizeGridRectangle) };
  const plan = evaluate(code(['parsePixelShapeCoordinates', 'rectangleSelectionPoints']) + '\nrectangleSelectionPoints;', context);
  const opening = (patch: any = {}) => ({ size: { width: 4, height: 4 }, ...patch });
  return { context, plan, opening };
}
function fixture() {
  expect(buttonNode, 'native typed rectangle selection').toBeDefined();
  const document = createPixelDocument('project', 'Typed selection'), sprite = createPixelSprite('Sprite', 4, 4); document.id = 'doc'; document.revision = 7; sprite.id = 'sprite'; document.pixelAssets = { sprite }; document.assetIds = ['sprite']; document.activeAssetId = 'sprite';
  const layer = sprite.layers[sprite.layerIds[0]], frameId = sprite.frameIds[0];
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'select', selectedEntityId: layer.id, selectedEntityIds: [layer.id], pixelIndex: 1, brushSize: 7 };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === document.activeAssetId, retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0, currentFrame = frameId; const selection = [{ x: 3, y: 3 }], selectionRef = { current: selection };
  const context: any = {
    React: { createElement, Fragment }, document, sprite, activeFrameId: frameId, selectedEntityId: layer.id, tool: 'select',
    mountedRef: { current: true }, frameActions, frameEditRef: { current: undefined }, frameEditPending: false, rectangleSelectionOpeningRef: { current: undefined }, rectangleSelectionButtonRef: { current: null }, rectangleSelectionSourceRef: { current: undefined }, pixelSampleOpeningRef: { current: undefined }, regionPlacementOpeningRef: { current: undefined }, brushPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, currentTilePlacementOpeningRef: { current: undefined },
    useEditorStore: store, notify: vi.fn(), readFrameId: () => currentFrame, selectionRef, parsePixelStampAnchor, rasterizeGridRectangle, pixelSelectionBounds, pixelGestureContextMatches,
    lassoDraftRef: { current: { points: [{ x: 0, y: 0 }] } }, setSelectionOffset: vi.fn(), setLassoPath: vi.fn(), selectionCombination: { current: 'add' },
    createId: vi.fn(() => 'opening'), setRectangleSelectionOpen: vi.fn((value: any) => { opening = value; context.rectangleSelectionOpeningRef.current = value; }),
    setSelection: vi.fn((points: { x: number; y: number }[]) => { selectionRef.current = points; }), applySelectionAction: vi.fn(),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: 'sprite', frameId: currentFrame, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: document.activeAssetId, assetId: 'sprite', frameId, entityId: layer.id, tool: 'select' }, selection, epoch }; }),
    selectionActionCurrent: (action: any) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }),
    window: { aidraw: { acquireHumanLock: vi.fn(), releaseHumanLock: vi.fn() } },
  };
  const program = code(['currentTimelineSprite', 'isCurrentFrameSource', 'parsePixelShapeCoordinates', 'rectangleSelectionSourceLease', 'bindRectangleSelectionSource', 'rectangleSelectionCurrent', 'closeRectangleSelection', 'openRectangleSelection', 'rectangleSelectionPoints', 'rectangleSelectionError', 'previewRectangleSelection', 'confirmRectangleSelection']) + '\n({bindRectangleSelectionSource,rectangleSelectionCurrent,closeRectangleSelection,openRectangleSelection,rectangleSelectionPoints,rectangleSelectionError,previewRectangleSelection,confirmRectangleSelection});';
  const route = evaluate(program, context); expect(dialogNode, 'rectangle selection EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, rectangleSelectionOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, rectangleSelectionOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, sprite, layer, state, context, route, button, native, open, dialog, publish, selectionRef, opening: () => opening, setSelection: context.setSelection, apply: context.applySelectionAction, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, replaceRoute: () => evaluate(program, { ...context }), frame: (value: string) => { currentFrame = value; }, detach: () => frameActions.detach() };
}

describe('typed finite rectangle geometry', () => {
  it('uses inclusive row-major pixels for reversed endpoints', () => { const g = geometry(); expect(g.plan(g.opening(), '2,2;1,1')).toEqual([{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }]); });
  it('clips huge authored bounds before rasterization allocation', () => { const g = geometry(), points = g.plan(g.opening(), '-16777216,-16777216;16777216,16777216'); expect(points).toHaveLength(16); expect(pixelSelectionBounds(points)).toEqual({ x: 0, y: 0, width: 4, height: 4 }); });
  it('keeps degenerate endpoints as a single addressed pixel', () => { const g = geometry(); expect(g.plan(g.opening(), '1,2;1,2')).toEqual([{ x: 1, y: 2 }]); });
  it.each(['', '0,0', '0,0;1', '0,0;1.5,2', '0,0;1e2,2', '0,0;16777217,0', '0,0;1,1;2,2'])('refuses invalid endpoints %j before rasterization', raw => { const g = geometry(); expect(() => g.plan(g.opening(), raw)).toThrow(/whole coordinates/); expect(g.context.rasterizeGridRectangle).not.toHaveBeenCalled(); });
  it('refuses an entirely outside finite rectangle', () => { const g = geometry(); expect(() => g.plan(g.opening(), '-3,-3;-1,-1')).toThrow(/outside/); });
  it('refuses a clipped result above one million cells without partial selection', () => { const g = geometry(); expect(() => g.plan(g.opening({ size: { width: 1001, height: 1000 } }), '0,0;1000,999')).toThrow(/one million cells/); });
  it('caches only the latest exact draft without rerasterizing validation/preview', () => { const g = geometry(), opening = g.opening(), points = g.plan(opening, '0,0;1,1'); expect(g.plan(opening, '0,0;1,1')).toBe(points); expect(g.context.rasterizeGridRectangle).toHaveBeenCalledOnce(); expect(g.plan(opening, '2,2;2,2')).toEqual([{ x: 2, y: 2 }]); expect(opening.cached.value).toBe('2,2;2,2'); });
});

describe('native coordinate rectangle drafts', () => {
  it('opens a captured replacement selection with no document edit or lock', () => { const f = fixture(), opening = f.open(); expect(text(f.button.children)).toBe('Select rectangle at coordinates'); expect(f.button.type).toBe('button'); expect(f.dialog()).toMatchObject({ title: 'Select rectangle at coordinates', label: 'Start X, Y; end X, Y', initialValue: '0, 0; 0, 0', submitLabel: 'Select pixels', maxLength: 96, returnFocusRef: f.context.rectangleSelectionButtonRef }); expect(opening.size).toEqual({ width: 4, height: 4 }); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['handled', 'detached', 'foreign', 'older-render', 'null', 'unmount', 'scope', 'revision', 'stale-sprite', 'frame', 'frame-edit', 'already-open', 'sample-dialog', 'region-dialog'] as const)('refuses %s admission before selection changes', reason => {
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
    if (reason === 'frame-edit') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'already-open') f.context.rectangleSelectionOpeningRef.current = {};
    if (reason === 'sample-dialog') f.context.pixelSampleOpeningRef.current = {};
    if (reason === 'region-dialog') f.context.regionPlacementOpeningRef.current = {};
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined(); expect(f.setSelection).not.toHaveBeenCalled();
  });
  it('preserves renewed source registration after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindRectangleSelectionSource(native); f.button.ref(null); expect(f.context.rectangleSelectionButtonRef.current).toBe(native); route.openRectangleSelection({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('previews actual clipped bounds using one rectangle and retains invalid/outside drafts', () => { const f = fixture(); f.open(); const dialog = f.dialog(), preview = dialog.preview('-1,1;2,2'); expect(text(preview)).toContain('6 selected pixels · clipped bounds 0, 1, 3 × 2'); expect(nodes(preview).filter(n => n.type === 'rect')).toHaveLength(1); expect(nodes(preview).find(n => n.type === 'rect')?.props).toMatchObject({ x: 0, y: 1, width: 3, height: 2 }); expect(dialog.validate('0,0;1.5,2')).toMatch(/whole coordinates/); expect(dialog.validate('-3,-3;-2,-2')).toMatch(/outside/); expect(f.setSelection).not.toHaveBeenCalled(); });
  it('reads a locked source and ignores palette, brush, Wrap and symmetry choices', async () => { const f = fixture(); f.layer.locked = true; const opening = f.open(); f.state.pixelIndex = 4; f.state.brushSize = 500; f.state.symmetryPreferences = { mode: 'both', bindings: [] }; f.context.wrapEditingRef = { current: true }; f.context.stampPlacementConfigurationEpochRef = { current: 9 }; f.publish(); await f.dialog().onSubmit('-1,1;1,1'); expect(f.selectionRef.current).toEqual([{ x: 0, y: 1 }, { x: 1, y: 1 }]); expect(opening.retired).toBe(true); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['tool-return', 'frame', 'revision', 'selection', 'replacement', 'close', 'unmount'] as const)('refuses %s confirmation before selecting pixels', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'select'; f.publish(); }
    if (reason === 'frame') f.frame('other');
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'replacement') f.context.rectangleSelectionOpeningRef.current = {};
    if (reason === 'close') f.dialog().onClose();
    if (reason === 'unmount') f.context.mountedRef.current = false;
    await expect(f.route.confirmRectangleSelection(opening, '0,0;1,1')).rejects.toThrow(/Reopen/); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled();
  });
});

describe('owned local selection publication', () => {
  it('replaces prior selection independently of a stale pointer combination and preserves the entire document', async () => { const f = fixture(), before = JSON.stringify(f.document), opening = f.open(); await f.dialog().onSubmit('0,0;1,1'); expect(f.selectionRef.current).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]); expect(f.context.lassoDraftRef.current).toBeUndefined(); expect(f.context.setSelectionOffset).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.context.setLassoPath).toHaveBeenCalledExactlyOnceWith([]); expect(f.opening()).toBeUndefined(); expect(opening.pending).toBe(false); expect(f.state.snapshot.activeDocument).toBe(f.document); expect(JSON.stringify(f.document)).toBe(before); expect(f.lock).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('accepts its own selection reference when deciding whether to close', async () => { const f = fixture(), opening = f.open(), original = opening.action.selection; await f.route.confirmRectangleSelection(opening, '1,1;1,1'); expect(f.selectionRef.current).not.toBe(original); expect(f.selectionRef.current).toBe(opening.cached.points); expect(f.opening()).toBeUndefined(); });
  it('ignores pending entry and rejects replay after accepted publication', async () => { const f = fixture(), opening = f.open(); opening.pending = true; await f.route.confirmRectangleSelection(opening, '0,0;1,1'); expect(f.setSelection).not.toHaveBeenCalled(); opening.pending = false; await f.route.confirmRectangleSelection(opening, '0,0;1,1'); await expect(f.route.confirmRectangleSelection(opening, '0,0;1,1')).rejects.toThrow(/Reopen/); expect(f.setSelection).toHaveBeenCalledOnce(); });
  it('preserves a replacement after synchronous selection publication', async () => { const f = fixture(), opening = f.open(), replacement = { ...opening, id: 'replacement' }; f.setSelection.mockImplementation((points: any) => { f.selectionRef.current = points; f.context.rectangleSelectionOpeningRef.current = replacement; }); await f.route.confirmRectangleSelection(opening, '0,0;1,1'); expect(f.context.rectangleSelectionOpeningRef.current).toBe(replacement); expect(opening.pending).toBe(false); });
  it('retains the editable draft and clears pending after a setter failure', async () => { const f = fixture(), opening = f.open(); f.setSelection.mockImplementation(() => { throw new Error('Selection publication failed'); }); await expect(f.route.confirmRectangleSelection(opening, '0,0;1,1')).rejects.toThrow(/publication failed/); expect(opening.pending).toBe(false); expect(f.opening()).toBe(opening); expect(f.apply).not.toHaveBeenCalled(); });
});

describe('unchanged rectangle selection kernels', () => {
  it('retains finite clipping before allocation', () => { expect(rasterizeGridRectangle({ x: -16777216, y: -16777216 }, { x: 16777216, y: 16777216 }, { width: 1, height: 1 })).toEqual([{ x: 0, y: 0 }]); });
  it('retains the one-million-cell rectangle ceiling', () => { expect(() => rasterizeGridRectangle({ x: 0, y: 0 }, { x: 1000, y: 999 })).toThrow(/one million cells/); });
  it('preserves pointer grid rasterization and combination semantics', () => { expect(source).toContain('setPreview(rasterizeGridRectangle(from, point'); expect(source).toContain('setSelection(combineGridSelection(selectionRef.current, points, selectionCombination.current))'); });
});
