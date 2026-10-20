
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
import { placePixelStamp, validatePixelStamp, wrapPixelPoints, type PixelStamp } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { createElement, Fragment, type ReactElement } from 'react';
import { effectiveSpriteSymmetry, expandSpriteSymmetry, type EffectiveSpriteSymmetry } from '../../src/common/sprite-symmetry';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { paletteSelectionIndex } from '../../src/common/palette-selection-index';

const helperPath = 'src/common/pixel-stamp-placement.ts';
const canvasSource = readFileSync('src/renderer/canvas/PixelCanvas.tsx', 'utf8');
const canvasAst = ts.createSourceFile('PixelCanvas.tsx', canvasSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const canvasDecls = new Map<string, ts.VariableStatement>();
let placeButton: ts.JsxElement | undefined, placeDialog: ts.JsxSelfClosingElement | undefined;
const visit = (node: ts.Node) => {
  if (ts.isVariableStatement(node)) for (const declaration of node.declarationList.declarations) if (ts.isIdentifier(declaration.name)) canvasDecls.set(declaration.name.text, node);
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(canvasAst) === 'button' && node.openingElement.attributes.getText(canvasAst).includes('bindStampPlacementSource')) placeButton = node;
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(canvasAst) === 'EntryDialog' && node.attributes.getText(canvasAst).includes('stampPlacementOpen.id')) placeDialog = node;
  ts.forEachChild(node, visit);
};
visit(canvasAst);
const symmetry: EffectiveSpriteSymmetry = { mode: 'none', horizontalAxis: 1.5, verticalAxis: 1.5, source: 'centered-default' };
const stamp = (): PixelStamp => ({ id: 'saved-stamp', name: 'Two cells', width: 2, height: 1, anchorX: 1, anchorY: 0, cells: [{ x: 0, y: 0, index: 2 }, { x: 1, y: 0, index: 0 }] });
type Geometry = {
  parsePixelStampAnchor(value: string): { x: number; y: number } | undefined;
  planPixelStampPlacement(value: PixelStamp, anchor: { x: number; y: number }, size: { width: number; height: number }, wrap: boolean, symmetry: EffectiveSpriteSymmetry): Array<{ x: number; y: number; index: number }>;
};
function geometry(): Geometry {
  expect(existsSync(helperPath), 'renderer-private stamp placement helper').toBe(true);
  const source = readFileSync(helperPath, 'utf8');
  const exports = {};
  const require = (name: string) => name === '@aidraw/core' ? { placePixelStamp, validatePixelStamp, wrapPixelPoints } : { expandSpriteSymmetry };
  runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, require });
  return exports as Geometry;
}
const declarations = (names: string[]) => names.map(name => { expect(canvasDecls.has(name), `actual PixelCanvas ${name}`).toBe(true); return canvasDecls.get(name)!.getText(canvasAst); }).join('\n');
const evaluate = (source: string, context: object) => runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, jsx: ts.JsxEmit.React } }).outputText, context);
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : String(value ?? '');
const nodes = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(nodes) : value?.props ? [value, ...nodes(value.props.children)] : [];
function fixture() {
  const api = geometry();
  const sprite = { id: 'sprite', type: 'sprite', width: 4, height: 4, frameIds: ['frame'], layers: [] };
  const document = { id: 'doc', revision: 7, activeAssetId: 'sprite', palette: [{ color: '#00000000' }, { color: '#ffffff' }, { color: '#ff2200' }], pixelAssets: { sprite }, kind: 'pixel' };
  const state: any = { snapshot: { activeDocument: document }, pixelIndex: 2, selectedTool: 'stamp', selectedEntityId: 'layer', symmetryPreferences: { mode: 'none', bindings: [] } };
  const subscriptions = new Set<(state: any) => void>();
  let actionEpoch = 0, scope = true, frameId = 'frame', opening: any;
  const action = { context: { documentId: 'doc', documentRevision: 7, activeAssetId: 'sprite', assetId: 'sprite', frameId: 'frame', entityId: 'layer', tool: 'stamp' }, selection: [], epoch: 1 };
  const context: any = {
    ...api, React: { createElement, Fragment }, structuredClone,
    document, sprite, activeFrameId: 'frame', selectedEntityId: 'layer', tool: 'stamp', placementStamp: stamp(), activeStamp: stamp(), activePaletteOverride: undefined, pixelIndex: 2, symmetry,
    stampPlacementOpeningRef: { current: undefined }, stampPlacementButtonRef: { current: null }, stampPlacementSourceRef: { current: undefined }, stampPlacementConfigurationEpochRef: { current: 0 }, wrapEditingRef: { current: false }, stampChoiceIntent: { current: 0 }, mountedRef: { current: true }, frameEditRef: { current: undefined }, frameEditPending: false,
    setStampPlacementOpen: vi.fn((value: any) => { opening = value; context.stampPlacementOpeningRef.current = value; }),
    setStampCaptureOpen: vi.fn(), setStampLibraryOpen: vi.fn(), createId: vi.fn(() => 'opening'),
    beginSelectionAction: vi.fn(() => { actionEpoch += 1; return action; }),
    readFrameId: () => frameId, isCurrentFrameSource: () => scope,
    frameActions: { captureCurrentAction: vi.fn(() => { const epoch = actionEpoch; return () => scope && epoch === actionEpoch; }) },
    readGestureContext: () => ({ documentId: state.snapshot.activeDocument.id, documentRevision: state.snapshot.activeDocument.revision, activeAssetId: state.snapshot.activeDocument.activeAssetId, assetId: state.snapshot.activeDocument.activeAssetId, frameId: 'frame', entityId: state.selectedEntityId, tool: state.selectedTool }),
    pixelGestureContextMatches, pixelSelectionBounds, paletteSelectionIndex, effectiveSpriteSymmetry,
    editableSpriteLayer: vi.fn(() => ({ id: 'layer' })), celFor: vi.fn(() => ({ id: 'cel', revision: 3 })),
    useEditorStore: { getState: () => state, subscribe: vi.fn((listener: (state: any) => void) => { subscriptions.add(listener); return vi.fn(() => subscriptions.delete(listener)); }) },
    selectionActionCurrent: (captured: any, committed = false) => captured === action && pixelGestureContextMatches(captured.context, { ...context.readGestureContext(), documentRevision: committed && state.snapshot.activeDocument.revision === 8 ? 7 : state.snapshot.activeDocument.revision }),
    applySelectionAction: vi.fn(async () => { state.snapshot.activeDocument = { ...state.snapshot.activeDocument, revision: 8 }; subscriptions.forEach(listener => listener(state)); return true; }),
    window: { aidraw: { acquireHumanLock: vi.fn(async () => ({ acquired: true, lockId: 'owned-lock' })), releaseHumanLock: vi.fn(async () => undefined) } },
  };
  const names = ['stampPlacementSourceLease', 'bindStampPlacementSource', 'stampPlacementCurrent', 'closeStampPlacement', 'openStampPlacement', 'stampPlacementError', 'previewStampPlacement', 'paintPlacedStamp'];
  const program = declarations(names) + '\n({bindStampPlacementSource,stampPlacementCurrent,closeStampPlacement,openStampPlacement,stampPlacementError,previewStampPlacement,paintPlacedStamp});';
  const route = evaluate(program, context);
  expect(placeButton, 'native Place stamp command').toBeDefined();
  expect(placeDialog, 'shared EntryDialog placement wiring').toBeDefined();
  const renderButton = () => evaluate(placeButton!.getText(canvasAst), { ...context, ...route, stampPlacementOpen: opening }).props;
  const source = { isConnected: true }; const button = renderButton(); button.ref(source);
  const open = () => { button.onClick({ currentTarget: source, defaultPrevented: false }); return opening; };
  const renderDialog = () => evaluate(placeDialog!.getText(canvasAst), { ...context, ...route, stampPlacementOpen: opening, EntryDialog: 'entry-dialog' }).props;
  const publish = () => subscriptions.forEach(listener => listener(state));
  const lock = context.window.aidraw.acquireHumanLock, release = context.window.aidraw.releaseHumanLock, apply = context.applySelectionAction;
  return { context, state, source, button, route, open, opening: () => opening, renderDialog, renderButton, subscriptions, publish, lock, release, apply,
    depart: () => { scope = false; actionEpoch += 1; }, return: () => { scope = true; }, frame: (id: string) => { frameId = id; }, replaceRoute: () => evaluate(program, { ...context }) };
}

