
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
import { applyTransaction, createId, createPixelCelReader, createPixelDocument, createPixelSprite, floodPixelRegion, HUMAN_ACTOR, nowIso, pixelCelForFrame, pixelRawCelForFrame, readPixel, replacePixelRegion, wrapPixelPoint, writePixels, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { parsePixelStampAnchor } from '../../src/common/pixel-stamp-placement';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionActionMatches } from '../../src/common/pixel-selection-action';
import { paletteSelectionIndex } from '../../src/common/palette-selection-index';
import { editableSpriteLayer, visibleSpriteLayers } from '../../src/renderer/canvas/pixel-bitmap';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';

type Tool = 'fill' | 'replace';
const tools: Tool[] = ['fill', 'replace'];
const source = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8');
const ast = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, ts.VariableStatement | ts.FunctionDeclaration>();
let buttonNode: ts.JsxElement | undefined, dialogNode: ts.JsxSelfClosingElement | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const entry of node.declarationList.declarations) if (ts.isIdentifier(entry.name)) declarations.set(entry.name.text, node);
  if (ts.isFunctionDeclaration(node) && node.name) declarations.set(node.name.text, node);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(ast) === 'button' && node.openingElement.attributes.getText(ast).includes('bindRegionPlacementSource')) buttonNode = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === 'EntryDialog' && node.attributes.getText(ast).includes('regionPlacementOpen.id')) dialogNode = node;
  ts.forEachChild(node, visit);
}; visit(ast);
const code = (names: string[]) => names.map(name => { expect(declarations.has(name), 'actual PixelCanvas ' + name).toBe(true); return declarations.get(name)!.getText(ast); }).join('\n');
const evaluate = (body: string, context: object) => runInNewContext(ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
function geometry() {
  const context = { parsePixelStampAnchor, wrapPixelPoint, floodPixelRegion: vi.fn(floodPixelRegion), replacePixelRegion: vi.fn(replacePixelRegion) };
  const route = evaluate(code(['pixelToolLimitMessage', 'regionPlacementPlan']) + '\nregionPlacementPlan;', context);
  const opening = (tool: Tool, patch: any = {}) => ({ tool, paletteIndex: 2, size: { width: 4, height: 4 }, wrap: false, read: (x: number, y: number) => y === 0 && x < 2 || x === 3 && y === 3 ? 1 : 4, ...patch });
  return { context, plan: route, opening };
}
function fixture(tool: Tool = 'fill') {
  expect(buttonNode, 'native typed region command').toBeDefined();
  const document = createPixelDocument('project', 'Typed region'), sprite = createPixelSprite('Sprite', 4, 4);
  document.id = 'doc'; document.revision = 7; sprite.id = 'sprite'; document.pixelAssets = { sprite }; document.assetIds = ['sprite']; document.activeAssetId = 'sprite'; document.palette[2].color = '#ff2200';
  const layer = sprite.layers[sprite.layerIds[0]], frameId = sprite.frameIds[0], cel = pixelCelForFrame(sprite, layer.id, frameId)!; cel.revision = 3;
  writePixels(cel, [{ x: 0, y: 0, index: 1 }, { x: 1, y: 0, index: 1 }, { x: 3, y: 3, index: 1 }, { x: 2, y: 2, index: 4 }]);
  const state: any = { snapshot: { activeDocument: document }, selectedTool: tool, selectedEntityId: layer.id, selectedEntityIds: [layer.id], pixelIndex: 2, brushSize: 7, symmetryPreferences: { mode: 'none', bindings: [] } };
  const listeners = new Set<(value: any) => void>(), publish = () => listeners.forEach(listener => listener(state));
  const store: any = { getState: () => state, subscribe: (listener: (value: any) => void) => { listeners.add(listener); return vi.fn(() => listeners.delete(listener)); } };
  const frameActions = createSpriteFrameActionGuard(() => state.snapshot.activeDocument.id === 'doc' && state.snapshot.activeDocument.activeAssetId === document.activeAssetId, retire => observeSpriteFrameActionChoices(store, retire)); frameActions.attach();
  let opening: any, epoch = 0, currentFrame = frameId; const selection: { x: number; y: number }[] = [], selectionRef = { current: selection };
  const context: any = {
    React: { createElement, Fragment }, document, sprite, activeFrameId: frameId, selectedEntityId: layer.id, tool, pixelIndex: 2, activePaletteOverride: undefined,
    mountedRef: { current: true }, frameActions, frameEditRef: { current: undefined }, frameEditPending: false, regionPlacementOpeningRef: { current: undefined }, regionPlacementButtonRef: { current: null }, regionPlacementSourceRef: { current: undefined }, brushPlacementOpeningRef: { current: undefined }, stampPlacementOpeningRef: { current: undefined }, tileStampPlacementOpeningRef: { current: undefined }, currentTilePlacementOpeningRef: { current: undefined },
    wrapEditing: false, wrapEditingRef: { current: false }, stampPlacementConfigurationEpochRef: { current: 0 }, useEditorStore: store, notify: vi.fn(), readFrameId: () => currentFrame,
    editableSpriteLayer, visibleSpriteLayers, celFor: pixelCelForFrame, pixelRawCelForFrame, createPixelCelReader, parsePixelStampAnchor, wrapPixelPoint, floodPixelRegion, replacePixelRegion, paletteSelectionIndex, pixelGestureContextMatches,
    createId: vi.fn(() => 'opening'), setRegionPlacementOpen: vi.fn((value: any) => { opening = value; context.regionPlacementOpeningRef.current = value; }),
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: 'sprite', frameId: currentFrame, entityId: state.selectedEntityId, tool: state.selectedTool }),
    beginSelectionAction: vi.fn(() => { epoch += 1; frameActions.supersede(); return { context: { documentId: 'doc', documentRevision: 7, activeAssetId: document.activeAssetId, assetId: 'sprite', frameId, entityId: layer.id, tool }, selection, epoch }; }),
    selectionActionCurrent: (action: any, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch }, committed),
    applySelectionAction: vi.fn(async () => { const current = state.snapshot.activeDocument, active = current.pixelAssets.sprite; state.snapshot.activeDocument = { ...current, revision: 8, pixelAssets: { ...current.pixelAssets, sprite: { ...active, revision: 1, cels: { ...active.cels, [cel.id]: { ...cel, revision: 4 } } } } }; publish(); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned-lock' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const program = code(['currentTimelineSprite', 'isCurrentFrameSource', 'compositePixelReader', 'pixelToolLimitMessage', 'regionPlacementSourceLease', 'bindRegionPlacementSource', 'regionPlacementCurrent', 'closeRegionPlacement', 'openRegionPlacement', 'regionPlacementPlan', 'regionPlacementError', 'previewRegionPlacement', 'paintRegionPlacement']) + '\n({bindRegionPlacementSource,regionPlacementCurrent,closeRegionPlacement,openRegionPlacement,regionPlacementPlan,regionPlacementError,previewRegionPlacement,paintRegionPlacement});';
  const route = evaluate(program, context); expect(dialogNode, 'typed region EntryDialog').toBeDefined();
  const button = evaluate(buttonNode!.getText(ast), { ...context, ...route, regionPlacementOpen: opening }).props, native = { isConnected: true }; button.ref(native);
  const open = () => { button.onClick({ currentTarget: native, defaultPrevented: false }); return opening; };
  const dialog = () => evaluate(dialogNode!.getText(ast), { ...context, ...route, regionPlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  return { document, sprite, layer, cel, state, context, route, button, native, open, dialog, publish, selectionRef, opening: () => opening, lock: context.window.aidraw.acquireHumanLock, release: context.window.aidraw.releaseHumanLock, apply: context.applySelectionAction, replaceRoute: () => evaluate(program, { ...context }), frame: (value: string) => { currentFrame = value; }, detach: () => frameActions.detach() };
}

describe('typed pixel region planning', () => {
  it('fills only the four-connected seed component as compact row runs', () => { const g = geometry(); expect(g.plan(g.opening('fill'), '0,0')).toMatchObject({ seed: { x: 0, y: 0 }, sourceIndex: 1, cellCount: 2, runs: [{ x: 0, y: 0, length: 2, index: 2 }], bounds: { x: 0, y: 0, width: 2, height: 1 } }); });
  it('replaces disconnected matching colors across the finite frame', () => { const g = geometry(); expect(g.plan(g.opening('replace'), '0,0')).toMatchObject({ cellCount: 3, runs: [{ x: 0, y: 0, length: 2, index: 2 }, { x: 3, y: 3, length: 1, index: 2 }], bounds: { x: 0, y: 0, width: 4, height: 4 } }); });
  it.each(['', '0', '1.5,0', '1e2,0', 'Infinity,0', '16777217,0', '0,-16777217'])('refuses raw invalid seed %j before reading pixels', raw => { const g = geometry(), read = vi.fn(); expect(() => g.plan(g.opening('fill', { read }), raw)).toThrow(/whole X, Y/); expect(read).not.toHaveBeenCalled(); });
  it('rejects finite outside seeds and wraps the seed without changing region connectivity', () => { const g = geometry(), read = vi.fn((x: number, y: number) => x === 3 && y === 3 ? 1 : 4); expect(() => g.plan(g.opening('fill', { read }), '-1,3')).toThrow(/outside/); expect(read).not.toHaveBeenCalled(); expect(g.plan(g.opening('fill', { read, wrap: true }), '-1,-1')).toMatchObject({ seed: { x: 3, y: 3 }, cellCount: 1, runs: [{ x: 3, y: 3, length: 1, index: 2 }] }); });
  it('refuses an identical source/replacement before invoking either region kernel', () => { const g = geometry(); expect(() => g.plan(g.opening('fill', { paletteIndex: 1 }), '0,0')).toThrow(/identical/); expect(g.context.floodPixelRegion).not.toHaveBeenCalled(); expect(g.context.replacePixelRegion).not.toHaveBeenCalled(); });
  it('retains only the most recent exact draft plan without rereading its immutable source', () => { const g = geometry(), opening = g.opening('fill'), first = g.plan(opening, '0,0'); expect(g.plan(opening, '0,0')).toBe(first); expect(g.context.floodPixelRegion).toHaveBeenCalledOnce(); expect(g.plan(opening, '3,3')).toMatchObject({ cellCount: 1 }); expect(opening.cached.value).toBe('3,3'); expect(g.context.floodPixelRegion).toHaveBeenCalledTimes(2); });
  it('refuses oversized replacement scans before source reads', () => { const g = geometry(), read = vi.fn(() => 1); expect(() => g.plan(g.opening('replace', { size: { width: 1001, height: 1000 }, read }), '0,0')).toThrow(/one million cells/); expect(read).toHaveBeenCalledExactlyOnceWith(0, 0); });
  it('refuses a flood-cell overflow without returning a partial region', () => { const g = geometry(); expect(() => g.plan(g.opening('fill', { size: { width: 1001, height: 1000 }, read: () => 1 }), '0,0')).toThrow(/one million cells/); });
  it('refuses a row-run overflow without a partial replacement', () => { const g = geometry(); expect(() => g.plan(g.opening('replace', { size: { width: 520, height: 260 }, read: (x: number, y: number) => (x + y) % 2 ? 4 : 1 }), '0,0')).toThrow(/65,536 row runs/); });
});

describe('native typed Fill and Replace drafts', () => {
  it.each(tools)('opens %s with the captured target/palette and no edit', tool => { const f = fixture(tool), opening = f.open(); expect(text(f.button.children)).toBe(tool === 'fill' ? 'Fill at coordinates' : 'Replace color at coordinates'); expect(f.button.type).toBe('button'); expect(f.dialog()).toMatchObject({ label: 'Seed (X, Y)', initialValue: '0, 0', maxLength: 48, returnFocusRef: f.context.regionPlacementButtonRef }); expect(opening).toMatchObject({ tool, paletteIndex: 2, celId: f.cel.id, celRevision: 3, size: { width: 4, height: 4 } }); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled(); });
  it.each(['handled', 'detached', 'foreign', 'older-render', 'null', 'unmount', 'scope', 'revision', 'stale-sprite', 'frame', 'readonly', 'hidden', 'linked', 'palette', 'wrap', 'frame-edit', 'already-open', 'brush-dialog'] as const)('refuses %s admission before an action/lock', reason => {
    const f = fixture(); let native = f.native;
    if (reason === 'detached') native.isConnected = false;
    if (reason === 'foreign') native = { isConnected: true };
    if (reason === 'older-render') f.replaceRoute().bindRegionPlacementSource(native);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.detach();
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'stale-sprite') f.state.snapshot.activeDocument = { ...f.document, pixelAssets: { sprite: { ...f.sprite } } };
    if (reason === 'frame') f.frame('other');
    if (reason === 'readonly') f.layer.locked = true;
    if (reason === 'hidden') f.layer.visible = false;
    if (reason === 'linked') f.cel.linkedToCelId = 'source-cel';
    if (reason === 'palette') f.state.pixelIndex = 1;
    if (reason === 'wrap') f.context.wrapEditingRef.current = true;
    if (reason === 'frame-edit') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'already-open') f.context.regionPlacementOpeningRef.current = {};
    if (reason === 'brush-dialog') f.context.brushPlacementOpeningRef.current = {};
    f.button.onClick({ currentTarget: native, defaultPrevented: reason === 'handled' }); expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.opening()).toBeUndefined(); expect(f.lock).not.toHaveBeenCalled();
  });
  it('preserves renewed source registration after older null cleanup', () => { const f = fixture(), route = f.replaceRoute(), native = { isConnected: true }; route.bindRegionPlacementSource(native); f.button.ref(null); expect(f.context.regionPlacementButtonRef.current).toBe(native); route.openRegionPlacement({ currentTarget: native }); expect(f.opening()).toBeDefined(); });
  it('previews captured color and compact runs while retaining invalid/outside drafts', () => { const f = fixture(); f.open(); const dialog = f.dialog(), preview = dialog.preview('0,0'); expect(text(preview)).toContain('index 1 → 2 · 2 addressed cells · 1 row runs'); expect(nodes(preview).find(n => n.type === 'rect')?.props).toMatchObject({ x: 0, y: 0, width: 2, fill: '#ff2200' }); expect(dialog.validate('1.5,0')).toMatch(/whole X, Y/); expect(dialog.validate('-1,0')).toMatch(/outside/); expect(f.apply).not.toHaveBeenCalled(); });
  it('shows counts instead of allocating an excessive SVG run list', () => { const f = fixture('replace'), opening = f.open(); opening.size = { width: 500, height: 100 }; opening.read = (x: number, y: number) => (x + y) % 2 ? 4 : 1; const preview = f.route.previewRegionPlacement(opening, '0,0'); expect(nodes(preview).filter(n => n.type === 'rect')).toHaveLength(0); expect(text(preview)).toContain('25000 addressed cells'); expect(text(preview)).toContain('Large region'); });
  it('reads the captured visible composite while retaining the selected write cel', async () => { const f = fixture(), top = { ...f.layer, id: 'top' }, cel = { ...f.cel, id: 'top-cel', layerId: 'top', revision: 0, chunks: {} }; f.sprite.layers.top = top; f.sprite.layerIds.push('top'); f.sprite.cels[cel.id] = cel; writePixels(cel, [{ x: 0, y: 0, index: 4 }]); const opening = f.open(); expect(opening.read(0, 0)).toBe(4); expect(opening.celId).toBe(f.cel.id); await f.dialog().onSubmit('0,0'); expect(f.apply.mock.calls[0][2][0]).toMatchObject({ celId: f.cel.id, runs: [{ x: 0, y: 0, length: 1, index: 2 }] }); expect(readPixel(cel, 0, 0)).toBe(4); });
  it('ignores brush/symmetry choices but permanently retires palette departures', async () => { const f = fixture(), opening = f.open(); f.state.brushSize = 500; f.state.symmetryPreferences = { mode: 'both', bindings: [] }; f.publish(); expect(opening.retired).toBe(false); f.state.pixelIndex = 1; f.publish(); f.state.pixelIndex = 2; f.publish(); expect(opening.retired).toBe(true); await expect(f.route.paintRegionPlacement(opening, '0,0')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); });
  it.each(['tool-return', 'wrap-return', 'frame', 'revision', 'cel-revision', 'protection', 'selection', 'replacement', 'close'] as const)('refuses %s confirmation before lock/edit', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'tool-return') { f.state.selectedTool = 'pencil'; f.publish(); f.state.selectedTool = 'fill'; f.publish(); }
    if (reason === 'wrap-return') f.context.stampPlacementConfigurationEpochRef.current += 2;
    if (reason === 'frame') f.frame('other');
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.document, revision: 8 };
    if (reason === 'cel-revision') f.cel.revision += 1;
    if (reason === 'protection') f.layer.locked = true;
    if (reason === 'selection') f.selectionRef.current = [];
    if (reason === 'replacement') f.context.regionPlacementOpeningRef.current = {};
    if (reason === 'close') f.dialog().onClose();
    await expect(f.route.paintRegionPlacement(opening, '0,0')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
});

