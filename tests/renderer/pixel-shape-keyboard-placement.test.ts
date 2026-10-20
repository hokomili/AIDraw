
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
import { applyTransaction, createId, createPixelDocument, createPixelSprite, ellipsePixels, HUMAN_ACTOR, nowIso, pixelCelForFrame, readPixel, wrapPixelPoints, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { assertPixelPreviewWork, pixelPreviewLineLength } from '../../src/common/pixel-preview';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { paletteSelectionIndex } from '../../src/common/palette-selection-index';
import { effectiveSpriteSymmetry, expandSpriteSymmetry } from '../../src/common/sprite-symmetry';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';
import { editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';
import { bresenham } from '../../src/renderer/canvas/geometry';

type Shape = 'line' | 'rectangle' | 'ellipse';
const shapes: Shape[] = ['line', 'rectangle', 'ellipse'];
const source = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8');
const ast = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, ts.VariableStatement | ts.FunctionDeclaration>();
let buttonNode: ts.JsxElement | undefined, dialogNode: ts.JsxSelfClosingElement | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const entry of node.declarationList.declarations) if (ts.isIdentifier(entry.name)) declarations.set(entry.name.text, node);
  if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindBrushPlacementSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('brushPlacementOpen.id')) dialogNode = node;
  ts.forEachChild(node, visit);
}; visit(ast);
const code = (names: string[]) => names.map(name => { expect(declarations.has(name), `actual PixelCanvas ${name}`).toBe(true); return declarations.get(name)!.getText(ast); }).join('\n');
const evaluate = (body: string, context: object) => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
const kernels = () => evaluate(code(['brushPoints', 'uniqueChanges', 'rectangleOutline', 'frameChanges']) + '\n({brushPoints,uniqueChanges,frameChanges});', { bresenham, ellipsePixels });
const parser = () => evaluate(code(['parsePixelShapeCoordinates']) + '\nparsePixelShapeCoordinates;', { parsePixelStampAnchor });
function geometry() {
  const parsePixelShapeCoordinates = parser(), k = kernels();
  const context = { ...k, parsePixelShapeCoordinates, parsePixelStampAnchor, assertPixelPreviewWork, pixelPreviewLineLength, frameChanges: vi.fn(k.frameChanges), expandSpriteSymmetry: vi.fn(expandSpriteSymmetry), wrapPixelPoints };
  const plan = evaluate(code(['brushPlacementCells']) + '\nbrushPlacementCells;', context);
  const opening = (tool: Shape, patch: any = {}) => ({ tool, stencil: k.brushPoints({ x: 0, y: 0 }, 7), diameter: 7, paletteIndex: 2, size: { width: 4, height: 4 }, wrap: false, symmetry: { mode: 'none', horizontalAxis: 1.5, verticalAxis: 1.5 }, ...patch });
  return { context, opening, plan };
}
function fixture(tool: Shape = 'line') {
  const parsePixelShapeCoordinates = parser(), document = createPixelDocument('project', 'Typed outline'), sprite = createPixelSprite('Sprite', 4, 4); document.id = 'doc'; document.revision = 7; sprite.id = 'sprite'; document.pixelAssets = { sprite }; document.assetIds = ['sprite']; document.activeAssetId = 'sprite';
  const layer = sprite.layers[sprite.layerIds[0]], frameId = sprite.frameIds[0], cel = pixelCelForFrame(sprite, layer.id, frameId)!; cel.revision = 3; document.palette[2].color = '#ff2200';
  const state: any = { snapshot: { activeDocument: document }, selectedTool: tool, selectedEntityId: layer.id, selectedEntityIds: [layer.id], pixelIndex: 2, brushSize: 7, symmetryPreferences: { mode: 'none', bindings: [] } };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === 'sprite', retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0, currentFrame = frameId; const selection: { x: number; y: number }[] = [], selectionRef = { current: selection };
  const context: any = {
    ...kernels(), React: { createElement, Fragment }, structuredClone, document, sprite, activeFrameId: frameId, selectedEntityId: layer.id, tool, brushSize: 7, pixelIndex: 2, activePaletteOverride: undefined, symmetry: effectiveSpriteSymmetry(state.symmetryPreferences, { documentId: 'doc', spriteId: 'sprite', width: 4, height: 4 }),
    mountedRef: { current: true }, frameActions, frameEditRef: { current: undefined }, frameEditPending: false, brushPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, brushPlacementButtonRef: { current: null }, brushPlacementSourceRef: { current: undefined }, wrapEditing: false, wrapEditingRef: { current: false }, stampPlacementConfigurationEpochRef: { current: 0 },
    useEditorStore: store, notify: vi.fn(), readFrameId: () => currentFrame, editableSpriteLayer, celFor: pixelCelForFrame, parsePixelShapeCoordinates, parsePixelStampAnchor, assertPixelPreviewWork, pixelPreviewLineLength, expandSpriteSymmetry, wrapPixelPoints, pixelSelectionBounds, effectiveSpriteSymmetry, paletteSelectionIndex, pixelGestureContextMatches,
    createId: vi.fn(() => 'opening'), setBrushPlacementOpen: vi.fn((value: any) => { opening = value; context.brushPlacementOpeningRef.current = value; }),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: currentFrame, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: 'sprite', assetId: 'sprite', frameId, entityId: layer.id, tool }, selection, epoch }; }),
    selectionActionCurrent: (action: any, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }, committed),
    applySelectionAction: vi.fn(async () => { const current = state.snapshot.activeDocument; state.snapshot.activeDocument = { ...current, revision: 8, pixelAssets: { sprite: { ...current.pixelAssets.sprite, revision: 1 } } }; publish(); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned-lock' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const names = ['currentTimelineSprite', 'isCurrentFrameSource', 'brushPlacementSourceLease', 'bindBrushPlacementSource', 'brushPlacementCurrent', 'closeBrushPlacement', 'openBrushPlacement', 'brushPlacementCells', 'brushPlacementError', 'previewBrushPlacement', 'paintPlacedBrush'];
  const program = code(names) + '\n({bindBrushPlacementSource,brushPlacementCurrent,closeBrushPlacement,openBrushPlacement,brushPlacementCells,brushPlacementError,previewBrushPlacement,paintPlacedBrush});'; const route = evaluate(program, context);
  expect(buttonNode, 'native captured coordinate action').toBeDefined(); expect(dialogNode, 'shared coordinate EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, brushPlacementOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, brushPlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, sprite, layer, cel, state, context, route, button, native, open, dialog, publish, opening: () => opening, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, apply: context.applySelectionAction, frame: (value: string) => { currentFrame = value; } };
}

describe('typed one-pixel sprite outlines', () => {
  it.each(['0,0;3,2', ' +002, -003 ; -004, +005 ', '-16777216,16777216;16777216,-16777216'])('parses whole start/end pairs %s', raw => { const parsed = parser()(raw); expect(parsed).toBeDefined(); expect(Number.isSafeInteger(parsed.start.x) && Number.isSafeInteger(parsed.end.y)).toBe(true); });
  it.each(['', '0,0', '0,0;1', '0,0;1.5,2', '0,0;1e2,2', '0,0;Infinity,2', '0,0;16777217,0', '0,-16777217;0,0', '0,0;1,1;2,2', '0,0 -> 1,1'])('retains invalid endpoint syntax %j as a refusal', raw => { expect(parser()(raw)).toBeUndefined(); });
  it('uses the existing line pixels without expanding a wide brush', () => { const g = geometry(); expect(g.plan(g.opening('line'), '1,1;3,1')).toEqual([{ x: 1, y: 1, index: 2 }, { x: 2, y: 1, index: 2 }, { x: 3, y: 1, index: 2 }]); });
  it('retains the inclusive rectangle outline and removes duplicated corners', () => { const g = geometry(); expect(g.plan(g.opening('rectangle'), '0,0;2,2')).toEqual([{ x: 0, y: 0, index: 2 }, { x: 1, y: 0, index: 2 }, { x: 2, y: 0, index: 2 }, { x: 2, y: 1, index: 2 }, { x: 2, y: 2, index: 2 }, { x: 1, y: 2, index: 2 }, { x: 0, y: 2, index: 2 }, { x: 0, y: 1, index: 2 }]); });
  it('uses the symmetric integer ellipse outline', () => { const g = geometry(); expect(g.plan(g.opening('ellipse'), '0,0;2,2')).toEqual([{ x: 0, y: 1, index: 2 }, { x: 1, y: 0, index: 2 }, { x: 1, y: 2, index: 2 }, { x: 2, y: 1, index: 2 }]); });
  it.each(shapes)('handles reversed/degenerate %s endpoints as a one-pixel column', tool => { const g = geometry(), cells = g.plan(g.opening(tool), '1,3;1,0'); expect([...cells].sort((a: any, b: any) => a.y - b.y)).toEqual(Array.from({ length: 4 }, (_, y) => ({ x: 1, y, index: 2 }))); });
  it('reflects before finite clipping and wraps opposite-edge line cells', () => { const g = geometry(); expect(g.plan(g.opening('line', { symmetry: { mode: 'horizontal', horizontalAxis: 0, verticalAxis: 1.5 } }), '-2,1;-1,1')).toEqual([{ x: 2, y: 1, index: 2 }, { x: 1, y: 1, index: 2 }]); expect(g.plan(g.opening('line', { wrap: true }), '-1,1;1,1')).toEqual([{ x: 3, y: 1, index: 2 }, { x: 0, y: 1, index: 2 }, { x: 1, y: 1, index: 2 }]); });
  it.each(shapes)('bounds %s authored work before rasterization or symmetry allocation', tool => { const g = geometry(); expect(() => g.plan(g.opening(tool, { symmetry: { mode: 'both', horizontalAxis: 1.5, verticalAxis: 1.5 } }), '0,0;300000,0')).toThrow(/too large/); expect(g.context.frameChanges).not.toHaveBeenCalled(); expect(g.context.expandSpriteSymmetry).not.toHaveBeenCalled(); });
});

describe('native line/rectangle/ellipse coordinate drafts', () => {
  it.each(shapes)('opens %s endpoints with captured palette/frame and no lock/edit', tool => { const f = fixture(tool), opening = f.open(), dialog = f.dialog(); expect(text(f.button.children)).toBe(`Draw ${tool} at coordinates`); expect(dialog).toMatchObject({ title: `Draw ${tool} at coordinates`, label: 'Start X, Y; end X, Y', initialValue: '0, 0; 0, 0', submitLabel: 'Draw outline', maxLength: 96, returnFocusRef: f.context.brushPlacementButtonRef }); expect(opening).toMatchObject({ tool, diameter: 1, paletteIndex: 2 }); expect(opening.stencil).toEqual([{ x: 0, y: 0 }]); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(shapes)('refuses a stale %s palette choice before the first store publication', tool => { const f = fixture(tool); f.state.pixelIndex = 1; f.open(); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined(); });
  it.each(shapes)('keeps %s independent of brush-size choices before and after opening', async tool => { const f = fixture(tool); f.state.brushSize = 50; const opening = f.open(); f.state.brushSize = 2; f.publish(); expect(opening.retired).toBe(false); await f.dialog().onSubmit('1,1;1,1'); expect(f.apply).toHaveBeenCalledOnce(); });
  it.each(shapes)('retires a transient %s palette departure', async tool => { const f = fixture(tool), opening = f.open(); f.state.pixelIndex = 1; f.publish(); f.state.pixelIndex = 2; f.publish(); expect(opening.retired).toBe(true); await expect(f.route.paintPlacedBrush(opening, '1,1;2,1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); });
  it.each(shapes)('retires a transient %s tool departure', async tool => { const f = fixture(tool), opening = f.open(); f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = tool; f.publish(); await expect(f.route.paintPlacedBrush(opening, '1,1;2,1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); });
  it('previews captured line color/endpoints and retains raw invalid/outside drafts', () => { const f = fixture(); f.open(); const dialog = f.dialog(), preview = dialog.preview('1,1;3,1'); expect(text(preview)).toContain('1px outline · from 1, 1 to 3, 1'); expect(nodes(preview).filter(node => node.type === 'rect')).toHaveLength(3); expect(nodes(preview).find(node => node.type === 'rect')?.props.fill).toBe('#ff2200'); expect(dialog.validate('1,1;1.5,2')).toMatch(/whole coordinates/); expect(dialog.validate('-3,-3;-2,-2')).toMatch(/outside/); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['wrap-return', 'frame', 'revision', 'close'] as const)('refuses %s confirmation before lock/edit', async reason => { const f = fixture(), opening = f.open(); if (reason === 'wrap-return') f.context.stampPlacementConfigurationEpochRef.current += 2; if (reason === 'frame') f.frame('other'); if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 }; if (reason === 'close') f.dialog().onClose(); await expect(f.route.paintPlacedBrush(opening, '1,1;3,1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it('keeps palette index zero as an exact line erasure payload', async () => { const f = fixture(); f.state.pixelIndex = 0; f.context.pixelIndex = 0; f.open(); expect(text(f.dialog().preview('1,1;3,1'))).toContain('Index zero erases'); await f.dialog().onSubmit('1,1;3,1'); expect(f.apply.mock.calls[0][2][0].changes).toEqual([{ x: 1, y: 1, index: 0 }, { x: 2, y: 1, index: 0 }, { x: 3, y: 1, index: 0 }]); });
});

describe('shape confirmation through the captured pixel-edit route', () => {
  it.each(shapes)('hands the %s outline to the in-memory core and restores its inverse', async tool => {
    const f = fixture(tool); writePixels(f.cel, [{ x: 0, y: 0, index: 1 }, { x: 3, y: 3, index: 4 }]); let applied!: ReturnType<typeof applyTransaction>;
    f.apply.mockImplementation(async (action: any, label: string, operations: CanvasOperation[]) => { const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: 'doc', expectedDocumentRevision: action.context.documentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; applied = applyTransaction(f.document, transaction); f.state.snapshot.activeDocument = applied.document; f.publish(); return true; });
    const opening = f.open(); await f.dialog().onSubmit('0,0;2,2'); const operation = f.apply.mock.calls[0][2][0]; expect(f.apply.mock.calls[0].slice(0, 2)).toEqual([opening.action, `Draw ${tool} at coordinates`]); expect(operation).toMatchObject({ kind: 'pixel.cel.set', spriteId: 'sprite', celId: f.cel.id, expectedRevision: 3 }); expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'pixel', assetId: 'sprite', x: 0, y: 0, width: 3, height: 3 } });
    const placed = (applied.document as PixelDocument).pixelAssets.sprite; if (placed.type !== 'sprite') throw new Error('Expected sprite'); expect(operation.changes.every((cell: any) => readPixel(placed.cels[f.cel.id], cell.x, cell.y) === 2)).toBe(true); expect(readPixel(placed.cels[f.cel.id], 3, 3)).toBe(4); const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument, sprite = restored.pixelAssets.sprite; if (sprite.type !== 'sprite') throw new Error('Expected restored sprite'); expect(operation.changes.every((cell: any) => readPixel(sprite.cels[f.cel.id], cell.x, cell.y) === readPixel(f.cel, cell.x, cell.y))).toBe(true); expect(readPixel(sprite.cels[f.cel.id], 0, 0)).toBe(1); expect(readPixel(sprite.cels[f.cel.id], 3, 3)).toBe(4); expect(f.opening()).toBeUndefined(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-lock');
  });
  it('holds outline pending ownership through lock cleanup', async () => { const f = fixture(), opening = f.open(); f.apply.mockResolvedValue(false); let release!: () => void; f.release.mockImplementation(() => new Promise<void>(resolve => { release = resolve; })); const draw = f.route.paintPlacedBrush(opening, '1,1;3,1'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(opening.pending).toBe(true); await f.route.paintPlacedBrush(opening, '1,2;3,2'); expect(f.lock).toHaveBeenCalledOnce(); release(); await expect(draw).rejects.toThrow(/not applied/); expect(opening.pending).toBe(false); });
});

describe('unchanged one-pixel shape kernels', () => {
  it('retains actual horizontal line pixels', () => { expect(bresenham(1, 1, 3, 1)).toEqual([{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }]); });
  it('retains the actual degenerate ellipse kernel', () => { expect(ellipsePixels(1, 3, 1, 0)).toEqual([{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }]); });
  it('keeps pointer shape planning and pencil/eraser coordinate drafts', () => { expect(source).toContain('setPreview(withSymmetry(frameChanges(tool, from, point)))'); expect(source).toContain('onSubmit={(value) => paintPlacedBrush(brushPlacementOpen, value)}'); });
});
