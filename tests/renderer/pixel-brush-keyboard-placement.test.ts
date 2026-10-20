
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
import { applyTransaction, createId, createPixelDocument, createPixelSprite, HUMAN_ACTOR, nowIso, pixelCelForFrame, readPixel, wrapPixelPoints, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { assertPixelPreviewWork } from '../../src/common/pixel-preview';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { paletteSelectionIndex } from '../../src/common/palette-selection-index';
import { effectiveSpriteSymmetry, expandSpriteSymmetry } from '../../src/common/sprite-symmetry';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';
import { editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';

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
const kernels = () => evaluate(code(['brushPoints', 'uniqueChanges']) + '\n({brushPoints,uniqueChanges});', {});
function geometry() {
  const k = kernels(), context = { ...k, parsePixelStampAnchor, assertPixelPreviewWork, expandSpriteSymmetry: vi.fn(expandSpriteSymmetry), wrapPixelPoints };
  const plan = evaluate(code(['brushPlacementCells']) + '\nbrushPlacementCells;', context);
  const opening = (diameter = 1, patch: any = {}) => ({ stencil: k.brushPoints({ x: 0, y: 0 }, diameter), diameter, paletteIndex: 2, size: { width: 4, height: 4 }, wrap: false, symmetry: { mode: 'none', horizontalAxis: 1.5, verticalAxis: 1.5, source: 'centered-default' }, ...patch });
  return { plan, opening, context };
}
function fixture(tool: 'pencil' | 'eraser' = 'pencil', diameter = 1) {
  const document = createPixelDocument('project', 'Typed brush'), sprite = createPixelSprite('Sprite', 4, 4); document.id = 'doc'; document.revision = 7; sprite.id = 'sprite'; document.pixelAssets = { sprite }; document.assetIds = ['sprite']; document.activeAssetId = 'sprite';
  const layer = sprite.layers[sprite.layerIds[0]], frameId = sprite.frameIds[0], cel = pixelCelForFrame(sprite, layer.id, frameId)!; cel.revision = 3; document.palette[2].color = '#ff2200';
  const state: any = { snapshot: { activeDocument: document }, selectedTool: tool, selectedEntityId: layer.id, selectedEntityIds: [layer.id], pixelIndex: 2, brushSize: diameter, symmetryPreferences: { mode: 'none', bindings: [] } };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === 'sprite', retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0, currentFrame = frameId; const selection: { x: number; y: number }[] = [], selectionRef = { current: selection };
  const context: any = {
    ...kernels(), React: { createElement, Fragment }, structuredClone, document, sprite, activeFrameId: frameId, selectedEntityId: layer.id, tool, brushSize: diameter, pixelIndex: 2, activePaletteOverride: undefined, symmetry: effectiveSpriteSymmetry(state.symmetryPreferences, { documentId: 'doc', spriteId: 'sprite', width: 4, height: 4 }),
    mountedRef: { current: true }, frameActions, frameEditRef: { current: undefined }, frameEditPending: false, brushPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, brushPlacementButtonRef: { current: null }, brushPlacementSourceRef: { current: undefined }, wrapEditing: false, wrapEditingRef: { current: false }, stampPlacementConfigurationEpochRef: { current: 0 },
    useEditorStore: store, notify: vi.fn(), readFrameId: () => currentFrame, editableSpriteLayer, celFor: pixelCelForFrame, parsePixelStampAnchor, assertPixelPreviewWork, expandSpriteSymmetry, wrapPixelPoints, pixelSelectionBounds, effectiveSpriteSymmetry, paletteSelectionIndex, pixelGestureContextMatches,
    createId: vi.fn(() => 'opening'), setBrushPlacementOpen: vi.fn((value: any) => { opening = value; context.brushPlacementOpeningRef.current = value; }),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: currentFrame, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: 'sprite', assetId: 'sprite', frameId, entityId: layer.id, tool }, selection, epoch }; }),
    selectionActionCurrent: (action: any, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }, committed),
    applySelectionAction: vi.fn(async () => { const current = state.snapshot.activeDocument; state.snapshot.activeDocument = { ...current, revision: 8, pixelAssets: { sprite: { ...current.pixelAssets.sprite, revision: 1 } } }; publish(); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned-lock' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const names = ['currentTimelineSprite', 'isCurrentFrameSource', 'brushPlacementSourceLease', 'bindBrushPlacementSource', 'brushPlacementCurrent', 'closeBrushPlacement', 'openBrushPlacement', 'brushPlacementCells', 'brushPlacementError', 'previewBrushPlacement', 'paintPlacedBrush'];
  const program = code(names) + '\n({bindBrushPlacementSource,brushPlacementCurrent,closeBrushPlacement,openBrushPlacement,brushPlacementCells,brushPlacementError,previewBrushPlacement,paintPlacedBrush});'; const route = evaluate(program, context);
  expect(buttonNode, 'native brush coordinate action').toBeDefined(); expect(dialogNode, 'shared brush EntryDialog').toBeDefined();
  const renderButton = () => evaluate(buttonNode!.getText(ast), { ...context, ...route, brushPlacementOpen: opening }).props;
  const button = renderButton(), native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, brushPlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, sprite, layer, frameId, cel, state, context, route, button, native, open, dialog, renderButton, publish, opening: () => opening, selectionRef, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, apply: context.applySelectionAction,
    replaceRoute: () => evaluate(program, { ...context }), frame: (value: string) => { currentFrame = value; }, detach: () => frameActions.detach() };
}

