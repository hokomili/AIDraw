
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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite, type TileMapObject } from '@aidraw/core';
import { useEditorStore } from '../../src/renderer/store';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';
import { mapObjectReplacementOperation } from '../../src/common/map-object-replacement';
import { requireWritableTileObject } from '../../src/common/tile-object-authoring';
import { layerSiblingMoveIndex } from '../../src/common/layer-tree';
import { planLayerTreeMove } from '@aidraw/core';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PixelLayers')!;
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => unknown {
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function snapshot(document: PixelDocument): WorkspaceSnapshot {
  return { workspaceRevision: 1, activeDocumentId: document.id, activeDocument: document, documents: [], jobs: [], canUndo: false, canRedo: false, agentHistories: [], checkpoints: [], mcp: { running: true, sessions: [] } };
}
function transaction(document: PixelDocument, operations: CanvasOperation[]): CanvasTransaction {
  return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Layer edit', operations };
}
function fixture(kind: 'sprite' | 'tilemap' = 'sprite') {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId];
  let live = structuredClone(document); let lastResult: ReturnType<typeof applyTransaction> | undefined;
  const requests = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (request) => {
    try { lastResult = applyTransaction(live, request); live = lastResult.document as PixelDocument; return { status: 'committed' }; }
    catch { return { status: 'conflict', message: 'Source changed' }; }
  });
  vi.stubGlobal('window', { aidraw: { applyTransaction: requests }, setTimeout: vi.fn() });
  useEditorStore.setState({ snapshot: snapshot(live) });
  const context: Record<string, unknown> = { document, asset, apply: useEditorStore.getState().apply, useEditorStore, structuredClone, mapObjectLayerWriteError, mapObjectReplacementOperation, notify: vi.fn() };
  context.mapGeometryOwner = { current: { mounted: true, pending: false, documentId: document.id, assetId: asset.id } };
  context.updateAsset = callback('updateAsset', context);
  const updateLayer = callback('updateLayer', context); context.updateLayer = updateLayer;
  return { document, asset, context, requests, updateAsset: context.updateAsset as (asset: typeof document.pixelAssets[string], label: string) => unknown, updateLayer, current: () => live, result: () => lastResult!, setLive(next: PixelDocument) { live = next; useEditorStore.setState({ snapshot: snapshot(live) }); } };
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('pixel layer inspector source admission', () => {
  it('cannot edit a different document carrying cloned asset IDs', async () => {
    const f = fixture(); const other = structuredClone(f.document); other.id = 'another-document'; other.name = 'Other'; f.setLive(other); const before = structuredClone(other);
    await f.updateAsset({ ...f.asset, name: 'Old panel edit' }, 'Rename asset');
    expect(f.current()).toEqual(before); expect(f.requests).not.toHaveBeenCalled();
  });
  it('refuses an edit from the prior active asset even when its nested revision is unchanged', async () => {
    const f = fixture(); const other = structuredClone(f.asset) as PixelSprite; other.id = 'other-sprite';
    const changed = applyTransaction(f.document, transaction(f.document, [{ kind: 'pixel.asset.add', asset: other }, { kind: 'pixel.active-asset.set', assetId: other.id }])).document as PixelDocument;
    expect(changed.pixelAssets[f.asset.id].revision).toBe(f.asset.revision); f.setLive(changed); const before = structuredClone(changed);
    await f.updateAsset({ ...f.asset, name: 'Old panel edit' }, 'Rename asset'); expect(f.current()).toEqual(before);
  });
  it('keeps a valid revision-bound layer edit and its exact inverse', async () => {
    const f = fixture(); if (f.asset.type !== 'sprite') throw new Error('Expected sprite'); const layer = f.asset.layers[f.asset.layerIds[0]];
    await f.updateLayer(layer, { name: 'Renamed' }, 'Rename layer');
    expect(f.requests).toHaveBeenCalledOnce(); expect(f.requests.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision);
    const current = f.current().pixelAssets[f.asset.id]; if (current.type !== 'sprite') throw new Error('Expected sprite'); expect(current.layers[layer.id].name).toBe('Renamed');
    const restored = applyTransaction(f.current(), f.result().inverse).document as PixelDocument; const original = restored.pixelAssets[f.asset.id]; if (original.type !== 'sprite') throw new Error('Expected sprite'); expect(original.layers).toEqual(f.asset.layers);
  });
  it('returns tile-object refusal and confirmation with exact authored Undo', async () => {
    const f = fixture('tilemap'); if (f.asset.type !== 'tilemap') throw new Error('Expected map');
    const layer = f.asset.layers[f.asset.layerIds[0]]; layer.type = 'object'; delete layer.chunks;
    const object: TileMapObject = { id: 'door', type: 'tile', gid: 1, x: 0, y: 0, width: 16, height: 16, rotation: 0, name: 'Door', className: '', properties: { cost: 1 } };
    layer.objects = [object]; f.setLive(structuredClone(f.document)); Object.assign(f.context, { selectedLayer: layer, requireWritableTileObject, Error });
    const replace = callback('replaceTileObject', f.context); const next = { ...object, properties: { cost: 2 } };
    f.requests.mockResolvedValueOnce({ status: 'conflict', message: 'Source changed' });
    expect(await replace(next, 'Edit property')).toBe(false); expect(f.current()).toEqual(f.document);
    expect(await replace(next, 'Edit property')).toBe(true);
    const changed = f.current().pixelAssets[f.asset.id]; if (changed.type !== 'tilemap') throw new Error('Expected map'); expect(changed.layers[layer.id].objects).toEqual([next]);
    const restored = (applyTransaction(f.current(), f.result().inverse).document as PixelDocument).pixelAssets[f.asset.id];
    expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });

  it('binds object-layer content to the same observed document revision', async () => {
    const f = fixture('tilemap'); if (f.asset.type !== 'tilemap') throw new Error('Expected map'); const layer = f.asset.layers[f.asset.layerIds[0]]; layer.type = 'object'; layer.objects = []; delete layer.chunks;
    f.setLive(structuredClone(f.document)); await f.updateLayer(layer, { objects: [{ id: 'shape', type: 'rectangle', x: 0, y: 0, width: 8, height: 8, properties: {} }] }, 'Add object');
    expect(f.requests).toHaveBeenCalledOnce(); expect(f.requests.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision);
  });
});

