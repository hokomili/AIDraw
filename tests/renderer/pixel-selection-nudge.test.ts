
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
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelTilemap, HUMAN_ACTOR, nowIso, pixelCelForFrame, readPixel, readTileAt, writePixels, writeTiles, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { pixelSelectionNudgeOffset, shortcutSections } from '../../src/renderer/shortcuts';
import { pixelSelectionActionMatches, type PixelSelectionAction } from '../../src/common/pixel-selection-action';
import { pixelSelectionBounds, transformPixelSelection } from '../../src/common/pixel-selection';
import { transformGridSelection } from '../../src/common/grid-selection';
import { editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';

function canvasKeyboardFixtureContext<T extends (...args:any[])=>any>(callback:T,context:Record<string,any>,enabled:boolean):T {
  if(!enabled)return callback;
  context.prepareMapObjectNudge ??= () => undefined;
  const syntheticRef=context.canvasRef===undefined,syntheticGlobal=context.globalThis===undefined;
  const reference=syntheticRef?{current:undefined as any}:context.canvasRef;
  if(syntheticRef)context.canvasRef=reference;
  return ((event:any,...args:any[])=>{
    const source=event?.currentTarget;
    if(syntheticRef)reference.current=source;
    if(source&&source.ownerDocument===undefined)source.ownerDocument={body:{},activeElement:source,hasFocus:()=>true};
    if(syntheticGlobal)context.globalThis={document:source?.ownerDocument};
    return callback(event,...args);
  }) as T;
}

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression: string | undefined;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing production handler ' + name);
  const code = ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return canvasKeyboardFixtureContext(runInNewContext(`(() => { ${code}; return callback; })()`, context), context, name === 'onCanvasKeyDown');
}
function event(key: string, overrides: Record<string, unknown> = {}) {
  const canvas = {}; const nativeEvent = { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false, defaultPrevented: false, ...overrides };
  return { key, nativeEvent, defaultPrevented: false, target: canvas, currentTarget: canvas, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}
function deferred() { let resolve!: () => void; let reject!: (error: Error) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function fixture() {
  const pendingRef = { current: undefined as object | undefined }; const transformSelection = vi.fn(async (): Promise<void> => undefined); const notify = vi.fn();
  const context: Record<string, unknown> = { mountedRef: { current: true }, frameActions: { isCurrent: () => true }, selectionNudgePendingRef: pendingRef, selectionRef: { current: [{ x: 1, y: 1 }] }, startRef: {}, mapObjectGestureRef: {}, lockPromiseRef: {}, selectionOffsetRef: {}, sprite: {}, tilemap: undefined,
    pixelSelectionNudgeOffset, transformSelection, notify, cancelGesture: vi.fn(() => { pendingRef.current = undefined; }),
  };
  return { context, pendingRef, transformSelection, notify, run: () => handler('onCanvasKeyDown', context) };
}

describe('focused canvas selection nudging (source callbacks, not native delivery)', () => {
  it.each([['ArrowLeft', -1, 0], ['ArrowRight', 1, 0], ['ArrowUp', 0, -1], ['ArrowDown', 0, 1]] as const)('maps %s to one cell or ten with Shift', async (key, x, y) => {
    for (const shiftKey of [false, true]) {
      const f = fixture(); const keyEvent = event(key, { shiftKey }); f.run()(keyEvent);
      expect(f.transformSelection).toHaveBeenCalledExactlyOnceWith('move', { x: x * (shiftKey ? 10 : 1), y: y * (shiftKey ? 10 : 1) }); expect(keyEvent.preventDefault).toHaveBeenCalledOnce(); expect(keyEvent.stopPropagation).toHaveBeenCalledOnce(); await flush(); expect(f.pendingRef.current).toBeUndefined();
    }
  });

  it('leaves modified, composing, handled, unfocused and empty-selection key events alone', () => {
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'isComposing', 'defaultPrevented']) {
      const f = fixture(); const keyEvent = event('ArrowLeft', { [modifier]: true }); f.run()(keyEvent); expect(f.transformSelection).not.toHaveBeenCalled(); expect(keyEvent.preventDefault).not.toHaveBeenCalled();
    }
    for (const kind of ['other-key', 'child-target', 'empty', 'no-asset', 'handled']) {
      const f = fixture(); const keyEvent = event(kind === 'other-key' ? 'Tab' : 'ArrowLeft');
      if (kind === 'child-target') keyEvent.target = {};
      if (kind === 'empty') f.context.selectionRef = { current: [] };
      if (kind === 'no-asset') f.context.sprite = undefined;
      if (kind === 'handled') keyEvent.defaultPrevented = true;
      f.run()(keyEvent); expect(f.transformSelection).not.toHaveBeenCalled(); expect(keyEvent.preventDefault).not.toHaveBeenCalled();
    }
  });

  it('allows one pending move, and an old completion cannot clear a newer command after cancellation', async () => {
    const f = fixture(); const first = deferred(); const second = deferred(); f.transformSelection.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise); const run = f.run();
    run(event('ArrowRight')); const oldToken = f.pendingRef.current; run(event('ArrowRight', { repeat: true })); expect(f.transformSelection).toHaveBeenCalledOnce();
    const escape = event('Escape'); run(escape); expect(f.pendingRef.current).toBeUndefined(); expect(escape.stopPropagation).toHaveBeenCalledOnce();
    run(event('ArrowDown')); const newToken = f.pendingRef.current; expect(newToken).not.toBe(oldToken); expect(f.transformSelection).toHaveBeenCalledTimes(2);
    first.resolve(); await flush(); expect(f.pendingRef.current).toBe(newToken); second.resolve(); await flush(); expect(f.pendingRef.current).toBeUndefined();
  });

  it('reports an uncertain failure without replaying the move, then accepts an explicit new keypress', async () => {
    const f = fixture(); const failed = deferred(); f.transformSelection.mockImplementationOnce(() => failed.promise); const run = f.run(); run(event('ArrowLeft')); failed.reject(new Error('Disconnected')); await flush();
    expect(f.notify).toHaveBeenCalledOnce(); expect(f.transformSelection).toHaveBeenCalledOnce(); expect(f.pendingRef.current).toBeUndefined(); run(event('ArrowRight')); await flush(); expect(f.transformSelection).toHaveBeenCalledTimes(2);
  });

  it.each(['sprite', 'tilemap'] as const)('moves exact %s contents through the production transform and canonical Undo', async (kind) => {
    const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId];
    const sprite = asset.type === 'sprite' ? asset : undefined; const tilemap = asset.type === 'tilemap' ? asset : undefined;
    const layerId = asset.type === 'sprite' || asset.type === 'tilemap' ? asset.layerIds[0] : ''; const frameId = sprite?.frameIds[0]; const cel = sprite && frameId ? pixelCelForFrame(sprite, layerId, frameId)! : undefined;
    const values = kind === 'sprite' ? [5, 7, 9] : [0xa0000001, 0xe0000002, 3];
    if (sprite && cel) writePixels(cel, [{ x: 1, y: 1, index: values[0] }, { x: 2, y: 1, index: values[1] }, { x: 8, y: 8, index: values[2] }]);
    if (tilemap) writeTiles(tilemap.layers[layerId].chunks!, [{ x: 1, y: 1, gid: values[0] }, { x: 2, y: 1, gid: values[1] }, { x: 8, y: 8, gid: values[2] }]);
    let live = document; let applied: ReturnType<typeof applyTransaction> | undefined; const selection = [{ x: 1, y: 1 }, { x: 2, y: 1 }]; const selectionRef = { current: selection };
    const pendingRef = { current: undefined as object | undefined }; const gestureEpochRef = { current: 1 }; const notify = vi.fn(); const releaseHumanLock = vi.fn(async () => undefined);
    const readContext = () => ({ documentId: live.id, documentRevision: live.revision, activeAssetId: document.activeAssetId, assetId: asset.id, frameId, entityId: layerId, tool: 'select' });
    const context: Record<string, unknown> = { document, sprite, tilemap, selection, selectionRef, activeFrameId: frameId, selectedEntityId: layerId, tool: 'select', activeTileLayerEntry: tilemap ? { layer: tilemap.layers[layerId] } : undefined,
      mountedRef: { current: true }, selectionNudgePendingRef: pendingRef, gestureEpochRef, startRef: {}, mapObjectGestureRef: {}, lockPromiseRef: {}, selectionOffsetRef: {},
      pixelSelectionNudgeOffset, pixelSelectionBounds, transformPixelSelection, transformGridSelection, readPixel, readTileAt, editableSpriteLayer, celFor: pixelCelForFrame,
      cancelGesture: () => { pendingRef.current = undefined; gestureEpochRef.current += 1; }, pauseFramePlayback: vi.fn(), frameActions: { supersede: vi.fn(), isCurrent: () => true }, notify,
      window: { aidraw: { acquireHumanLock: async () => ({ acquired: true, lockId: 'move-lock' }), releaseHumanLock } },
      selectionActionCurrent: (action: PixelSelectionAction, committed = false) => pixelSelectionActionMatches(action, { context: readContext(), selection: selectionRef.current, epoch: gestureEpochRef.current }, committed),
      applyGuarded: async (label: string, operations: CanvasOperation[], expectedDocumentRevision: number) => { applied = applyTransaction(live, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, expectedDocumentRevision }); live = applied.document as PixelDocument; return true; },
      setSelection: (points: typeof selection) => { selectionRef.current = points; },
    };
    context.beginSelectionAction = handler('beginSelectionAction', context); context.applySelectionAction = handler('applySelectionAction', context); const transform = vi.fn(handler('transformSelection', context)); context.transformSelection = transform;
    handler('onCanvasKeyDown', context)(event('ArrowRight', { shiftKey: true })); await transform.mock.results[0].value; await flush();
    const read = (value: PixelDocument, x: number, y: number) => { const active = value.pixelAssets[asset.id]; return active.type === 'sprite' ? readPixel(active.cels[cel!.id], x, y) : active.type === 'tilemap' ? readTileAt(active.layers[layerId].chunks!, x, y) : -1; };
    expect([read(live, 1, 1), read(live, 2, 1), read(live, 11, 1), read(live, 12, 1), read(live, 8, 8)]).toEqual([0, 0, values[0], values[1], values[2]]);
    expect(selectionRef.current).toEqual([{ x: 11, y: 1 }, { x: 12, y: 1 }]); expect(releaseHumanLock).toHaveBeenCalledExactlyOnceWith('move-lock'); expect(notify).not.toHaveBeenCalled();
    const undone = applyTransaction(live, applied!.inverse).document as PixelDocument;
    expect([read(undone, 1, 1), read(undone, 2, 1), read(undone, 11, 1), read(undone, 12, 1), read(undone, 8, 8)]).toEqual([values[0], values[1], 0, 0, values[2]]);
  });

  it('advertises the route only in pixel help and binds it to the canvas key handler', () => {
    const find = (mode: 'pixel' | 'illustration') => shortcutSections(mode).flatMap((section) => section.entries).find((entry) => entry.id === 'move-pixel-selection');
    expect(find('pixel')).toMatchObject({ keys: ['Arrow keys', 'Shift + Arrow keys'] }); expect(find('illustration')).toBeUndefined();
    expect(source.includes('onKeyDown={onCanvasKeyDown}')).toBe(true); expect(source.includes('Shift+ArrowUp Shift+ArrowDown')).toBe(true);
  });
});

