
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
import { cancelPixelGesture, pixelGestureContextMatches, type PendingPixelLockResult } from '../../src/common/pixel-gesture';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing gesture handler ' + name);
  return runInNewContext(`(() => { ${ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return callback; })()`, context);
}
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
function fixture(kind: 'pencil' | 'fill' | 'map' = 'pencil') {
  let resolve!: (lock: PendingPixelLockResult) => void; let reject!: (error: Error) => void;
  const pending = new Promise<PendingPixelLockResult>((done, fail) => { resolve = done; reject = fail; });
  const observed = pending.catch(() => undefined); const acquire = vi.fn(() => pending); const release = vi.fn(async () => undefined);
  const epoch = { current: 0 }; const lockRef = { current: undefined as Promise<PendingPixelLockResult> | undefined }; const start = { current: undefined as unknown }; const preview = { current: [] as unknown[] }; const captured = { current: undefined as unknown }; const notify = vi.fn();
  const cancelGesture = vi.fn(() => cancelPixelGesture(() => { epoch.current += 1; captured.current = undefined; start.current = undefined; preview.current = []; lockRef.current = undefined; }, lockRef.current ? [lockRef.current] : [], release));
  const document = { id: 'doc', revision: 7, activeAssetId: 'asset' }; const sprite = kind === 'map' ? undefined : { id: 'asset', width: 4, height: 4 }; const tilemap = kind === 'map' ? { id: 'asset', width: 4, height: 4 } : undefined; const tool = kind === 'fill' ? 'fill' : 'pencil'; const activeFrameId = sprite ? 'frame' : undefined;
  const context: Record<string, unknown> = { mountedRef: { current: true }, document, sprite, tilemap, asset: sprite ?? tilemap, tool, activeFrameId, selectedEntityId: 'layer', selectionRef: { current: [] }, gestureEpochRef: epoch, gestureContextRef: captured, lockPromiseRef: lockRef,
    cancelGesture, pixelGestureContextMatches, readGestureContext: () => ({ documentId: 'doc', documentRevision: 7, activeAssetId: 'asset', assetId: 'asset', frameId: activeFrameId, entityId: 'layer', tool }), mapTileGesturePlanRef: {}, wangTerrainGesturePlanRef: {},
    toPixel: () => ({ x: 1, y: 1 }), wrapEditing: false, frameActions: { supersede: vi.fn(), isCurrent: () => true }, pauseFramePlayback: vi.fn(), selectionCombination: {}, editableSpriteLayer: () => ({ id: 'layer' }), isMapCanvasTool: () => true, activeTileLayerEntry: {}, observeMapTileGesturePlan: () => ({}),
    pixelIndex: 1, compositePixelReader: () => () => 0, floodPixelRegion: () => ({ ok: true, runs: [{ x: 1, y: 1, length: 1 }] }),
    setLockPromise: (value: typeof lockRef.current) => { lockRef.current = value; }, setStart: (value: unknown) => { start.current = value; }, setCursor: vi.fn(), setPreview: (value: unknown[]) => { preview.current = value; }, setBulkPreview: vi.fn(), setStampPreview: vi.fn(), setTileStampPreview: vi.fn(), updatePreview: () => { preview.current = [{ x: 1, y: 1 }]; },
    window: { aidraw: { acquireHumanLock: acquire, releaseHumanLock: release } }, notify,
  };
  context.acquireGestureLock = handler('acquireGestureLock', context);
  const down = () => handler('onPointerDown', context)({ pointerId: 1, button: 0, currentTarget: { setPointerCapture: vi.fn() }, shiftKey: false, altKey: false });
  return { context, pending, observed, acquire, release, epoch, lockRef, start, preview, notify, cancelGesture, resolve, reject, down };
}

