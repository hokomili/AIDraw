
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
import { createPixelCelReader, createPixelDocument, createPixelSprite, pixelCelForFrame, wrapPixelPoint, writePixels } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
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
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindPixelSampleSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('pixelSampleOpen.id')) dialogNode = node;
  ts.forEachChild(node, visit);
}; visit(ast);
const code = (names: string[]) => names.map(name => { expect(declarations.has(name), 'actual PixelCanvas ' + name).toBe(true); return declarations.get(name)!.getText(ast); }).join('\n');
const evaluate = (body: string, context: object) => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
function geometry() {
  const value = evaluate(code(['pixelSampleValue']) + '\npixelSampleValue;', { parsePixelStampAnchor, wrapPixelPoint });
  const opening = (patch: any = {}) => ({ size: { width: 4, height: 4 }, wrap: false, paletteLength: 3, colors: ['#00000000', '#112233ff', '#ff220080'], read: vi.fn(() => 2), ...patch });
  return { value, opening };
}
function fixture() {
  expect(buttonNode, 'native typed color-sampling command').toBeDefined();
  const document = createPixelDocument('project', 'Typed sample'), sprite = createPixelSprite('Sprite', 4, 4); document.id = 'doc'; document.revision = 7; sprite.id = 'sprite'; document.pixelAssets = { sprite }; document.assetIds = ['sprite']; document.activeAssetId = 'sprite'; document.palette[2].color = '#ff220080';
  const layer = sprite.layers[sprite.layerIds[0]], frameId = sprite.frameIds[0], cel = pixelCelForFrame(sprite, layer.id, frameId)!;
  writePixels(cel, [{ x: 0, y: 0, index: 2 }, { x: 3, y: 3, index: 4 }]);
  const state: any = { snapshot: { activeDocument: document }, selectedTool: 'eyedropper', selectedEntityId: layer.id, selectedEntityIds: [layer.id], pixelIndex: 1, primaryColor: '#123456', brushSize: 7 };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === document.activeAssetId, retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  state.setColor = vi.fn((color: string) => { state.primaryColor = color; publish(); });
  let opening: any, epoch = 0, currentFrame = frameId; const selection: { x: number; y: number }[] = [], selectionRef = { current: selection };
  const context: any = {
    React: { createElement, Fragment }, document, sprite, activeFrameId: frameId, selectedEntityId: layer.id, tool: 'eyedropper', activePaletteOverride: undefined,
    mountedRef: { current: true }, frameActions, frameEditRef: { current: undefined }, frameEditPending: false, pixelSampleOpeningRef: { current: undefined }, pixelSampleButtonRef: { current: null }, pixelSampleSourceRef: { current: undefined }, regionPlacementOpeningRef: { current: undefined }, brushPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, currentTilePlacementOpeningRef: { current: undefined },
    wrapEditing: false, wrapEditingRef: { current: false }, stampPlacementConfigurationEpochRef: { current: 0 }, useEditorStore: store, notify: vi.fn(), readFrameId: () => currentFrame,
    visibleSpriteLayers, celFor: pixelCelForFrame, createPixelCelReader, parsePixelStampAnchor, wrapPixelPoint, pixelGestureContextMatches,
    createId: vi.fn(() => 'opening'), setPixelSampleOpen: vi.fn((value: any) => { opening = value; context.pixelSampleOpeningRef.current = value; }),
    setPixelIndex: vi.fn((index: number) => { state.pixelIndex = index; publish(); }), applySelectionAction: vi.fn(),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: 'sprite', frameId: currentFrame, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: document.activeAssetId, assetId: 'sprite', frameId, entityId: layer.id, tool: 'eyedropper' }, selection, epoch }; }),
    selectionActionCurrent: (action: any) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }),
    window: { aidraw: { acquireHumanLock: vi.fn(), releaseHumanLock: vi.fn() } },
  };
  const program = code(['currentTimelineSprite', 'isCurrentFrameSource', 'compositePixelReader', 'pixelSampleSourceLease', 'bindPixelSampleSource', 'pixelSampleCurrent', 'closePixelSample', 'openPixelSample', 'pixelSampleValue', 'pixelSampleError', 'previewPixelSample', 'confirmPixelSample']) + '\n({bindPixelSampleSource,pixelSampleCurrent,closePixelSample,openPixelSample,pixelSampleValue,pixelSampleError,previewPixelSample,confirmPixelSample});';
  const route = evaluate(program, context); expect(dialogNode, 'typed sample EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, pixelSampleOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, pixelSampleOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, sprite, layer, cel, state, context, route, button, native, open, dialog, publish, selectionRef, opening: () => opening, setIndex: context.setPixelIndex, setColor: state.setColor, apply: context.applySelectionAction, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, replaceRoute: () => evaluate(program, { ...context }), frame: (value: string) => { currentFrame = value; }, detach: () => frameActions.detach() };
}