describe('one typed sprite brush footprint uses the existing pencil stencil', () => {
  it('uses the current brush center and exact circle stencil before clipping', () => { const g = geometry(); expect(g.plan(g.opening(3), '2, 2')).toEqual(Array.from({ length: 9 }, (_, i) => ({ x: 1 + i % 3, y: 1 + Math.floor(i / 3), index: 2 }))); });
  it('clips final symmetric points and supports signed Wrap centers', () => { const g = geometry(); expect(g.plan(g.opening(1, { symmetry: { mode: 'horizontal', horizontalAxis: 0, verticalAxis: 1.5 } }), '-1, 1')).toEqual([{ x: 1, y: 1, index: 2 }]); expect(g.plan(g.opening(2, { wrap: true }), '-1, -1')).toEqual([{ x: 3, y: 3, index: 2 }, { x: 0, y: 3, index: 2 }, { x: 3, y: 0, index: 2 }, { x: 0, y: 0, index: 2 }]); });
  it('keeps eraser payload zero and deduplicates opposite-edge collisions', () => { const g = geometry(); expect(g.plan(g.opening(3, { paletteIndex: 0, size: { width: 1, height: 1 }, wrap: true }), '0, 0')).toEqual([{ x: 0, y: 0, index: 0 }]); });
  it('accepts the existing large brush range without imposing a stamp-library cell limit', () => { const g = geometry(); const cells = g.plan(g.opening(500, { size: { width: 500, height: 500 } }), '249, 249'); expect(cells.length).toBeGreaterThan(65536); expect(cells.every((cell: any) => cell.x >= 0 && cell.y >= 0 && cell.x < 500 && cell.y < 500)).toBe(true); });
  it('bounds symmetric authored work before expanding it', () => { const g = geometry(), opening = g.opening(1, { stencil: Array.from({ length: 250001 }, () => ({ x: 0, y: 0 })), symmetry: { mode: 'both', horizontalAxis: 1.5, verticalAxis: 1.5 } }); expect(() => g.plan(opening, '1, 1')).toThrow(/too large/); expect(g.context.expandSpriteSymmetry).not.toHaveBeenCalled(); });
  it.each(['', '1', '1.5,0', '1e2,0', 'Infinity,0', '16777217,0', '0,-16777217'])('refuses an invalid typed center %j', raw => { const g = geometry(); expect(() => g.plan(g.opening(), raw)).toThrow(/whole X, Y/); });
});