function ownedFixture() {
  const f = fixture(), document = createPixelDocument('project'), sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  let live: PixelDocument | undefined = document; const mountedRef = { current: true };
  Object.assign(f.context, { document, sprite, mountedRef, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } });
  const predicates: string[] = [];
  const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'createSpriteFrameActionGuard') predicates.push(node.arguments[0].getText(parsed)); ts.forEachChild(node, visit); };
  visit(parsed); if (predicates.length !== 1) throw new Error('Expected one pixel frame owner predicate');
  const current = runInNewContext(ts.transpileModule(`(${predicates[0]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, f.context) as () => boolean;
  const frameActions = createSpriteFrameActionGuard(current); frameActions.attach(); f.context.frameActions = frameActions;
  const retire = (reason: 'unmounted' | 'detached' | 'other-document' | 'other-asset') => {
    if (reason === 'unmounted') mountedRef.current = false;
    else if (reason === 'detached') frameActions.detach();
    else if (reason === 'other-document') live = createPixelDocument('sprite');
    else { const map = createPixelTilemap('Other map'); live = { ...document, activeAssetId: map.id, assetIds: [...document.assetIds, map.id], pixelAssets: { ...document.pixelAssets, [map.id]: map } }; }
  };
  return { ...f, document, mountedRef, frameActions, retire };
}
const sourceRetirements = ['unmounted', 'detached', 'other-document', 'other-asset'] as const;
describe('pixel canvas key source ownership', () => {
  it.each(sourceRetirements.flatMap(reason => ['Escape', 'ArrowLeft', 'ArrowDown'].map(key => ({ reason, key }))))('leaves $key untouched after $reason', ({ reason, key }) => {
    const f = ownedFixture(), before = structuredClone(f.document), token = {}; f.pendingRef.current = token; const run = f.run(); f.retire(reason); const keyEvent = event(key); run(keyEvent);
    expect(f.frameActions.isCurrent()).toBe(false); expect(keyEvent.preventDefault).not.toHaveBeenCalled(); expect(keyEvent.stopPropagation).not.toHaveBeenCalled();
    expect(f.context.cancelGesture).not.toHaveBeenCalled(); expect(f.transformSelection).not.toHaveBeenCalled(); expect(f.pendingRef.current).toBe(token); expect(f.notify).not.toHaveBeenCalled(); expect(f.document).toEqual(before);
  });
  it.each(['escape', 'replacement-token', 'unmounted', 'detached', 'other-asset'] as const)('keeps an old nudge failure quiet after %s', async (reason) => {
    const f = ownedFixture(), old = deferred(), next = deferred(), before = structuredClone(f.document); f.transformSelection.mockImplementationOnce(() => old.promise).mockImplementationOnce(() => next.promise);
    const run = f.run(); run(event('ArrowLeft')); const token = f.pendingRef.current;
    if (reason === 'escape' || reason === 'replacement-token') run(event('Escape')); else f.retire(reason);
    if (reason === 'replacement-token') run(event('ArrowDown')); const replacement = f.pendingRef.current;
    old.reject(new Error('Old lock or transaction reply lost')); await flush();
    expect(f.notify).not.toHaveBeenCalled(); expect(f.pendingRef.current).toBe(replacement === token ? undefined : replacement); expect(f.document).toEqual(before);
    expect(f.transformSelection).toHaveBeenCalledTimes(reason === 'replacement-token' ? 2 : 1);
    if (reason === 'replacement-token') { next.reject(new Error('Current result uncertain')); await flush(); expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Could not confirm'), 'warning'); expect(f.pendingRef.current).toBeUndefined(); expect(f.transformSelection).toHaveBeenCalledTimes(2); }
  });
  it('retains current nudge uncertainty after same-source supersession', async () => {
    const f = ownedFixture(), pending = deferred(); f.transformSelection.mockImplementationOnce(() => pending.promise); f.run()(event('ArrowLeft')); f.frameActions.supersede(); expect(f.frameActions.isCurrent()).toBe(true);
    pending.reject(new Error('Current result uncertain')); await flush(); expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Could not confirm'), 'warning'); expect(f.pendingRef.current).toBeUndefined(); expect(f.transformSelection).toHaveBeenCalledOnce();
  });
});