describe('held pixel gesture lock failure (production callbacks)', () => {
  it.each(['pencil', 'fill', 'map'] as const)('retires %s preview when acquisition rejects before pointer release', async (kind) => {
    const f = fixture(kind); await f.down(); expect(f.start.current).toBeDefined();
    f.reject(new Error('Disconnected')); await f.observed; await flush();
    expect(f.start.current).toBeUndefined(); expect(f.preview.current).toEqual([]); expect(f.lockRef.current).toBeUndefined(); expect(f.notify).toHaveBeenCalledOnce(); expect(f.acquire).toHaveBeenCalledOnce(); expect(f.release).not.toHaveBeenCalled();
    const apply = vi.fn(); Object.assign(f.context, { startRef: f.start, mapObjectGestureRef: {}, selectionOffsetRef: {}, panGestureRef: {}, applyGuarded: apply });
    f.context.onPointerMove = handler('onPointerMove', f.context);
    await handler('finish', f.context)({ pointerId: 1, currentTarget: { hasPointerCapture: () => true, releasePointerCapture: vi.fn() } });
    expect(apply).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledOnce();
  });

  it('cancels a denied lock while preserving its reason and never submitting a drawing', async () => {
    const f = fixture(); await f.down(); const held = f.lockRef.current!; f.resolve({ acquired: false }); await held; await flush();
    expect(f.start.current).toBeUndefined(); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('unavailable'), 'warning'); expect(f.acquire).toHaveBeenCalledOnce();
  });

  it('keeps a successful held gesture available and releases its lock on later cancellation', async () => {
    const f = fixture(); await f.down(); const held = f.lockRef.current!; f.resolve({ acquired: true, lockId: 'owned' }); await held;
    expect(f.start.current).toEqual({ x: 1, y: 1 }); expect(f.notify).not.toHaveBeenCalled(); await f.cancelGesture(); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned');
  });

  it.each(['rejected', 'denied'] as const)('does not cancel a newer gesture when an old acquisition is %s', async (result) => {
    const f = fixture(); await f.down(); const old = f.lockRef.current!; const cleanup = f.cancelGesture(); f.epoch.current += 1; f.start.current = { x: 3, y: 3 }; f.preview.current = [{ x: 3, y: 3 }];
    if (result === 'rejected') f.reject(new Error('Old request failed')); else f.resolve({ acquired: false });
    await old; await cleanup; expect(f.start.current).toEqual({ x: 3, y: 3 }); expect(f.preview.current).toEqual([{ x: 3, y: 3 }]); expect(f.notify).not.toHaveBeenCalled();
  });

  it('retires an owned draft on uncertain pointer completion without replaying the action', async () => {
    const f = fixture(); const run = handler('runGestureAction', f.context); const action = vi.fn(async () => { f.epoch.current += 1; f.start.current = { x: 2, y: 2 }; throw new Error('Lost commit reply'); });
    await run(action); expect(action).toHaveBeenCalledOnce(); expect(f.start.current).toBeUndefined(); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('Could not confirm'), 'warning');
  });

  it('contains late pointer failure without clearing a newer draft or replaying a committed action', async () => {
    const f = fixture(); let fail!: (error: Error) => void; let committed = false;
    const action = vi.fn(() => { committed = true; return new Promise<void>((_resolve, reject) => { fail = reject; }); });
    const pending = handler('runGestureAction', f.context)(action); f.epoch.current += 1; f.start.current = { x: 3, y: 3 }; fail(new Error('Lost release reply')); await pending;
    expect(committed).toBe(true); expect(action).toHaveBeenCalledOnce(); expect(f.start.current).toEqual({ x: 3, y: 3 }); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledOnce();
  });

  it('binds all held-lock acquisition paths and pointer boundaries to the guarded callbacks', () => {
    const start = source.indexOf('const onPointerDown = async'); const body = source.slice(start, source.indexOf('const onPointerMove =', start));
    expect((body.match(/acquireGestureLock\(/gu) ?? []).length).toBe(3); expect(body.includes('window.aidraw.acquireHumanLock')).toBe(false);
    expect(source.includes('onPointerDown={(event) => void runGestureAction(() => onPointerDown(event))}')).toBe(true);
    expect(source.includes('onPointerUp={(event) => void runGestureAction(() => finish(event))}')).toBe(true);
  });
});

