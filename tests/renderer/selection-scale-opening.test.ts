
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
import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, pixelCelForFrame, readPixel, readTileAt, writePixels, writeTiles, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { pixelSelectionActionMatches, type PixelSelectionAction } from '../../src/common/pixel-selection-action';
import { pixelGestureContextMatches } from '../../src/common/pixel-gesture';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { scaleGridSelection } from '../../src/common/grid-selection';
import { editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, any>): (...args: any[]) => any {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed);
    if ((name === 'openSelectionScale' || name === 'closeSelectionScale') && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))) {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const title = attributes.find((entry) => entry.name.getText(parsed) === 'title')?.initializer;
      const expected = name === 'openSelectionScale' ? 'Scale selected cells by independent integer factors' : 'Integer-scale selection';
      if (title && ts.isStringLiteral(title) && title.text === expected) {
        const callback = attributes.find((entry) => entry.name.getText(parsed) === (name === 'openSelectionScale' ? 'onClick' : 'onClose'))?.initializer;
        if (callback && ts.isJsxExpression(callback) && callback.expression && !ts.isIdentifier(callback.expression)) expression = callback.expression.getText(parsed);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  if (!expression && name === 'selectionViewIsCurrent') return () => true; // The predecessor did not call this helper.
  if (!expression) throw new Error('Missing production handler ' + name);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { ...context });
}

function fixture(kind: 'sprite' | 'tilemap' = 'sprite') {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId];
  const sprite = asset.type === 'sprite' ? asset : undefined; const tilemap = asset.type === 'tilemap' ? asset : undefined;
  const layerId = asset.type === 'sprite' || asset.type === 'tilemap' ? asset.layerIds[0] : ''; const activeFrameId = sprite?.frameIds[0];
  const cel = sprite ? pixelCelForFrame(sprite, layerId, activeFrameId!)! : undefined;
  const value = kind === 'sprite' ? 3 : 0xa0000001;
  if (cel) writePixels(cel, [{ x: 1, y: 1, index: value }]);
  if (tilemap) writeTiles(tilemap.layers[layerId].chunks!, [{ x: 1, y: 1, gid: value }]);
  const selection = [{ x: 1, y: 1 }]; const selectionRef = { current: selection }; const gestureEpochRef = { current: 1 };
  let live = document; let current = true; let applied: ReturnType<typeof applyTransaction> | undefined;
  const notify = vi.fn(); const acquireHumanLock = vi.fn(async (): Promise<{ acquired: boolean; lockId?: string }> => ({ acquired: true, lockId: 'scale-lock' })); const releaseHumanLock = vi.fn(async () => undefined);
  const applyGuarded = vi.fn(async (label: string, operations: CanvasOperation[], revision: number) => {
    applied = applyTransaction(live, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, expectedDocumentRevision: revision, actor: HUMAN_ACTOR, label, operations, createdAt: nowIso() });
    live = applied.document as PixelDocument; return true;
  });
  const context: Record<string, any> = { document, sprite, tilemap, activeFrameId, selectedEntityId: layerId, tool: 'select', selection, selectionRef, gestureEpochRef,
    activeTileLayerEntry: tilemap ? { layer: tilemap.layers[layerId] } : undefined, scaleGridSelection, pixelSelectionBounds, readPixel, readTileAt, editableSpriteLayer, celFor: pixelCelForFrame, pixelGestureContextMatches, createId,
    notify, applyGuarded, window: { aidraw: { acquireHumanLock, releaseHumanLock } }, frameActions: { isCurrent: () => current, supersede: vi.fn() },
    pauseFramePlayback: vi.fn(), cancelGesture: vi.fn(() => { gestureEpochRef.current += 1; }), beginFrameAction: vi.fn(), selectionScaleOpeningRef: { current: undefined },
    setSelection: vi.fn((points) => { selectionRef.current = points; }),
  };
  context.readFrameId = () => context.activeFrameId;
  context.readGestureContext = () => ({ documentId: live.id, documentRevision: live.revision, activeAssetId: live.activeAssetId, assetId: asset.id, frameId: context.activeFrameId, entityId: context.selectedEntityId, tool: context.tool });
  context.selectionActionCurrent = (action: PixelSelectionAction, committed = false) => pixelSelectionActionMatches(action, { context: context.readGestureContext(), selection: selectionRef.current, epoch: gestureEpochRef.current }, committed);
  context.setSelectionScaleOpen = vi.fn((opening) => { context.selectionScaleOpeningRef.current = opening; });
  const opening = { id: 'original', action: { context: context.readGestureContext(), selection, epoch: 1 }, pending: false };
  context.selectionScaleOpen = opening; context.selectionScaleOpeningRef.current = opening;
  const render = () => {
    context.beginSelectionAction = handler('beginSelectionAction', context); context.applySelectionAction = handler('applySelectionAction', context); context.selectionViewIsCurrent = handler('selectionViewIsCurrent', context);
    return { scale: handler('scaleSelection', context), close: handler('closeSelectionScale', context), open: handler('openSelectionScale', context) };
  };
  const read = (doc: PixelDocument, x: number, y: number) => { const active = doc.pixelAssets[asset.id]; return active.type === 'sprite' ? readPixel(active.cels[cel!.id], x, y) : active.type === 'tilemap' ? readTileAt(active.layers[layerId].chunks!, x, y) : -1; };
  return { context, document, opening, value, render, read, notify, acquireHumanLock, releaseHumanLock, applyGuarded, live: () => live, applied: () => applied, retire: () => { current = false; }, revise: () => { live = { ...live, revision: live.revision + 1 }; context.document = live; } };
}