describe('typed sprite stamp geometry', () => {
  it.each([['0, 0', 0, 0], [' +0002 , -003 ', 2, -3], ['16777216,-16777216', 16777216, -16777216], ['-0,+0', -0, 0]] as const)('accepts exact whole coordinates %s', (raw, x, y) => {
    expect(geometry().parsePixelStampAnchor(raw)).toEqual({ x, y });
  });
  it.each(['', ' ', '1', '1 2', '1x2', ',2', '1,', '1.5,2', '1e2,0', 'Infinity,0', 'NaN,0', '0,0,1', '0x1,2', '16777217,0', '0,-16777217'])('refuses a raw anchor %j', raw => {
    expect(geometry().parsePixelStampAnchor(raw)).toBeUndefined();
  });
  it('places the saved anchor while retaining exact indices including erasure', () => {
    expect(geometry().planPixelStampPlacement(stamp(), { x: 2, y: 1 }, { width: 4, height: 4 }, false, symmetry)).toEqual([{ x: 1, y: 1, index: 2 }, { x: 2, y: 1, index: 0 }]);
  });
  it('clips the initial footprint before reflection and removes final outside mirrors', () => {
    const api = geometry();
    expect(api.planPixelStampPlacement(stamp(), { x: 0, y: 1 }, { width: 4, height: 4 }, false, { ...symmetry, mode: 'horizontal' })).toEqual([{ x: 0, y: 1, index: 0 }, { x: 3, y: 1, index: 0 }]);
    expect(api.planPixelStampPlacement(stamp(), { x: 2, y: 1 }, { width: 4, height: 4 }, false, { ...symmetry, mode: 'horizontal', horizontalAxis: 20 })).toEqual([{ x: 1, y: 1, index: 2 }, { x: 2, y: 1, index: 0 }]);
  });
  it('wraps signed anchors with the last payload at an overlapping cell', () => {
    const api = geometry();
    expect(api.planPixelStampPlacement(stamp(), { x: -1, y: -1 }, { width: 4, height: 4 }, true, symmetry)).toEqual([{ x: 2, y: 3, index: 2 }, { x: 3, y: 3, index: 0 }]);
    expect(api.planPixelStampPlacement(stamp(), { x: 0, y: 0 }, { width: 1, height: 1 }, true, symmetry)).toEqual([{ x: 0, y: 0, index: 0 }]);
  });
  it('preserves the existing symmetry payload and last-write ordering', () => {
    const centered: PixelStamp = { ...stamp(), anchorX: 0 };
    expect(geometry().planPixelStampPlacement(centered, { x: 1, y: 1 }, { width: 4, height: 4 }, false, { ...symmetry, mode: 'both' })).toEqual([
      { x: 2, y: 1, index: 0 }, { x: 1, y: 1, index: 0 }, { x: 2, y: 2, index: 0 }, { x: 1, y: 2, index: 0 },
    ]);
  });
  it('leaves the stamp input unchanged and permits a maximum bounded footprint', () => {
    const api = geometry(), value = stamp(), before = structuredClone(value);
    api.planPixelStampPlacement(value, { x: 1, y: 1 }, { width: 4, height: 4 }, true, { ...symmetry, mode: 'both' });
    expect(value).toEqual(before);
    const large = { ...value, width: 256, height: 256, cells: Array.from({ length: 65536 }, (_, i) => ({ x: i % 256, y: Math.floor(i / 256), index: i % 3 })) };
    expect(api.planPixelStampPlacement(large, { x: 1, y: 0 }, { width: 256, height: 256 }, false, symmetry)).toHaveLength(65536);
  });
  it.each([{ width: 0, height: 4 }, { width: 4, height: 1.5 }, { width: 8193, height: 4 }])('rejects an invalid sprite extent %j', size => {
    expect(() => geometry().planPixelStampPlacement(stamp(), { x: 0, y: 0 }, size, false, symmetry)).toThrow(/sprite size/);
  });
  it('refuses malformed payloads and noninteger direct anchors', () => {
    const api = geometry();
    expect(() => api.planPixelStampPlacement({ ...stamp(), cells: [{ x: 0, y: 0, index: 256 }] }, { x: 0, y: 0 }, { width: 4, height: 4 }, false, symmetry)).toThrow();
    expect(() => api.planPixelStampPlacement(stamp(), { x: Infinity, y: 0 }, { width: 4, height: 4 }, true, symmetry)).toThrow(/whole X, Y/);
  });
});