describe('pixel layer move feedback', () => {
  function grouped() {
    const f = fixture(); if (f.asset.type !== 'sprite') throw new Error('Expected sprite');
    const layer = f.asset.layers[f.asset.layerIds[0]];
    const group = { ...layer, id: 'group', name: 'Group', type: 'group' as const, childIds: ['nested'] };
    const nested = { ...layer, id: 'nested', name: 'Nested', type: 'group' as const, parentId: 'group', childIds: [] };
    f.asset.layers.group = group; f.asset.layers.nested = nested; f.asset.layerIds.push('group'); f.setLive(structuredClone(f.document));
    Object.assign(f.context, { planLayerTreeMove, Error });
    return { ...f, layer, group, move: callback('moveLayer', f.context) };
  }

  it('reports a refused cyclic drop without throwing or dispatching a transaction', () => {
    const f = grouped(); const before = structuredClone(f.current());
    if (f.asset.type !== 'sprite') throw new Error('Expected sprite');
    const expand = vi.fn(); const clear = vi.fn();
    Object.assign(f.context, { currentDraggedLayerId: () => f.group.id, layerTable: f.asset.layers, setDraggedLayerId: clear, moveLayer: f.move, setCollapsedLayerIds: expand });
    expect(() => callback('dropLayer', f.context)({ altKey: true, preventDefault: vi.fn(), stopPropagation: vi.fn() }, f.asset.type === 'sprite' ? f.asset.layers.nested : undefined)).not.toThrow();
    expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('descendants'), 'warning');
    expect(clear).toHaveBeenCalledExactlyOnceWith(undefined); expect(expand).not.toHaveBeenCalled();
    expect(f.requests).not.toHaveBeenCalled(); expect(f.current()).toEqual(before);
  });

  it('returns confirmed valid group placement and preserves exact authored Undo', async () => {
    const f = grouped(); expect(await f.move(f.layer, 'group', 0)).toBe(true);
    const current = f.current().pixelAssets[f.asset.id]; if (current.type !== 'sprite') throw new Error('Expected sprite');
    expect(current.layers.group.childIds).toEqual([f.layer.id, 'nested']); expect(current.layers[f.layer.id].parentId).toBe('group');
    const restored = (applyTransaction(f.current(), f.result().inverse).document as PixelDocument).pixelAssets[f.asset.id];
    expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });
});