function ownedGestureFixture(kind: 'pencil' | 'fill' | 'map') {
  const f = fixture(kind), mountedRef = { current: true }, asset = f.context.asset as { id: string; width: number; height: number };
  let live = { ...(f.context.document as { id: string; revision: number; activeAssetId: string }), kind: 'pixel', pixelAssets: { asset: { ...asset, type: kind === 'map' ? 'tilemap' : 'sprite' } } };
  Object.assign(f.context, { mountedRef, useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) } });
  const predicates: string[] = [];
  const visit = (node: ts.Node) => { if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'createSpriteFrameActionGuard') predicates.push(node.arguments[0].getText(parsed)); ts.forEachChild(node, visit); };
  visit(parsed); if (predicates.length !== 1) throw new Error('Expected one pixel frame owner predicate');
  const current = runInNewContext(ts.transpileModule(`(${predicates[0]})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, f.context) as () => boolean;
  const frameActions = createSpriteFrameActionGuard(current); frameActions.attach(); f.context.frameActions = frameActions;
  const retire = (reason: 'unmounted' | 'detached' | 'other-document' | 'other-asset') => {
    if (reason === 'unmounted') mountedRef.current = false;
    else if (reason === 'detached') frameActions.detach();
    else if (reason === 'other-document') live = { ...live, id: 'other' };
    else live = { ...live, activeAssetId: 'other' };
  };
  const data = () => structuredClone({ epoch: f.epoch.current, start: f.start.current, preview: f.preview.current, captured: (f.context.gestureContextRef as { current: unknown }).current });
  return { ...f, mountedRef, frameActions, retire, data };
}
const gestureScenes = (['pencil', 'fill', 'map'] as const).flatMap(kind => (['unmounted', 'detached', 'other-document', 'other-asset'] as const).map(reason => ({ kind, reason })));
describe('pixel gesture source ownership', () => {
  it.each(gestureScenes)('rejects $kind gesture entry after $reason', async ({ kind, reason }) => {
    const f = ownedGestureFixture(kind); f.start.current = { x: 3, y: 3 }; f.preview.current = [{ x: 3, y: 3 }]; const before = f.data(); f.retire(reason);
    const action = vi.fn(async () => { f.epoch.current += 1; f.start.current = undefined; f.preview.current = []; }); await handler('runGestureAction', f.context)(action);
    expect(f.frameActions.isCurrent()).toBe(false); expect(action).not.toHaveBeenCalled(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled(); expect(f.data()).toEqual(before); expect(f.acquire).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled();
  });
  it.each(gestureScenes)('preserves $kind state after a retired $reason completion fails', async ({ kind, reason }) => {
    const f = ownedGestureFixture(kind); let reject!: (error: Error) => void; const action = vi.fn(() => new Promise<void>((_resolve, fail) => { reject = fail; }));
    const pending = handler('runGestureAction', f.context)(action); f.retire(reason); f.start.current = { x: 3, y: 3 }; f.preview.current = [{ x: 3, y: 3 }]; const before = f.data(); reject(new Error('Lost commit or release reply')); await pending;
    expect(f.frameActions.isCurrent()).toBe(false); expect(action).toHaveBeenCalledOnce(); expect(f.cancelGesture).not.toHaveBeenCalled(); expect(f.notify).not.toHaveBeenCalled(); expect(f.data()).toEqual(before); expect(f.acquire).not.toHaveBeenCalled(); expect(f.release).not.toHaveBeenCalled();
  });
  it.each(gestureScenes.flatMap(scene => (['denied', 'rejected'] as const).map(result => ({ ...scene, result }))))('preserves $kind state when a $reason acquisition is $result', async ({ kind, reason, result }) => {
    const f = ownedGestureFixture(kind); await f.down(); const held = f.lockRef.current, cancellations = f.cancelGesture.mock.calls.length; expect(held).toBeDefined(); f.retire(reason); f.start.current = { x: 3, y: 3 }; f.preview.current = [{ x: 3, y: 3 }]; const before = f.data();
    if (result === 'denied') f.resolve({ acquired: false }); else f.reject(new Error('Old acquisition failed'));
    expect(await held).toEqual({ acquired: false }); await f.observed; await flush();
    expect(f.frameActions.isCurrent()).toBe(false); expect(f.cancelGesture).toHaveBeenCalledTimes(cancellations); expect(f.notify).not.toHaveBeenCalled(); expect(f.data()).toEqual(before); expect(f.lockRef.current).toBe(held); expect(f.acquire).toHaveBeenCalledOnce(); expect(f.release).not.toHaveBeenCalled();
  });
  it.each(['pencil', 'fill', 'map'] as const)('preserves a successful retired %s lock for explicit cleanup', async (kind) => {
    const f = ownedGestureFixture(kind); await f.down(); const held = f.lockRef.current, cancellations = f.cancelGesture.mock.calls.length; f.retire('other-asset'); f.resolve({ acquired: true, lockId: 'owned' });
    expect(await held).toEqual({ acquired: true, lockId: 'owned' }); expect(f.notify).not.toHaveBeenCalled(); expect(f.cancelGesture).toHaveBeenCalledTimes(cancellations); expect(f.release).not.toHaveBeenCalled(); await f.cancelGesture(); expect(f.cancelGesture).toHaveBeenCalledTimes(cancellations + 1); expect(f.release).toHaveBeenCalledExactlyOnceWith('owned'); expect(f.acquire).toHaveBeenCalledOnce();
  });
});