describe('native sprite Place stamp command and captured opening', () => {
  it('opens a native anchor dialog without requesting a lock or edit', () => {
    const f = fixture(), opening = f.open(), dialog = f.renderDialog();
    expect(f.button.type).toBe('button'); expect(f.button.disabled).not.toBe(true);
    expect(dialog).toMatchObject({ title: 'Place pixel stamp', label: 'Anchor (X, Y)', initialValue: '0, 0', submitLabel: 'Paint stamp', maxLength: 48, returnFocusRef: f.context.stampPlacementButtonRef });
    expect(opening.stamp).toEqual(stamp()); expect(opening.stamp).not.toBe(f.context.placementStamp);
    expect(f.context.beginSelectionAction).toHaveBeenCalledOnce(); expect(f.context.frameActions.captureCurrentAction).toHaveBeenCalledOnce();
    expect(f.context.beginSelectionAction.mock.invocationCallOrder[0]).toBeLessThan(f.context.frameActions.captureCurrentAction.mock.invocationCallOrder[0]);
    expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['handled', 'detached', 'foreign', 'old-render', 'null', 'unmount', 'scope', 'frame', 'revision', 'layer', 'tool', 'pending-frame', 'readonly', 'already-open', 'no-sprite'] as const)('refuses a %s opening before action capture', reason => {
    const f = fixture(); let source = f.source;
    if (reason === 'detached') source.isConnected = false;
    if (reason === 'foreign') source = { isConnected: true };
    if (reason === 'old-render') f.replaceRoute().bindStampPlacementSource(source);
    if (reason === 'null') f.button.ref(null);
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'scope') f.depart();
    if (reason === 'frame') f.frame('other');
    if (reason === 'revision') f.state.snapshot.activeDocument = { ...f.state.snapshot.activeDocument, revision: 8 };
    if (reason === 'layer') f.state.selectedEntityId = 'other';
    if (reason === 'tool') f.state.selectedTool = 'brush';
    if (reason === 'pending-frame') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'readonly') f.context.editableSpriteLayer.mockReturnValue(undefined);
    if (reason === 'already-open') f.context.stampPlacementOpeningRef.current = {};
    if (reason === 'no-sprite') f.context.sprite = undefined;
    f.button.onClick({ currentTarget: source, defaultPrevented: reason === 'handled' });
    expect(f.context.beginSelectionAction).not.toHaveBeenCalled(); expect(f.context.setStampPlacementOpen).not.toHaveBeenCalled(); expect(f.lock).not.toHaveBeenCalled();
  });
  it('keeps replacement source and return focus after older null cleanup', () => {
    const f = fixture(), route = f.replaceRoute(), source = { isConnected: true }; route.bindStampPlacementSource(source); f.button.ref(null);
    expect(f.context.stampPlacementButtonRef.current).toBe(source);
    route.openStampPlacement({ currentTarget: source, defaultPrevented: false }); expect(f.opening()).toBeDefined();
  });
  it('previews the typed footprint and transparent erasures without editing', () => {
    const f = fixture(); f.open(); const dialog = f.renderDialog(), preview = nodes(dialog.preview('2, 1'));
    expect(preview.find(node => node.type === 'svg')?.props).toMatchObject({ role: 'img', 'aria-label': 'Stamp placement preview', viewBox: '1 1 2 1' });
    expect(preview.filter(node => node.type === 'rect').map(node => ({ x: node.props.x, y: node.props.y, fill: node.props.fill }))).toEqual([{ x: 1, y: 1, fill: '#ff2200' }, { x: 2, y: 1, fill: '#ffffff80' }]);
    expect(text(dialog.preview('2, 1'))).toContain('anchor 2, 1 · 2 addressed cells'); expect(text(dialog.preview('2, 1'))).toContain('Index-zero cells erase');
    expect(dialog.validate('2, 1')).toBeUndefined(); expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it('retains invalid and clipped drafts while keeping the captured stamp immutable', () => {
    const f = fixture(), opening = f.open(), dialog = f.renderDialog(); f.context.placementStamp.cells[0].index = 1;
    expect(opening.stamp.cells[0].index).toBe(2); expect(dialog.validate('1.5, 0')).toMatch(/whole X, Y/); expect(dialog.validate('-5, 0')).toMatch(/outside/);
    expect(text(dialog.preview('1.5, 0'))).toMatch(/Enter an X, Y/); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['revision', 'frame', 'scope-return', 'choice-return', 'wrap-return', 'pending-frame', 'unmount', 'replacement', 'close'] as const)('refuses %s placement before lock or operation dispatch', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'revision') f.state.snapshot.activeDocument.revision = 8;
    if (reason === 'frame') f.frame('other');
    if (reason === 'scope-return') { f.depart(); f.return(); }
    if (reason === 'choice-return') f.context.stampChoiceIntent.current += 2;
    if (reason === 'wrap-return') f.context.stampPlacementConfigurationEpochRef.current += 2;
    if (reason === 'pending-frame') f.context.frameEditRef.current = { owner: f.context.frameActions };
    if (reason === 'unmount') f.context.mountedRef.current = false;
    if (reason === 'replacement') f.context.stampPlacementOpeningRef.current = {};
    if (reason === 'close') f.route.closeStampPlacement(opening);
    await expect(f.route.paintPlacedStamp(opening, '2, 1')).rejects.toThrow(/Reopen/);
    expect(f.lock).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled();
  });
  it.each(['mode', 'horizontal', 'vertical', 'builtin-color'] as const)('permanently retires a transient %s change before React refresh', async reason => {
    const f = fixture(); if (reason === 'builtin-color') f.context.activeStamp = undefined;
    const opening = f.open();
    if (reason === 'mode') f.state.symmetryPreferences = { mode: 'both', bindings: [] };
    if (reason === 'horizontal' || reason === 'vertical') f.state.symmetryPreferences = { mode: 'none', bindings: [{ documentId: 'doc', spriteId: 'sprite', width: 4, height: 4, horizontalAxis: reason === 'horizontal' ? 2 : 1.5, verticalAxis: reason === 'vertical' ? 2 : 1.5 }] };
    if (reason === 'builtin-color') f.state.pixelIndex = 1;
    f.publish(); f.state.symmetryPreferences = { mode: 'none', bindings: [] }; f.state.pixelIndex = 2; f.publish();
    expect(opening.retired).toBe(true); await expect(f.route.paintPlacedStamp(opening, '2, 1')).rejects.toThrow(/Reopen/); expect(f.lock).not.toHaveBeenCalled();
  });
  it('retires Wrap changes synchronously while retaining functional toggle behavior', () => {
    const f = fixture(), opening = f.open();
    f.context.updateWrapEditing = vi.fn((value: boolean) => { f.context.wrapEditingRef.current = value; });
    const setWrap = evaluate(declarations(['setWrapEditing']) + '\nsetWrapEditing;', f.context);
    setWrap((value: boolean) => !value); setWrap((value: boolean) => !value);
    expect(f.context.wrapEditingRef.current).toBe(false); expect(f.context.stampPlacementConfigurationEpochRef.current).toBe(2);
    expect(f.route.stampPlacementCurrent(opening)).toBe(false);
    setWrap(false); expect(f.context.stampPlacementConfigurationEpochRef.current).toBe(2);
  });
  it('allows harmless preference identity and saved-stamp swatch changes', async () => {
    const f = fixture(), opening = f.open(); f.state.symmetryPreferences = structuredClone(f.state.symmetryPreferences); f.state.pixelIndex = 1; f.publish();
    expect(opening.retired).toBe(false); await f.route.paintPlacedStamp(opening, '2, 1'); expect(f.apply).toHaveBeenCalledOnce();
  });
  it('distinguishes a saved built-in ID from the actual built-in choice', async () => {
    const f = fixture(); f.context.placementStamp.id = 'builtin-plus'; const opening = f.open(); f.state.pixelIndex = 1; f.publish();
    expect(opening.builtIn).toBe(false); await f.route.paintPlacedStamp(opening, '2, 1'); expect(f.apply).toHaveBeenCalledOnce();
  });
  it('bounds large SVG previews while retaining the exact full placement', () => {
    const f = fixture(); f.context.sprite.width = 256; f.context.sprite.height = 256; f.context.symmetry = { ...symmetry, horizontalAxis: 127.5, verticalAxis: 127.5 }; f.context.placementStamp = { ...stamp(), anchorX: 0, width: 256, height: 256, cells: Array.from({ length: 65536 }, (_, i) => ({ x: i % 256, y: Math.floor(i / 256), index: 2 })) };
    f.open(); const preview = f.renderDialog().preview('0, 0'); expect(nodes(preview).filter(node => node.type === 'rect')).toHaveLength(0); expect(text(preview)).toContain('65536 addressed cells'); expect(text(preview)).toContain('Large footprint');
  });
  it('cleans subscription on owned close and makes an older close inert', () => {
    const f = fixture(), old = f.open(); expect(f.subscriptions.size).toBe(1); f.route.closeStampPlacement(old); expect(f.subscriptions.size).toBe(0);
    const current = f.open(); f.route.closeStampPlacement(old); expect(f.opening()).toBe(current); expect(f.subscriptions.size).toBe(1); f.route.closeStampPlacement(current); expect(f.subscriptions.size).toBe(0); expect(f.apply).not.toHaveBeenCalled();
  });
});

