import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelTilemap, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { planTileObjectCreation, requireTileObjectPlacementTileset } from '../../src/common/tile-object-authoring';
import { composedVisibleTilemapLayers, tilemapLayerScreenTranslation } from '../../src/common/tilemap-layer-composition';
import { clientPointToTilemapObjectAnchor } from '../../src/renderer/canvas/pixel-coordinates';
import { pixelSelectionActionMatches, type PixelSelectionAction } from '../../src/common/pixel-selection-action';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let expression: string | undefined;
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'placeTileObject' && node.initializer) expression = node.initializer.getText(parsed);
  ts.forEachChild(node, visit);
}
visit(parsed);
if (!expression) throw new Error('Missing production tile placement handler');
const code = ts.transpileModule(`const handler = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

function fixture() {
  const document = createPixelDocument('project');
  const tileset = createPixelTileset('Actors', document.activeAssetId, 16, 16, 2, 2);
  const tilemap = createPixelTilemap('Map'); tilemap.tilesetIds = [tileset.id];
  const layer = tilemap.layers[tilemap.layerIds[0]]; layer.type = 'object'; delete layer.chunks; layer.objects = [];
  document.pixelAssets[tileset.id] = tileset; document.pixelAssets[tilemap.id] = tilemap; document.assetIds.push(tileset.id, tilemap.id); document.activeAssetId = tilemap.id;
  let live: PixelDocument = document;
  const current = { context: { documentId: document.id, documentRevision: document.revision, activeAssetId: tilemap.id, assetId: tilemap.id, entityId: layer.id, tool: 'tile-object' }, selection: [] as { x: number; y: number }[], epoch: 1 };
  const beginSelectionAction = () => ({ context: { ...current.context }, selection: current.selection, epoch: current.epoch });
  const selectionActionCurrent = (action: PixelSelectionAction, committed = false) => pixelSelectionActionMatches(action, current, committed);
  const lock = deferred<{ acquired: boolean; lockId?: string }>();
  const completion = deferred<boolean>(); const dispatched = deferred<void>();
  const releaseHumanLock = vi.fn(async () => undefined);
  const apply = vi.fn<(label: string, operations: CanvasOperation[], revision?: number) => Promise<boolean>>(async () => { dispatched.resolve(); return completion.promise; });
  const setSelectedEntity = vi.fn(); const setTool = vi.fn(); const setRightPanel = vi.fn(); const notify = vi.fn();
  const environment = { document, tilemap, selectedEntityId: layer.id, tileObjectTilesetId: tileset.id, tileObjectTileset: tileset, tileObjectPlacementTileId: 1, activeTileTransforms: { hFlip: false, vFlip: false, diagonal: false },
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: live } }) },
    composedVisibleTilemapLayers, requireTileObjectPlacementTileset, tilemapLayerScreenTranslation, clientPointToTilemapObjectAnchor, planTileObjectCreation, createId,
    pan: { x: 0, y: 0 }, view: { offsetX: 0, offsetY: 0, scale: 16 }, size: { width: 320, height: 320 },
    window: { aidraw: { acquireHumanLock: () => lock.promise, releaseHumanLock } }, apply, applyGuarded: apply,
    beginSelectionAction, selectionActionCurrent, setSelectedEntity, setTool, setRightPanel, notify,
  };
  const handler: (event: unknown) => Promise<void> = runInNewContext(`(() => { ${code}; return handler; })()`, environment);
  const start = () => handler({ button: 0, clientX: 32, clientY: 48, currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 320 }) } });
  return { document, tilemap, layer, current, lock, completion, dispatched, apply, setSelectedEntity, setTool, setRightPanel, releaseHumanLock, notify, start, setLive: (value: PixelDocument) => { live = value; } };
}

describe('production tile placement callback ownership (source, not native dispatch)', () => {
  it.each(['entity', 'tool', 'epoch'] as const)('retires a waiting placement after a newer %s choice', async (change) => {
    const f = fixture(); f.completion.resolve(true); const result = f.start();
    if (change === 'entity') f.current.context.entityId = 'another-layer';
    if (change === 'tool') f.current.context.tool = 'select';
    if (change === 'epoch') f.current.epoch += 2;
    f.lock.resolve({ acquired: true, lockId: 'owned' }); await result;
    expect(f.apply).not.toHaveBeenCalled(); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled();
    expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned');
  });

  it('does not replace selection or tools after a dispatched transaction completes for an older intent', async () => {
    const f = fixture(); const result = f.start(); f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise;
    f.current.context.tool = 'eraser'; f.current.context.entityId = 'new-layer'; f.completion.resolve(true); await result;
    expect(f.apply).toHaveBeenCalledOnce(); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled(); expect(f.setRightPanel).not.toHaveBeenCalled();
    expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('owned');
  });

  it('retains denied-lock state without submitting or changing selection', async () => {
    const f = fixture(); const result = f.start(); f.lock.resolve({ acquired: false }); await result;
    expect(f.apply.mock.calls.length).toBe(0); expect(f.releaseHumanLock).not.toHaveBeenCalled(); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledOnce();
  });

  it.each(['acquire', 'commit'] as const)('reports an uncertain %s failure without retrying or selecting an object', async (phase) => {
    const f = fixture(); const result = f.start();
    if (phase === 'acquire') f.lock.reject(new Error('Disconnected'));
    else { f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise; f.completion.reject(new Error('Disconnected')); }
    await result;
    expect(f.apply.mock.calls.length).toBe(phase === 'acquire' ? 0 : 1); expect(f.releaseHumanLock).toHaveBeenCalledTimes(phase === 'acquire' ? 0 : 1);
    expect(f.notify).toHaveBeenCalledExactlyOnceWith('Could not confirm tile-object placement. Check the map before trying again.', 'warning'); expect(f.setSelectedEntity).not.toHaveBeenCalled(); expect(f.setTool).not.toHaveBeenCalled();
  });

  it.each(['before', 'after'] as const)('guards atlas placement and retains exact Undo with reply %s the committed snapshot', async (timing) => {
    const f = fixture(); const result = f.start(); f.lock.resolve({ acquired: true, lockId: 'owned' }); await f.dispatched.promise;
    if (timing === 'after') f.current.context.documentRevision += 1;
    f.completion.resolve(true); await result;
    const [label, operations, expectedDocumentRevision] = f.apply.mock.calls[0];
    expect(expectedDocumentRevision).toBe(f.document.revision);
    const tx = { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, label, operations, expectedDocumentRevision, createdAt: nowIso() };
    const switched = applyTransaction(f.document, { ...tx, operations: [{ kind: 'pixel.active-asset.set', assetId: f.document.assetIds[0] }] }).document;
    expect(() => applyTransaction(switched, tx)).toThrow(/Document revision changed/);
    const applied = applyTransaction(f.document, tx); const map = (applied.document as PixelDocument).pixelAssets[f.tilemap.id]; if (map.type !== 'tilemap') throw new Error('Expected map');
    expect(map.layers[f.layer.id].objects).toHaveLength(1);
    expect(f.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(map.layers[f.layer.id].objects![0].id); expect(f.setTool).toHaveBeenCalledExactlyOnceWith('select');
    const undone = applyTransaction(applied.document, applied.inverse); const restored = (undone.document as PixelDocument).pixelAssets[f.tilemap.id]; if (restored.type !== 'tilemap') throw new Error('Expected map');
    expect(restored.layers[f.layer.id].objects).toEqual([]);
  });
});
