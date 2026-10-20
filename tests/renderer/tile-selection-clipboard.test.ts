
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
import { applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTilemap, createPixelTileset, encodeTiledGid, HUMAN_ACTOR, nowIso, readTileAt, resolveTilesetForGid, writeTiles, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { captureGridSelection, placeGridClipboard } from '../../src/common/grid-selection';
import { pixelSelectionBounds } from '../../src/common/pixel-selection';
import { assertTileSelectionClipboardCompatible, createTileSelectionClipboard, type TileSelectionClipboard } from '../../src/common/tile-selection-clipboard';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): () => Promise<unknown> {
  let expression: string | undefined;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing production handler ' + name);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}

function fixture() {
  const document = createPixelDocument('project');
  const sprite = createPixelSprite('Tiles', 32, 16);
  const tileset = createPixelTileset('Original tiles', sprite.id, 16, 16, 2, 1);
  const unrelated = createPixelTileset('Other tiles', sprite.id, 16, 16, 2, 1);
  const from = createPixelTilemap('Source'); const to = createPixelTilemap('Destination');
  from.tilesetIds = [tileset.id]; to.tilesetIds = [tileset.id];
  for (const asset of [sprite, tileset, unrelated, from, to]) { document.assetIds.push(asset.id); document.pixelAssets[asset.id] = asset; }
  document.activeAssetId = from.id;
  const selection = [{ x: 1, y: 1 }, { x: 2, y: 1 }]; const raw = encodeTiledGid(2, { hFlip: true, diagonal: true });
  writeTiles(from.layers[from.layerIds[0]].chunks!, [{ x: 1, y: 1, gid: raw }]);
  writeTiles(to.layers[to.layerIds[0]].chunks!, [{ x: 4, y: 4, gid: 1 }, { x: 5, y: 4, gid: 1 }]);
  const notify = vi.fn(); const acquireHumanLock = vi.fn(async () => ({ acquired: true, lockId: 'paste-lock' })); const releaseHumanLock = vi.fn(async () => undefined);
  let live = document; let applied: ReturnType<typeof applyTransaction> | undefined;
  const applySelectionAction = vi.fn(async (_action: unknown, label: string, operations: CanvasOperation[]) => {
    applied = applyTransaction(live, { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, expectedDocumentRevision: live.revision, actor: HUMAN_ACTOR, label, operations, createdAt: nowIso() });
    live = applied.document as PixelDocument; return true;
  });
  const context: Record<string, unknown> = { document, sprite: undefined, tilemap: from, selection, activeTileLayerEntry: { layer: from.layers[from.layerIds[0]] },
    localSelectionClipboard: undefined, captureGridSelection, placeGridClipboard, pixelSelectionBounds, createTileSelectionClipboard, assertTileSelectionClipboardCompatible, readTileAt,
    setClipboardAvailable: vi.fn(), notify, cursor: { x: 4, y: 4 }, beginSelectionAction: () => ({}), selectionActionCurrent: () => true, applySelectionAction, setSelection: vi.fn(),
    window: { aidraw: { acquireHumanLock, releaseHumanLock } }, Error,
  };
  const copy = () => handler('copyLocalSelection', context)();
  const paste = () => { document.activeAssetId = to.id; context.tilemap = to; context.activeTileLayerEntry = { layer: to.layers[to.layerIds[0]] }; return handler('pasteLocalSelection', context)(); };
  return { document, from, to, tileset, unrelated, raw, context, notify, copy, paste, acquireHumanLock, releaseHumanLock, applySelectionAction, live: () => live, applied: () => applied };
}

describe('tile clipboard identities through actual copy/paste callbacks', () => {
  it.each(['different-tileset', 'missing-tileset', 'changed-local-id', 'removed-collection-tile'] as const)('refuses %s before taking a lock or submitting an edit', async (change) => {
    const f = fixture();
    if (change === 'removed-collection-tile') {
      f.tileset.spriteAssetId = undefined;
      f.tileset.tiles[1] = { id: 1, sourceX: 0, sourceY: 0, imageAssetId: f.document.assetIds[0], probability: 1, animation: [], collisions: [], properties: {} };
    }
    await f.copy(); f.notify.mockClear();
    if (change === 'different-tileset') f.to.tilesetIds = [f.unrelated.id];
    if (change === 'missing-tileset') f.to.tilesetIds = [];
    if (change === 'changed-local-id') f.tileset.firstGid = 2;
    if (change === 'removed-collection-tile') delete f.tileset.tiles[1];
    const clipboard = f.context.localSelectionClipboard; const before = structuredClone(f.document);
    await f.paste();
    expect(f.acquireHumanLock).not.toHaveBeenCalled(); expect(f.applySelectionAction).not.toHaveBeenCalled();
    expect(f.context.localSelectionClipboard).toBe(clipboard); expect(f.context.setSelection).not.toHaveBeenCalled();
    expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('same tileset and tile'), 'warning');
    expect(f.document.pixelAssets).toEqual(before.pixelAssets);
  });

  it('preserves all transform bits and selected clear cells across compatible maps, with exact Undo', async () => {
    const f = fixture(); await f.copy(); f.notify.mockClear(); await f.paste();
    const pasted = f.live().pixelAssets[f.to.id]; if (pasted.type !== 'tilemap') throw new Error('Missing map');
    const chunks = pasted.layers[pasted.layerIds[0]].chunks!;
    expect([readTileAt(chunks, 4, 4), readTileAt(chunks, 5, 4)]).toEqual([f.raw, 0]);
    expect(resolveTilesetForGid(f.live(), pasted, 2)?.tileset.id).toBe(f.tileset.id);
    expect(f.releaseHumanLock).toHaveBeenCalledExactlyOnceWith('paste-lock'); expect(f.notify).not.toHaveBeenCalled();
    const undone = applyTransaction(f.live(), f.applied()!.inverse).document as PixelDocument;
    const restored = undone.pixelAssets[f.to.id]; if (restored.type !== 'tilemap') throw new Error('Missing map');
    expect([readTileAt(restored.layers[restored.layerIds[0]].chunks!, 4, 4), readTileAt(restored.layers[restored.layerIds[0]].chunks!, 5, 4)]).toEqual([1, 1]);
  });

  it('keeps the previous clipboard if copying unresolved source tiles is refused', async () => {
    const f = fixture(); await f.copy(); const previous = f.context.localSelectionClipboard; f.notify.mockClear(); f.from.tilesetIds = [];
    expect(await f.copy()).toBe(false); expect(f.context.localSelectionClipboard).toBe(previous);
    expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('previous tile clipboard was kept'), 'warning'); expect(f.applySelectionAction).not.toHaveBeenCalled();
  });

  it('retains the project boundary and permits harmless tileset metadata changes', async () => {
    const f = fixture(); await f.copy(); f.tileset.name = 'Renamed'; f.tileset.revision += 1;
    await f.paste(); expect(f.applySelectionAction).toHaveBeenCalledOnce();
    const other = { ...f.document, id: 'another-project' };
    expect(() => assertTileSelectionClipboardCompatible(other, f.to, f.context.localSelectionClipboard as TileSelectionClipboard)).toThrow(/source project/);
  });

  it('captures each used base GID once and leaves copied cells and canonical input unchanged', () => {
    const f = fixture(); const grid = captureGridSelection([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], (x) => x === 0 ? 0 : x === 1 ? 2 : f.raw);
    const before = structuredClone({ document: f.document, grid }); const clipboard = createTileSelectionClipboard(f.document, f.from, grid);
    expect(clipboard.references).toEqual([{ gid: 2, tilesetId: f.tileset.id, localId: 1 }]); expect({ document: f.document, grid }).toEqual(before);
  });
});