describe('strict typed pixel sampling', () => {
  it('reads an exact captured palette slot and RGBA color', () => { const g = geometry(), opening = g.opening(); expect(g.value(opening, ' +002, 003 ')).toEqual({ point: { x: 2, y: 3 }, index: 2, color: '#ff220080' }); expect(opening.read).toHaveBeenCalledExactlyOnceWith(2, 3); });
  it.each(['', '0', '1.5,0', '1e2,0', 'NaN,0', '16777217,0', '0,-16777217'])('refuses invalid seed %j before source reads', raw => { const g = geometry(), opening = g.opening(); expect(() => g.value(opening, raw)).toThrow(/whole X, Y/); expect(opening.read).not.toHaveBeenCalled(); });
  it('rejects finite outside pixels and normalizes Wrap coordinates', () => { const g = geometry(), opening = g.opening(); expect(() => g.value(opening, '-1,-1')).toThrow(/outside/); expect(opening.read).not.toHaveBeenCalled(); expect(g.value(g.opening({ wrap: true }), '-1,-1').point).toEqual({ x: 3, y: 3 }); });
  it.each([-1, 1.5, NaN, 3])('refuses unavailable sampled index %s without substituting a color', index => { const g = geometry(); expect(() => g.value(g.opening({ read: () => index }), '0,0')).toThrow(/index is unavailable/); });
  it('refuses an unavailable captured palette color', () => { const g = geometry(); expect(() => g.value(g.opening({ colors: [] }), '0,0')).toThrow(/color is unavailable/); });
  it('keeps transparent palette index zero as an exact sample', () => { const g = geometry(); expect(g.value(g.opening({ read: () => 0 }), '0,0')).toMatchObject({ index: 0, color: '#00000000' }); });
});

describe('native sample coordinate drafts', () => {
  it('opens the exact palette-choice dialog without writing or taking a lock', () => { const f = fixture(), opening = f.open(); expect(text(f.button.children)).toBe('Sample color at coordinates'); expect(f.button.type).toBe('button'); expect(f.dialog()).toMatchObject({ title: 'Sample color at coordinates', label: 'Pixel (X, Y)', initialValue: '0, 0', submitLabel: 'Use palette index', maxLength: 48, returnFocusRef: f.context.pixelSampleButtonRef }); expect(opening.action.context).toMatchObject({ documentId: 'doc', documentRevision: 7, assetId: 'sprite', tool: 'eyedropper' }); expect(f.setIndex).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['handled', 'detached', 'foreign', 'older-render', 'null', 'unmount', 'scope', 'revision', 'stale-sprite', 'frame', 'wrap', 'frame-edit', 'already-open', 'region-dialog'] as const)('refuses %s admission before reading or changing choices', reason => {
    const f = fixture(); let native = f.native;
    if (reason === 'detached') native.isConnected = false;
    if (reason === 'foreign') native = { isConnected: true };
    if (reason === 'older-render') f.replaceRoute().bindPixelSampleSource(native);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'stale-sprite') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { sprite: { ...f.sprite } } };
    if (reason === 'frame') f.frame('other');
    if (reason === 'wrap') f.context.wrapEditingRef.current = true;
    if (reason === 'frame-edit') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'already-open') f.context.pixelSampleOpeningRef.current = {};
    if (reason === 'region-dialog') f.context.regionPlacementOpeningRef.current = {};
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined(); expect(f.setIndex).not.toHaveBeenCalled();
  });
  it('preserves renewed source registration after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindPixelSampleSource(native); f.button.ref(null); expect(f.context.pixelSampleButtonRef.current).toBe(native); route.openPixelSample({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('previews the captured alpha color and raw invalid/outside refusals', () => { const f = fixture(); f.open(); const dialog = f.dialog(), preview = dialog.preview('0,0'); expect(text(preview)).toContain('palette index 2'); expect(nodes(preview).find(n => n.props.className === 'palette-swatch')?.props.style.background).toBe('#ff220080'); expect(dialog.validate('1.5,0')).toMatch(/whole X, Y/); expect(dialog.validate('-1,0')).toMatch(/outside/); expect(f.setIndex).not.toHaveBeenCalled(); });
  it('samples a locked layer and permits unrelated palette/brush choices', async () => { const f = fixture(); f.layer.locked = true; const opening = f.open(); f.state.pixelIndex = 4; f.state.brushSize = 500; f.publish(); expect(opening.retired).toBe(false); await f.dialog().onSubmit('0,0'); expect(f.setIndex).toHaveBeenCalledExactlyOnceWith(2); expect(f.setColor).toHaveBeenCalledExactlyOnceWith('#ff2200'); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('reads top visible pixels while retaining the captured frame palette override', async () => { const f = fixture(), top = { ...f.layer, id: 'top' }, cel = { ...f.cel, id: 'top-cel', layerId: 'top', chunks: {} }; f.sprite.layers.top = top; f.sprite.layerIds.push('top'); f.sprite.cels[cel.id] = cel; writePixels(cel, [{ x: 0, y: 0, index: 4 }]); const palette = structuredClone(f.document.palette); palette[4].color = '#aabbcc80'; f.context.activePaletteOverride = palette; f.open(); expect(text(f.dialog().preview('0,0'))).toContain('palette index 4'); await f.dialog().onSubmit('0,0'); expect(f.setIndex).toHaveBeenCalledExactlyOnceWith(4); expect(f.setColor).toHaveBeenCalledExactlyOnceWith('#aabbcc'); });
  it.each(['tool-return', 'wrap-return', 'frame', 'revision', 'selection', 'replacement', 'close', 'unmount'] as const)('refuses %s confirmation before changing either palette choice', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'eyedropper'; f.publish(); }
    if (reason === 'wrap-return') f.context.stampPlacementConfigurationEpochRef.current += 2;
    if (reason === 'frame') f.frame('other');
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'replacement') f.context.pixelSampleOpeningRef.current = {};
    if (reason === 'close') f.dialog().onClose();
    if (reason === 'unmount') f.context.mountedRef.current = false;
    await expect(f.route.confirmPixelSample(opening, '0,0')).rejects.toThrow(/Reopen/); expect(f.setIndex).not.toHaveBeenCalled(); expect(f.setColor).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled();
  });
});