describe('selection scale opening ownership (source callbacks)', () => {
  it.each(['frame', 'selection', 'revision'] as const)('does not retarget an open scale entry after its %s changes', async (change) => {
    const f = fixture();
    if (change === 'frame') f.context.activeFrameId = 'new-frame';
    if (change === 'selection') { f.context.selection = [{ x: 2, y: 2 }]; f.context.selectionRef.current = f.context.selection; }
    if (change === 'revision') f.revise();
    await f.render().scale(2, 2);
    expect(f.acquireHumanLock).not.toHaveBeenCalled(); expect(f.applyGuarded).not.toHaveBeenCalled(); expect(f.context.cancelGesture).not.toHaveBeenCalled();
    expect(f.context.selectionScaleOpeningRef.current).toBe(f.opening); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('Close Scale and reopen'), 'warning');
  });

  it.each(['scale', 'no-op', 'close'] as const)('retires an old %s callback without changing its successor', async (route) => {
    const f = fixture(); const old = f.render(); const successor = { ...f.opening, id: 'successor' }; f.context.selectionScaleOpeningRef.current = successor;
    if (route === 'close') old.close(); else await old.scale(route === 'no-op' ? 1 : 2, route === 'no-op' ? 1 : 2);
    expect(f.context.selectionScaleOpeningRef.current).toBe(successor); expect(f.context.cancelGesture).not.toHaveBeenCalled(); expect(f.acquireHumanLock).not.toHaveBeenCalled(); expect(f.applyGuarded).not.toHaveBeenCalled();
  });

  it.each(['sprite', 'tilemap'] as const)('scales exact %s contents and supports canonical Undo', async (kind) => {
    const f = fixture(kind); await f.render().scale(2, 2);
    expect([[1, 1], [2, 1], [1, 2], [2, 2]].map(([x, y]) => f.read(f.live(), x, y))).toEqual(Array(4).fill(f.value));
    expect(f.context.selectionScaleOpeningRef.current).toBeFalsy(); expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('scale-lock'); expect(f.notify).not.toHaveBeenCalled();
    const undone = applyTransaction(f.live(), f.applied()!.inverse).document as PixelDocument;
    expect([[1, 1], [2, 1], [1, 2], [2, 2]].map(([x, y]) => f.read(undone, x, y))).toEqual([f.value, 0, 0, 0]);
  });

  it('holds one pending save and preserves a refused entry for deliberate retry', async () => {
    const f = fixture(); let resolve!: (value: { acquired: boolean; lockId?: string }) => void;
    f.acquireHumanLock.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); const view = f.render();
    const pending = view.scale(2, 2); await view.scale(3, 3); expect(f.acquireHumanLock).toHaveBeenCalledOnce();
    resolve({ acquired: false }); await pending;
    expect(f.context.selectionScaleOpeningRef.current).toBe(f.opening); expect(f.opening.pending).toBe(false); expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('entry was kept'), 'warning');
    await view.scale(2, 2); expect(f.applyGuarded).toHaveBeenCalledOnce();
  });

  it('cancels a pending opening without applying its later lock result or closing a successor', async () => {
    const f = fixture(); let resolve!: (value: { acquired: boolean; lockId?: string }) => void;
    f.acquireHumanLock.mockImplementationOnce(() => new Promise((done) => { resolve = done; })); const view = f.render(); const pending = view.scale(2, 2); view.close();
    const successor = { ...f.opening, id: 'newer' }; f.context.selectionScaleOpeningRef.current = successor;
    resolve({ acquired: true, lockId: 'scale-lock' }); await pending;
    expect(f.applyGuarded).not.toHaveBeenCalled(); expect(f.context.selectionScaleOpeningRef.current).toBe(successor); expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('scale-lock'); expect(f.notify).not.toHaveBeenCalled();
  });

  it('refuses reopening an existing entry and rejects callbacks after unmount', async () => {
    const f = fixture(); const view = f.render(); view.open(); expect(f.context.setSelectionScaleOpen).not.toHaveBeenCalled(); f.retire(); await view.scale(1, 1); view.close();
    expect(f.context.setSelectionScaleOpen).not.toHaveBeenCalled(); expect(f.context.cancelGesture).not.toHaveBeenCalled(); expect(f.acquireHumanLock).not.toHaveBeenCalled();
  });

  it('creates a fresh source-bound opening after Cancel and leaves it untouched by the previous close callback', async () => {
    const f = fixture(); const previous = f.render(); previous.close(); previous.open();
    const next = f.context.selectionScaleOpeningRef.current;
    expect(next).toMatchObject({ id: expect.any(String), action: { selection: f.context.selection, epoch: f.context.gestureEpochRef.current } });
    expect(next).not.toBe(f.opening); previous.close(); expect(f.context.selectionScaleOpeningRef.current).toBe(next);
    f.context.selectionScaleOpen = next; await f.render().scale(2, 2); expect(f.applyGuarded).toHaveBeenCalledOnce();
  });
});