describe('captured region commits and inverses', () => {
  it.each(tools)('dispatches %s compact runs with captured revisions and a bounded pixel lock', async tool => { const f = fixture(tool), opening = f.open(); await f.dialog().onSubmit('0,0'); expect(f.apply.mock.calls[0].slice(0, 2)).toEqual([opening.action, tool === 'fill' ? 'Fill at coordinates' : 'Replace color at coordinates']); expect(f.apply.mock.calls[0][2][0]).toMatchObject({ kind: 'pixel.cel.region', spriteId: 'sprite', celId: f.cel.id, expectedRevision: 3 }); expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'pixel', assetId: 'sprite', x: 0, y: 0, width: tool === 'fill' ? 2 : 4, height: tool === 'fill' ? 1 : 4 } }); expect(f.opening()).toBeUndefined(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-lock'); });
  it.each(['denied', 'denied-owned-id', 'transport', 'apply-false', 'apply-throw'] as const)('retains the region draft after %s without replay', async reason => { const f = fixture(), opening = f.open(); if (reason === 'denied') f.lock.mockResolvedValue({ acquired: false }); if (reason === 'denied-owned-id') f.lock.mockResolvedValue({ acquired: false, lockId: 'denied-id' }); if (reason === 'transport') f.lock.mockRejectedValue(new Error('Unknown lock outcome')); if (reason === 'apply-false') f.apply.mockResolvedValue(false); if (reason === 'apply-throw') f.apply.mockRejectedValue(new Error('Unknown apply outcome')); await expect(f.route.paintRegionPlacement(opening, '0,0')).rejects.toThrow(); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false); if (reason === 'denied' || reason === 'transport') expect(f.release).not.toHaveBeenCalled(); else expect(f.release).toHaveBeenCalledExactlyOnceWith(reason === 'denied-owned-id' ? 'denied-id' : 'owned-lock'); });
  it('holds pending ownership through cleanup and releases a late cancelled lock', async () => { const f = fixture(), opening = f.open(); f.apply.mockResolvedValue(false); let release!: () => void; f.release.mockImplementation(() => new Promise<void>(resolve => { release = resolve; })); const paint = f.route.paintRegionPlacement(opening, '0,0'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(opening.pending).toBe(true); await f.route.paintRegionPlacement(opening, '3,3'); expect(f.lock).toHaveBeenCalledOnce(); release(); await expect(paint).rejects.toThrow(/not applied/); expect(opening.pending).toBe(false); const late = fixture(), old = late.open(); let resolve!: (value: any) => void; late.lock.mockImplementation(() => new Promise(yes => { resolve = yes; })); const pending = late.route.paintRegionPlacement(old, '0,0'); late.dialog().onClose(); resolve({ acquired: true, lockId: 'late-lock' }); await expect(pending).rejects.toThrow(/Reopen/); expect(late.apply).not.toHaveBeenCalled(); expect(late.release).toHaveBeenCalledExactlyOnceWith('late-lock'); });
  it('clears pending after uncertain release and refuses accepted replay', async () => { const f = fixture(), opening = f.open(); f.release.mockRejectedValue(new Error('Release uncertain')); await expect(f.route.paintRegionPlacement(opening, '0,0')).rejects.toThrow(/Release uncertain/); expect(opening.pending).toBe(false); await expect(f.route.paintRegionPlacement(opening, '0,0')).rejects.toThrow(/Reopen/); expect(f.apply).toHaveBeenCalledOnce(); });
  it('does not close a replacement after an older accepted reply', async () => { const f = fixture(), old = f.open(); let resolve!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; })); const pending = f.route.paintRegionPlacement(old, '0,0'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); expect(f.apply).toHaveBeenCalledOnce(); const current = { ...old, id: 'replacement' }; f.context.regionPlacementOpeningRef.current = current; resolve(true); await pending; expect(f.context.regionPlacementOpeningRef.current).toBe(current); expect(f.release).toHaveBeenCalledOnce(); });
  it.each([['fill', 2], ['replace', 2], ['fill', 0], ['replace', 0]] as const)('hands %s index=%s to the core and restores every pixel through its inverse', async (tool, index) => {
    const f = fixture(tool); f.state.pixelIndex = index; f.context.pixelIndex = index; let applied!: ReturnType<typeof applyTransaction>;
    f.apply.mockImplementation(async (action: any, label: string, operations: CanvasOperation[]) => { const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: 'doc', expectedDocumentRevision: action.context.documentRevision, actor: HUMAN_ACTOR, label, createdAt: nowIso(), operations }; applied = applyTransaction(f.document, transaction); f.state.snapshot.activeDocument = applied.document; f.publish(); return true; });
    f.open(); await f.dialog().onSubmit('0,0'); const placed = (applied.document as PixelDocument).pixelAssets.sprite; if (placed.type !== 'sprite') throw new Error('Expected sprite'); expect(readPixel(placed.cels[f.cel.id], 0, 0)).toBe(index); expect(readPixel(placed.cels[f.cel.id], 1, 0)).toBe(index); expect(readPixel(placed.cels[f.cel.id], 3, 3)).toBe(tool === 'replace' ? index : 1); expect(readPixel(placed.cels[f.cel.id], 2, 2)).toBe(4);
    const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument, sprite = restored.pixelAssets.sprite; if (sprite.type !== 'sprite') throw new Error('Expected restored sprite'); expect(Array.from({ length: 16 }, (_, n) => readPixel(sprite.cels[f.cel.id], n % 4, Math.floor(n / 4)))).toEqual(Array.from({ length: 16 }, (_, n) => readPixel(f.cel, n % 4, Math.floor(n / 4)))); expect(f.opening()).toBeUndefined(); expect(f.release).toHaveBeenCalledOnce();
  });
});

describe('unchanged pixel region kernels', () => {
  it('retains bounded flood-fill row runs', () => { expect(floodPixelRegion({ width: 2, height: 1, start: { x: 0, y: 0 }, read: () => 1 })).toEqual({ ok: true, cellCount: 2, runs: [{ x: 0, y: 0, length: 2 }] }); });
  it('retains replacement scan refusal before reading', () => { const read = vi.fn(() => 1); expect(replacePixelRegion({ width: 1001, height: 1000, matchIndex: 1, read })).toEqual({ ok: false, reason: 'cells', limit: 1_000_000 }); expect(read).not.toHaveBeenCalled(); });
  it('preserves pointer composite planning and compact region commits', () => { expect(source).toContain('const read = compositePixelReader(sprite, activeFrameId)'); expect(source).toContain("if (pendingRuns.length) await applyGuarded(tool === 'fill' ? 'Fill pixels'"); });
});
