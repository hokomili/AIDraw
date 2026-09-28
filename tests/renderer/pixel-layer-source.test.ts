import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { useEditorStore } from '../../src/renderer/store';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';
import { mapObjectLayerWriteError } from '../../src/renderer/map-object-editing';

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
  const context: Record<string, unknown> = { document, asset, apply: useEditorStore.getState().apply, useEditorStore, structuredClone, mapObjectLayerWriteError, notify: vi.fn() };
  context.updateAsset = callback('updateAsset', context);
  return { document, asset, context, requests, updateAsset: context.updateAsset as (asset: typeof document.pixelAssets[string], label: string) => unknown, updateLayer: callback('updateLayer', context), current: () => live, result: () => lastResult!, setLive(next: PixelDocument) { live = next; useEditorStore.setState({ snapshot: snapshot(live) }); } };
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
  it('binds object-layer content to the same observed document revision', async () => {
    const f = fixture('tilemap'); if (f.asset.type !== 'tilemap') throw new Error('Expected map'); const layer = f.asset.layers[f.asset.layerIds[0]]; layer.type = 'object'; layer.objects = []; delete layer.chunks;
    f.setLive(structuredClone(f.document)); await f.updateLayer(layer, { objects: [{ id: 'shape', type: 'rectangle', x: 0, y: 0, width: 8, height: 8, properties: {} }] }, 'Add object');
    expect(f.requests).toHaveBeenCalledOnce(); expect(f.requests.mock.calls[0][0].expectedDocumentRevision).toBe(f.document.revision);
  });
});
