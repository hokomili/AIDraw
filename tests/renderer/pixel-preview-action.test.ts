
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
import { pixelPerfectStrokePoints, placePixelStamp, placeTileStamp } from '@aidraw/core';
import { assertPixelPreviewWork, mergePixelPreviewPoints, pixelPreviewLineLength } from '../../src/common/pixel-preview';
import { cancelPixelGesture } from '../../src/common/pixel-gesture';
import { expandSpriteSymmetry } from '../../src/common/sprite-symmetry';
import { bresenham } from '../../src/renderer/canvas/geometry';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed);
    if (ts.isFunctionDeclaration(node) && node.name?.getText(parsed) === name) expression = node.getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error('Missing production function ' + name);
  const code = ts.transpileModule(`const handler = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return runInNewContext(`(() => { ${code}; return handler; })()`, { ...context, Error });
}
function fixture(tool: string) {
  const previewRef = { current: [] as Array<{ x: number; y: number }> }; const cursorRef = { current: undefined as { x: number; y: number } | undefined };
  const stampPreviewRef = { current: [] as Array<{ x: number; y: number; index: number }> }; const tileStampPreviewRef = { current: [] as Array<{ x: number; y: number; gid: number }> };
  const notify = vi.fn(); const cancelGesture = vi.fn(() => { previewRef.current = []; stampPreviewRef.current = []; tileStampPreviewRef.current = []; });
  const setPreview = vi.fn((points) => { previewRef.current = points; }); const setStampPreview = vi.fn((points) => { stampPreviewRef.current = points; }); const setTileStampPreview = vi.fn((points) => { tileStampPreviewRef.current = points; });
  const symmetry = { mode: 'none' as 'none' | 'both', horizontalAxis: 8, verticalAxis: 8 };
  const context = { tool, cursorRef, previewRef, stampPreviewRef, tileStampPreviewRef, selectionRef: { current: [] }, symmetry, brushSize: 2, sprite: { width: 32, height: 32 } as { width: number; height: number } | undefined,
    tilemap: undefined as { width: number; height: number; infinite: boolean } | undefined, wrapEditing: false, activeTileStamp: undefined, mapTileGesturePlanRef: {},
    placementStamp: { id: 'stamp', name: 'Stamp', width: 2, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, index: 4 }, { x: 1, y: 0, index: 7 }] },
    placementTileStamp: { id: 'tiles', name: 'Tiles', width: 2, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, gid: 0xa0000001 }, { x: 1, y: 0, gid: 0xe0000002 }] },
    bresenham: vi.fn(bresenham), frameChanges: vi.fn(), brushPoints: vi.fn(handler('brushPoints', {})), placePixelStamp: vi.fn(placePixelStamp), placeTileStamp: vi.fn(placeTileStamp),
    assertPixelPreviewWork, mergePixelPreviewPoints, pixelPreviewLineLength, pixelPerfectStrokePoints, withSymmetry: (points: { x: number; y: number }[]) => expandSpriteSymmetry(points, symmetry), notify, cancelGesture, setPreview, setStampPreview, setTileStampPreview,
  };
  return { context, run: () => handler('updatePreview', context), previewRef, stampPreviewRef, tileStampPreviewRef, cursorRef, symmetry, notify, cancelGesture };
}

describe('production preview allocation admission (source, not native dispatch)', () => {
  it('refuses oversized bitmap-text symmetry before requesting a lock or dispatching a paint', async () => {
    const point = { x: 1, y: 2 }; const acquireHumanLock = vi.fn(); const applySelectionAction = vi.fn();
    const cells = Array.from({ length: 250001 }, (_, index) => ({ x: index % 501, y: Math.floor(index / 501) }));
    const paint = handler('addBitmapText', { bitmapTextPoint: point, bitmapTextPointRef: { current: point }, activeFrameId: 'frame', document: { bitmapFonts: [{ id: 'font' }] }, sprite: {}, beginSelectionAction: () => ({}), selectionActionCurrent: () => true,
      bitmapTextCells: () => cells, withSymmetry: (points: { x: number; y: number }[]) => expandSpriteSymmetry(points, { mode: 'both', horizontalAxis: 0, verticalAxis: 0 }), window: { aidraw: { acquireHumanLock } }, applySelectionAction,
    });
    await expect(paint({ text: 'large text', fontId: 'font' })).rejects.toThrow(/Symmetry expansion is limited/);
    expect(acquireHumanLock).not.toHaveBeenCalled(); expect(applySelectionAction).not.toHaveBeenCalled(); expect(cells).toHaveLength(250001);
  });

  it('cancels an over-budget release gesture synchronously and releases its delayed lock without committing', async () => {
    const f = fixture('line'); let resolve!: (value: { acquired: boolean; lockId: string }) => void;
    const pending = new Promise<{ acquired: boolean; lockId: string }>((yes) => { resolve = yes; });
    const lockPromiseRef = { current: pending as typeof pending | undefined }; const gestureContextRef = { current: {} as object | undefined };
    const releaseHumanLock = vi.fn(async () => undefined); const applyGuarded = vi.fn();
    const context: Record<string, unknown> = { ...f.context, lockPromiseRef, gestureContextRef, selectionNudgePendingRef: {}, mapObjectGestureRef: {}, gestureEpochRef: { current: 1 }, panGestureRef: {}, mapTileGesturePlanRef: {}, wangTerrainGesturePlanRef: {}, lassoDraftRef: {},
      useCallback: (callback: unknown) => callback, cancelPixelGesture, window: { aidraw: { releaseHumanLock } }, applyGuarded,
      setStart: vi.fn(), setBulkPreview: vi.fn(), setLassoPath: vi.fn(), setSelectionOffset: vi.fn(), setLockPromise: vi.fn(), setMapObjectGesture: vi.fn(),
    };
    const cancel = vi.fn(handler('cancelGesture', context)); context.cancelGesture = cancel;
    const update = handler('updatePreview', context); context.onPointerMove = () => update({ x: 0, y: 0 }, { x: 2000000, y: 0 });
    const releasePointerCapture = vi.fn();
    await handler('finish', context)({ pointerId: 3, currentTarget: { hasPointerCapture: () => true, releasePointerCapture } });
    expect(gestureContextRef.current).toBeUndefined(); expect(lockPromiseRef.current).toBeUndefined(); expect(applyGuarded).not.toHaveBeenCalled();
    expect(releasePointerCapture).toHaveBeenCalledExactlyOnceWith(3); expect(releaseHumanLock).not.toHaveBeenCalled();
    resolve({ acquired: true, lockId: 'late-lock' }); await cancel.mock.results[0].value;
    expect(releaseHumanLock).toHaveBeenCalledExactlyOnceWith('late-lock'); expect(applyGuarded).not.toHaveBeenCalled();
  });

  it.each(['line', 'rectangle', 'ellipse'])('refuses an oversized %s before rasterization and cancels the draft', (tool) => {
    const f = fixture(tool); f.run()({ x: 0, y: 0 }, { x: 2000000, y: 0 });
    expect(f.context.frameChanges).not.toHaveBeenCalled(); expect(f.context.setPreview).not.toHaveBeenCalled(); expect(f.cancelGesture).toHaveBeenCalledOnce(); expect(f.notify).toHaveBeenCalledOnce();
  });

  it.each(['pixel', 'tile', 'symmetric-pixel'] as const)('refuses excessive %s stamp expansion before line or stamp allocation', (kind) => {
    const f = fixture('stamp'); f.cursorRef.current = { x: 0, y: 0 };
    if (kind === 'tile') { f.context.sprite = undefined; f.context.tilemap = { width: 32, height: 32, infinite: true }; f.context.placementTileStamp.cells = Array.from({ length: 65536 }, (_, x) => ({ x, y: 0, gid: 1 })); }
    else { f.context.placementStamp.cells = Array.from({ length: 65536 }, (_, x) => ({ x, y: 0, index: 1 })); if (kind === 'symmetric-pixel') f.symmetry.mode = 'both'; }
    f.run()({ x: 0, y: 0 }, { x: kind === 'symmetric-pixel' ? 3 : 15, y: 0 });
    expect(f.context.bresenham).not.toHaveBeenCalled(); expect(f.context.placePixelStamp).not.toHaveBeenCalled(); expect(f.context.placeTileStamp).not.toHaveBeenCalled(); expect(f.cancelGesture).toHaveBeenCalledOnce();
  });

  it('refuses brush expansion before publishing points, and rejects invalid brush size before stencil allocation', () => {
    const f = fixture('eraser'); f.context.brushSize = 64; f.cursorRef.current = { x: 0, y: 0 }; f.run()({ x: 0, y: 0 }, { x: 999, y: 0 });
    expect(f.context.setPreview).not.toHaveBeenCalled(); expect(f.cancelGesture).toHaveBeenCalledOnce();
    const invalid = fixture('eraser'); invalid.context.brushSize = NaN; invalid.run()({ x: 0, y: 0 }, { x: 0, y: 0 });
    expect(invalid.context.brushPoints).not.toHaveBeenCalled(); expect(invalid.cancelGesture).toHaveBeenCalledOnce();
  });

  it('retains one preview cell for repeated broad-brush visits', () => {
    const f = fixture('eraser'); const run = f.run(); run({ x: 3, y: 4 }, { x: 3, y: 4 }); const first = structuredClone(f.previewRef.current); run({ x: 3, y: 4 }, { x: 3, y: 4 });
    expect(first).toHaveLength(4); expect(f.previewRef.current).toEqual(first); expect(f.notify).not.toHaveBeenCalled();
  });

  it('preserves ordered pixel-perfect revisits and refuses an oversized ordered buffer', () => {
    const f = fixture('pencil'); f.context.brushSize = 1; f.previewRef.current = [{ x: 0, y: 0 }, { x: 1, y: 0 }]; f.cursorRef.current = { x: 1, y: 0 };
    f.run()({ x: 0, y: 0 }, { x: 0, y: 0 }); expect(f.previewRef.current).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }]);
    f.previewRef.current = new Array(1000000); f.run()({ x: 0, y: 0 }, { x: 0, y: 0 }); expect(f.cancelGesture).toHaveBeenCalledOnce();
  });

  it.each(['pixel', 'tile'] as const)('keeps exact final %s stamp values on overlapping placements', (kind) => {
    const f = fixture('stamp'); if (kind === 'tile') { f.context.sprite = undefined; f.context.tilemap = { width: 32, height: 32, infinite: true }; }
    const run = f.run(); run({ x: 1, y: 1 }, { x: 1, y: 1 }); f.cursorRef.current = { x: 1, y: 1 }; run({ x: 2, y: 1 }, { x: 2, y: 1 });
    const points = kind === 'pixel' ? f.stampPreviewRef.current : f.tileStampPreviewRef.current;
    const key = kind === 'pixel' ? 'index' : 'gid'; const first = kind === 'pixel' ? 4 : 0xa0000001; const last = kind === 'pixel' ? 7 : 0xe0000002;
    expect(points).toEqual([{ x: 1, y: 1, [key]: first }, { x: 2, y: 1, [key]: first }, { x: 3, y: 1, [key]: last }]);
    expect(f.previewRef.current).toEqual([{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }]); expect(f.notify).not.toHaveBeenCalled();
  });
});