describe('explicit stamp Paint uses captured cel revisions and owned human locks', () => {
  it('dispatches one bounded cel operation and closes only after matching publication', async () => {
    const f = fixture(), opening = f.open(); await f.renderDialog().onSubmit('2, 1');
    expect(f.lock).toHaveBeenCalledExactlyOnceWith({ documentId: 'doc', region: { kind: 'pixel', assetId: 'sprite', x: 1, y: 1, width: 2, height: 1 } });
    expect(f.apply).toHaveBeenCalledExactlyOnceWith(opening.action, 'Place pixel stamp', [{ kind: 'pixel.cel.set', spriteId: 'sprite', celId: 'cel', changes: [{ x: 1, y: 1, index: 2 }, { x: 2, y: 1, index: 0 }], expectedRevision: 3 }]);
    expect(f.release).toHaveBeenCalledExactlyOnceWith('owned-lock'); expect(f.opening()).toBeUndefined(); expect(f.subscriptions.size).toBe(0); expect(opening.pending).toBe(false);
  });
  it('keeps pending Paint single and releases a stale acquired lock after cancel', async () => {
    const f = fixture(), opening = f.open(); let resolve!: (value: any) => void; f.lock.mockImplementation(() => new Promise(yes => { resolve = yes; }));
    const pending = f.route.paintPlacedStamp(opening, '2, 1'); await f.route.paintPlacedStamp(opening, '3, 2'); expect(f.lock).toHaveBeenCalledOnce(); expect(opening.pending).toBe(true);
    f.route.closeStampPlacement(opening); resolve({ acquired: true, lockId: 'late-lock' }); await expect(pending).rejects.toThrow(/Reopen/);
    expect(f.apply).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledExactlyOnceWith('late-lock'); expect(opening.pending).toBe(false);
  });
  it.each(['denied', 'denied-owned-id', 'transport', 'apply-false', 'apply-throw', 'no-cel'] as const)('retains the opening and clears pending after %s', async reason => {
    const f = fixture(), opening = f.open();
    if (reason === 'denied') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy' });
    if (reason === 'denied-owned-id') f.lock.mockResolvedValue({ acquired: false, reason: 'Busy', lockId: 'denied-id' });
    if (reason === 'transport') f.lock.mockRejectedValue(new Error('Unknown transport outcome'));
    if (reason === 'apply-false') f.apply.mockResolvedValue(false);
    if (reason === 'apply-throw') f.apply.mockRejectedValue(new Error('Unknown apply outcome'));
    if (reason === 'no-cel') f.context.celFor.mockReturnValue(undefined);
    await expect(f.route.paintPlacedStamp(opening, '2, 1')).rejects.toThrow(); expect(f.opening()).toBe(opening); expect(opening.pending).toBe(false);
    if (['denied', 'denied-owned-id', 'transport', 'no-cel'].includes(reason)) expect(f.apply).not.toHaveBeenCalled();
    if (['denied', 'transport', 'no-cel'].includes(reason)) expect(f.release).not.toHaveBeenCalled();
    else expect(f.release).toHaveBeenCalledExactlyOnceWith(reason === 'denied-owned-id' ? 'denied-id' : 'owned-lock');
  });
  it('never closes a replacement draft on older completion', async () => {
    const f = fixture(), old = f.open(); let resolve!: (value: boolean) => void; f.apply.mockImplementation(() => new Promise<boolean>(yes => { resolve = yes; }));
    const pending = f.route.paintPlacedStamp(old, '2, 1'); for (let i = 0; i < 8; i += 1) await Promise.resolve(); const current = { ...old, id: 'replacement' }; f.context.stampPlacementOpeningRef.current = current;
    resolve(true); await pending; expect(f.context.stampPlacementOpeningRef.current).toBe(current); expect(f.release).toHaveBeenCalledOnce(); expect(old.pending).toBe(false);
  });
  it('does not replay an accepted placement using a retained callback', async () => {
    const f = fixture(), opening = f.open(), submit = f.renderDialog().onSubmit; await submit('2, 1'); await expect(submit('2, 1')).rejects.toThrow(/Reopen/);
    expect(f.apply).toHaveBeenCalledOnce(); expect(f.lock).toHaveBeenCalledOnce(); expect(opening.pending).toBe(false);
  });
});

describe('unchanged pointer and canonical stamp controls', () => {
  it('keeps pointer placement on the existing authored stamp kernel', () => {
    expect(canvasSource).toContain('placePixelStamp(placementStamp, entry.x, entry.y, wrapEditing ? undefined : { width: sprite.width, height: sprite.height }).changes');
    expect(placePixelStamp(stamp(), 0, 1, { width: 4, height: 4 })).toEqual({ changes: [{ x: 0, y: 1, index: 0 }], dropped: 1 });
  });
  it('keeps the existing canonical stamp payload intact', () => {
    const value = stamp(), before = structuredClone(value); validatePixelStamp(value); expect(value).toEqual(before);
  });
  it('keeps Wrap payload indices and current native stamp selectors', () => {
    expect(wrapPixelPoints([{ x: -1, y: 0, index: 0 }], 4, 4)).toEqual([{ x: 3, y: 0, index: 0 }]);
    expect(canvasSource).toContain('aria-label="Active reusable stamp"'); expect(canvasSource).toContain('aria-label="Active reusable tile stamp"');
  });
});