describe('pixel layer order controls', () => {
  function ordered(kind: 'sprite' | 'tilemap') {
    const f = fixture(kind); if (f.asset.type === 'tileset') throw new Error('Expected layered asset');
    const original = f.asset.layers[f.asset.layerIds[0]];
    const upper = { ...structuredClone(original), id: 'upper', name: 'Upper' };
    f.asset.layers.upper = upper as never; f.asset.layerIds.push('upper'); f.setLive(structuredClone(f.document));
    const deletionLifetime = { current: { mounted: true, pending: false } };
    Object.assign(f.context, { planLayerTreeMove, layerSiblingMoveIndex, layerTable: f.asset.layers, selectedLayer: original, deletionLifetime, Error });
    f.context.moveLayer = callback('moveLayer', f.context);
    return { ...f, original, deletionLifetime, move: callback('moveSelectedLayerBy', f.context) };
  }
  it.each(['sprite', 'tilemap'] as const)('moves a %s layer upward by one sibling with exact Undo', async (kind) => {
    const f = ordered(kind); expect(await f.move(1)).toBe(true);
    const changed = f.current().pixelAssets[f.asset.id]; if (changed.type === 'tileset') throw new Error('Expected layers');
    expect(changed.layerIds).toEqual(['upper', f.original.id]); expect(changed.layers[f.original.id].parentId).toBe(f.original.parentId);
    const restored = (applyTransaction(f.current(), f.result().inverse).document as PixelDocument).pixelAssets[f.asset.id];
    expect(restored).toEqual({ ...f.asset, revision: restored.revision, updatedAt: restored.updatedAt });
  });
  it('leaves boundary, pending-deletion and unmounted controls inert', async () => {
    const f = ordered('sprite'); await f.move(-1); f.deletionLifetime.current.pending = true; await f.move(1);
    f.deletionLifetime.current.pending = false; f.deletionLifetime.current.mounted = false; await f.move(1); expect(f.requests).not.toHaveBeenCalled();
  });
  it('keeps newer canonical changes when the reviewed layer order becomes stale', async () => {
    const f = ordered('tilemap'); const changed = structuredClone(f.document); changed.revision++; f.setLive(changed);
    expect(await f.move(1)).toBe(false); expect(f.current()).toEqual(changed); expect(f.requests.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision);
  });
  it('exposes native buttons that keep focus at the order boundary', () => {
    const start = source.indexOf('<div className="layer-order-controls"', source.indexOf('export function PixelLayers'));
    const controls = source.slice(start, source.indexOf('</div>', start));
    expect(controls).toContain('aria-label="Layer stacking order"'); expect(controls).toContain('moveSelectedLayerBy(1)'); expect(controls).toContain('moveSelectedLayerBy(-1)');
    expect(controls.match(/type="button" aria-disabled=/g)).toHaveLength(2); expect(controls).not.toMatch(/\sdisabled=/);
  });
});