describe('palette-choice confirmation without document mutation', () => {
  it.each(['0,0', '1,1'])('selects colored/clear sample %s and leaves the entire source document exact', async coordinate => { const f = fixture(), before = JSON.stringify(f.document), opening = f.open(); await f.dialog().onSubmit(coordinate); expect(f.state.pixelIndex).toBe(coordinate === '0,0' ? 2 : 0); expect(f.state.primaryColor).toBe(coordinate === '0,0' ? '#ff2200' : '#000000'); expect(f.state.snapshot.activeDocument).toBe(f.document); expect(JSON.stringify(f.document)).toBe(before); expect(f.opening()).toBeUndefined(); expect(opening.pending).toBe(false); expect(f.lock).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('prevents pending/replayed confirmations from repeating the palette action', async () => { const f = fixture(), opening = f.open(); opening.pending = true; await f.route.confirmPixelSample(opening, '0,0'); expect(f.setIndex).not.toHaveBeenCalled(); opening.pending = false; await f.route.confirmPixelSample(opening, '0,0'); await expect(f.route.confirmPixelSample(opening, '0,0')).rejects.toThrow(/Reopen/); expect(f.setIndex).toHaveBeenCalledOnce(); expect(f.setColor).toHaveBeenCalledOnce(); });
  it('does not update the shared color or close a replacement after synchronous palette-index publication', async () => { const f = fixture(), opening = f.open(), replacement = { ...opening, id: 'replacement' }; f.setIndex.mockImplementation((index: number) => { f.state.pixelIndex = index; f.context.pixelSampleOpeningRef.current = replacement; f.publish(); }); await f.route.confirmPixelSample(opening, '0,0'); expect(f.setColor).not.toHaveBeenCalled(); expect(f.context.pixelSampleOpeningRef.current).toBe(replacement); expect(opening.pending).toBe(false); });
  it('keeps a newer opening after synchronous shared-color publication', async () => { const f = fixture(), opening = f.open(), replacement = { ...opening, id: 'replacement' }; f.setColor.mockImplementation((color: string) => { f.state.primaryColor = color; f.context.pixelSampleOpeningRef.current = replacement; f.publish(); }); await f.route.confirmPixelSample(opening, '0,0'); expect(f.setIndex).toHaveBeenCalledOnce(); expect(f.context.pixelSampleOpeningRef.current).toBe(replacement); expect(opening.pending).toBe(false); });
  it('clears pending after an uncertain setter failure and retains the editable draft', async () => { const f = fixture(), opening = f.open(); f.setColor.mockImplementation(() => { throw new Error('Choice publication failed'); }); await expect(f.route.confirmPixelSample(opening, '0,0')).rejects.toThrow(/publication failed/); expect(opening.pending).toBe(false); expect(f.opening()).toBe(opening); expect(f.apply).not.toHaveBeenCalled(); });
});

describe('unchanged sampling kernels', () => {
  it('retains signed coordinate parsing', () => { expect(parsePixelStampAnchor(' +002, -003 ')).toEqual({ x: 2, y: -3 }); expect(parsePixelStampAnchor('1.5,0')).toBeUndefined(); });
  it('retains transparent empty-cel reading', () => { const sprite = createPixelSprite('Empty', 1, 1), cel = pixelCelForFrame(sprite, sprite.layerIds[0], sprite.frameIds[0])!; expect(createPixelCelReader(cel)(0, 0)).toBe(0); });
  it('retains pointer index and shared RGB paint-color updates', () => { expect(source).toContain('const value = pixelAt(sprite, activeFrameId, spritePoint.x, spritePoint.y)'); expect(source).toContain('if (color) useEditorStore.getState().setColor(color.slice(0, 7))'); });
});