describe('native pencil and eraser coordinate dialogs', () => {
  it.each(['pencil', 'eraser'] as const)('opens the %s native draft without a lock/edit and forwards focus', tool => { const f = fixture(tool, 5), opening = f.open(), dialog = f.dialog(); expect(f.button.type).toBe('button'); expect(f.button.disabled).not.toBe(true); expect(text(f.button.children)).toBe(tool === 'eraser' ? 'Erase at coordinates' : 'Paint at coordinates'); expect(dialog).toMatchObject({ title: tool === 'eraser' ? 'Erase at coordinates' : 'Paint at coordinates', label: 'Center (X, Y)', initialValue: '0, 0', submitLabel: tool === 'eraser' ? 'Erase pixels' : 'Paint pixels', returnFocusRef: f.context.brushPlacementButtonRef }); expect(opening.stencil).toHaveLength(21); expect(opening.paletteIndex).toBe(tool === 'eraser' ? 0 : 2); expect(f.context.beginSelectionAction).toHaveBeenCalledOnce(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['handled', 'detached', 'foreign', 'old-render', 'null', 'unmount', 'scope', 'frame', 'revision', 'layer', 'tool', 'pending-frame', 'readonly', 'already-open', 'stamp-open', 'map-stamp-open', 'brush-choice', 'palette-choice', 'axes-choice', 'wrap-choice', 'invalid-size'] as const)('refuses %s opening before capturing an action', reason => {
    const f = fixture(); let native = f.native;
    if (reason === 'detached') native.isConnected = false;
    if (reason === 'foreign') native = { isConnected: true };
    if (reason === 'old-render') f.replaceRoute().bindBrushPlacementSource(native);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'frame') f.frame('other');
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'layer') f.state.selectedEntityId = 'other';
    if (reason === 'tool') f.state.selectedTool = 'stamp';
    if (reason === 'pending-frame') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'readonly') f.layer.locked = true;
    if (reason === 'already-open') f.context.brushPlacementOpeningRef.current = {};
    if (reason === 'stamp-open') f.context.stampPlacementOpeningRef.current = {};
    if (reason === 'map-stamp-open') f.context.tileStampPlacementOpeningRef.current = {};
    if (reason === 'brush-choice') f.state.brushSize = 2;
    if (reason === 'palette-choice') f.state.pixelIndex = 1;
    if (reason === 'axes-choice') f.state.symmetryPreferences = { mode: 'both', bindings: [] };
    if (reason === 'wrap-choice') f.context.wrapEditingRef.current = true;
    if (reason === 'invalid-size') { f.state.brushSize = NaN; f.context.brushSize = NaN; }
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.context.setBrushPlacementOpen).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled();
  });
  it('preserves replacement source and focus after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindBrushPlacementSource(native); f.button.ref(null); expect(f.context.brushPlacementButtonRef.current).toBe(native); route.openBrushPlacement({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('previews the captured color and retains invalid/outside centers without edits', () => { const f = fixture(); f.open(); const dialog = f.dialog(), preview = dialog.preview('1, 2'); expect(nodes(preview).find(node => node.type === 'rect')?.props).toMatchObject({ x: 1, y: 2, fill: '#ff2200' }); expect(text(preview)).toContain('center 1, 2'); expect(text(preview)).toContain('Palette index 2'); expect(dialog.validate('1.5, 0')).toMatch(/whole X, Y/); expect(dialog.validate('-2, -2')).toMatch(/outside/); expect(f.apply).not.toHaveBeenCalled(); });
  it('previews erasure and bounds large SVG footprints', () => { const erased = fixture('eraser'); erased.open(); expect(text(erased.dialog().preview('1, 1'))).toContain('Index zero erases'); const f = fixture('pencil', 500); f.sprite.width = 500; f.sprite.height = 500; f.context.symmetry = effectiveSpriteSymmetry(f.state.symmetryPreferences, { documentId: 'doc', spriteId: 'sprite', width: 500, height: 500 }); f.open(); const preview = f.dialog().preview('249, 249'); expect(nodes(preview).filter(node => node.type === 'rect')).toHaveLength(0); expect(text(preview)).toContain('Large footprint'); });
  it.each(['brush', 'palette', 'mode', 'axes'] as const)('permanently retires a transient %s change before React repaint', async choice => {
    const f = fixture(), opening = f.open();
    if (choice === 'brush') f.state.brushSize = 2;
    if (choice === 'palette') f.state.pixelIndex = 1;
    if (choice === 'mode') f.state.symmetryPreferences = { mode: 'both', bindings: [] };
    if (choice === 'axes') f.state.symmetryPreferences = { mode: 'none', bindings: [{ documentId: 'doc', spriteId: 'sprite', width: 4, height: 4, horizontalAxis: 2, verticalAxis: 1.5 }] };
    f.publish(); f.state.brushSize = 1; f.state.pixelIndex = 2; f.state.symmetryPreferences = { mode: 'none', bindings: [] }; f.publish(); expect(opening.retired).toBe(true); await expect(f.route.paintPlacedBrush(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled();
  });
  it('keeps eraser independent of palette choice and permits unchanged rounded diameter', async () => { const f = fixture('eraser'), opening = f.open(); f.state.pixelIndex = 1; f.state.brushSize = 1.2; f.publish(); expect(opening.retired).toBe(false); await f.route.paintPlacedBrush(opening, '1, 1'); expect(f.apply).toHaveBeenCalledOnce(); });
  it.each(['wrap-return', 'tool-return', 'frame', 'revision', 'selection', 'pending-frame', 'unmount', 'replacement', 'close'] as const)('refuses a %s Paint before lock/edit', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'wrap-return') f.context.stampPlacementConfigurationEpochRef.current += 2;
    if (reason === 'tool-return') { f.state.selectedTool = 'stamp'; f.publish(); f.state.selectedTool = 'pencil'; f.publish(); }
    if (reason === 'frame') f.frame('other');
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'pending-frame') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'replacement') f.context.brushPlacementOpeningRef.current = {};
    if (reason === 'close') f.route.closeBrushPlacement(opening);
    await expect(f.route.paintPlacedBrush(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('cancels only its own draft and removes its choice subscription', () => { const f = fixture(), old = f.open(); f.dialog().onClose(); expect(old.unsubscribe).toHaveBeenCalledOnce(); expect(f.opening()).toBeUndefined(); const current = f.open(); f.route.closeBrushPlacement(old); expect(f.opening()).toBe(current); expect(f.apply).not.toHaveBeenCalled(); });
});

describe('explicit brush Paint uses the captured cel and lock lifetime', () => {
  it.each(['pencil', 'eraser'] as const)('dispatches one exact %s cel edit with captured revisions', async tool => { const f = fixture(tool), opening = f.open(); await f.dialog().onSubmit('1, 2'); expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'pixel', assetId: 'sprite', x: 1, y: 2, width: 1, height: 1 } }); expect(f.apply).toHaveBeenCalledExactlyOnceWith(opening.action, tool === 'eraser' ? 'Erase at coordinates' : 'Paint at coordinates', [{ kind: 'pixel.cel.set', spriteId: 'sprite', celId: f.cel.id, changes: [{ x: 1, y: 2, index: tool === 'eraser' ? 0 : 2 }], expectedRevision: 3 }]); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-lock'); expect(f.opening()).toBeUndefined(); expect(opening.pending).toBe(false); });
  it('holds pending ownership through cleanup and releases a late cancelled lock', async () => {
    const f = fixture(), opening = f.open(); f.apply.mockResolvedValue(false); let release!: () => void; f.release.mockImplementation(() => new Promise<void>(resolve => { release = resolve; })); const pending = f.route.paintPlacedBrush(opening, '1, 1'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(opening.pending).toBe(true); await f.route.paintPlacedBrush(opening, '2, 2'); expect(f.lock).toHaveBeenCalledOnce(); release(); await expect(pending).rejects.toThrow(/not applied/); expect(opening.pending).toBe(false);
    const late = fixture(), old = late.open(); let resolve!: (value: any) => void; late.lock.mockImplementation(() => new Promise(yes => { resolve = yes; })); const paint = late.route.paintPlacedBrush(old, '1, 1'); late.route.closeBrushPlacement(old); resolve({ acquired: true, lockId: 'late-lock' }); await expect(paint).rejects.toThrow(/Reopen/); expect(late.apply).not.toHaveBeenCalled(); expect(late.release).toHaveBeenCalledExactlyOnceWith('late-lock');
  });
  it.each(['denied', 'denied-owned-id', 'transport', 'apply-false', 'apply-throw', 'no-cel'] as const)('retains the draft after %s without duplicate dispatch', async reason => { const f = fixture(), opening = f.open(); if (reason === 'denied') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy' }); if (reason === 'denied-owned-id') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy', lockId: 'denied-id' }); if (reason === 'transport') f.lock.mockRejectedValue(new Error('Unknown lock outcome')); if (reason === 'apply-false') f.apply.mockResolvedValue(false); if (reason === 'apply-throw') f.apply.mockRejectedValue(new Error('Unknown apply outcome')); if (reason === 'no-cel') f.context.celFor = () => undefined; await expect(f.route.paintPlacedBrush(opening, '1, 1')).rejects.toThrow(); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false); if (['denied', 'transport', 'no-cel'].includes(reason)) expect(f.release).not.toHaveBeenCalled(); else expect(f.release).toHaveBeenCalledExactlyOnceWith(reason === 'denied-owned-id' ? 'denied-id' : 'owned-lock'); });
  it('clears pending after an uncertain release and refuses replay after acceptance', async () => { const f = fixture(), opening = f.open(); f.release.mockRejectedValue(new Error('Release uncertain')); await expect(f.route.paintPlacedBrush(opening, '1, 1')).rejects.toThrow(/Release uncertain/); expect(opening.pending).toBe(false); await expect(f.route.paintPlacedBrush(opening, '1, 1')).rejects.toThrow(/Reopen/); expect(f.apply).toHaveBeenCalledOnce(); });
  it('does not close a replacement after an older reply', async () => { const f = fixture(), old = f.open(); let resolve!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; })); const pending = f.route.paintPlacedBrush(old, '1, 1'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(f.apply).toHaveBeenCalledOnce(); const current = { ...old, id: 'replacement' }; f.context.brushPlacementOpeningRef.current = current; resolve(true); await pending; expect(f.context.brushPlacementOpeningRef.current).toBe(current); expect(f.release).toHaveBeenCalledOnce(); });
  it.each(['pencil', 'eraser'] as const)('applies and exactly undoes %s pixels in the real in-memory core', async tool => {
    const f = fixture(tool); writePixels(f.cel, [{ x: 1, y: 1, index: 1 }, { x: 3, y: 3, index: 4 }]); let applied!: ReturnType<typeof applyTransaction>;
    f.apply.mockImplementation(async (action: any, label: string, operations: CanvasOperation[]) => { const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: 'doc', expectedDocumentRevision: action.context.documentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; applied = applyTransaction(f.document, transaction); f.state.snapshot.activeDocument = applied.document; f.publish(); return true; });
    f.open(); await f.dialog().onSubmit('1, 1'); const placed = (applied.document as PixelDocument).pixelAssets.sprite; if (placed.type !== 'sprite') throw new Error('Expected sprite'); const cel = placed.cels[f.cel.id]; expect(readPixel(cel, 1, 1)).toBe(tool === 'eraser' ? 0 : 2); expect(readPixel(cel, 3, 3)).toBe(4);
    const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument, sprite = restored.pixelAssets.sprite; if (sprite.type !== 'sprite') throw new Error('Expected restored sprite'); expect(readPixel(sprite.cels[f.cel.id], 1, 1)).toBe(1); expect(readPixel(sprite.cels[f.cel.id], 3, 3)).toBe(4); expect(f.opening()).toBeUndefined();
  });
});

describe('unchanged pointer brush and indexed controls', () => {
  it('retains the existing circle stencil and point payload order', () => { const k = kernels(); expect(k.brushPoints({ x: 0, y: 0 }, 5)).toHaveLength(21); expect(k.uniqueChanges([{ x: 1, y: 2 }, { x: 1, y: 2 }], 0)).toEqual([{ x: 1, y: 2, index: 0 }]); });
  it('keeps pointer pencil-perfect and eraser routes intact', () => { expect(source).toContain("if (tool === 'pencil' && brushSize === 1)"); expect(source).toContain("uniqueChanges(points, tool === 'eraser' ? 0 : pixelIndex)"); });
  it('keeps the established signed center parser and Wrap payloads', () => { expect(parsePixelStampAnchor(' +002, -003 ')).toEqual({ x: 2, y: -3 }); expect(wrapPixelPoints([{ x: -1, y: -1, index: 0 }], 4, 4)).toEqual([{ x: 3, y: 3, index: 0 }]); });
});
