import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, pixelCelForFrame, readPixel, readTileAt, writePixels, writeTiles, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { pixelSelectionNudgeOffset, shortcutSections } from '../../src/renderer/shortcuts';
import { pixelSelectionActionMatches, type PixelSelectionAction } from '../../src/common/pixel-selection-action';
import { pixelSelectionBounds, transformPixelSelection } from '../../src/common/pixel-selection';
import { transformGridSelection } from '../../src/common/grid-selection';
import { editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression: string | undefined;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing production handler ' + name);
  const code = ts.transpileModule(`const callback = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return runInNewContext(`(() => { ${code}; return callback; })()`, context);
}
function event(key: string, overrides: Record<string, unknown> = {}) {
  const canvas = {}; const nativeEvent = { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, isComposing: false, defaultPrevented: false, ...overrides };
  return { key, nativeEvent, defaultPrevented: false, target: canvas, currentTarget: canvas, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}
function deferred() { let resolve!: () => void; let reject!: (error: Error) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function fixture() {
  const pendingRef = { current: undefined as object | undefined }; const transformSelection = vi.fn(async (): Promise<void> => undefined); const notify = vi.fn();
  const context: Record<string, unknown> = { selectionNudgePendingRef: pendingRef, selectionRef: { current: [{ x: 1, y: 1 }] }, startRef: {}, mapObjectGestureRef: {}, lockPromiseRef: {}, selectionOffsetRef: {}, sprite: {}, tilemap: undefined,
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
      selectionNudgePendingRef: pendingRef, gestureEpochRef, startRef: {}, mapObjectGestureRef: {}, lockPromiseRef: {}, selectionOffsetRef: {},
      pixelSelectionNudgeOffset, pixelSelectionBounds, transformPixelSelection, transformGridSelection, readPixel, readTileAt, editableSpriteLayer, celFor: pixelCelForFrame,
      cancelGesture: () => { pendingRef.current = undefined; gestureEpochRef.current += 1; }, pauseFramePlayback: vi.fn(), frameActions: { supersede: vi.fn() }, notify,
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
