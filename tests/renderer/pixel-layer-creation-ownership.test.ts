import { applyTransaction, createId, createPixelDocument, HUMAN_ACTOR, nowIso, type CanvasOperation, type PixelSprite, type PixelTilemap } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORKSPACE_LAYOUT_PREFERENCES } from '../../src/common/workspace-layout';
import { createSelectedPixelLayer, type PixelLayerCreationLifetime } from '../../src/renderer/pixel-layer-creation';

function fixture(kind: 'sprite' | 'tilemap' = 'tilemap') {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId] as PixelSprite | PixelTilemap;
  const lifetime: PixelLayerCreationLifetime = { mounted: true, pending: false };
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const apply = vi.fn<(label: string, operations: CanvasOperation[], documentId?: string, documentRevision?: number) => Promise<boolean>>(() => new Promise((yes, no) => { resolve = yes; reject = no; }));
  const state = { snapshot: { workspaceRevision: 0, documents: [], activeDocument: document, activeDocumentId: document.id, jobs: [], mcp: { running: false, sessions: [] }, canUndo: false, canRedo: false, agentHistories: [], checkpoints: [] }, selectedEntityIds: asset.layerIds.slice(0, 1), selectedTool: 'pencil' as const, canvasAnimation: undefined, rightPanel: 'layers' as const, workspaceLayoutPreferences: { ...DEFAULT_WORKSPACE_LAYOUT_PREFERENCES }, apply, notify: vi.fn(), setSelectedEntity: vi.fn() };
  const listeners = new Set<(value: typeof state) => void>();
  const host = { getState: () => state as any, subscribe: (listener: (value: typeof state) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  const emit = () => { for (const listener of listeners) listener(state); };
  const completion = vi.fn(); const run = (layerKind: 'pixel' | 'tile' | 'object' | 'group' = kind === 'sprite' ? 'pixel' : 'tile') => createSelectedPixelLayer(host, lifetime, document, asset, layerKind, completion);
  const committed = () => { const [label, operations, documentId, expectedDocumentRevision] = apply.mock.calls[0]; return applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, createdAt: nowIso(), label, operations, documentId: documentId!, expectedDocumentRevision }).document; };
  return { document, asset, state, lifetime, apply, listeners, emit, completion, run, committed, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}

describe('confirmed native pixel layer creation ownership', () => {
  it('follows its committed snapshot and calls completion after selecting exactly once', async () => {
    const f = fixture(); const pending = f.run('object'); expect(f.state.setSelectedEntity).not.toHaveBeenCalled();
    const id = (f.apply.mock.calls[0][1][0] as Extract<CanvasOperation, { kind: 'pixel.layer.add' }>).layer.id;
    f.state.snapshot.activeDocument = f.committed() as typeof f.document; f.emit(); f.resolve(true); await expect(pending).resolves.toBe(true);
    expect(f.state.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(id); expect(f.completion).toHaveBeenCalledExactlyOnceWith(id); expect(f.state.setSelectedEntity.mock.invocationCallOrder[0]).toBeLessThan(f.completion.mock.invocationCallOrder[0]); expect(f.listeners.size).toBe(0);
  });
  it('follows a confirmed reply that arrives before its snapshot', async () => {
    const f = fixture('sprite'); const pending = f.run(); const operation = f.apply.mock.calls[0][1][0] as Extract<CanvasOperation, { kind: 'pixel.layer.add' }>;
    f.resolve(true); await pending; expect(f.state.setSelectedEntity).toHaveBeenCalledExactlyOnceWith(operation.layer.id); expect(f.state.snapshot.activeDocument).toBe(f.document); expect(f.listeners.size).toBe(0);
  });
  it.each(['selection', 'tool', 'frame', 'document', 'asset', 'revision', 'panel', 'collapse'])('permanently preserves later %s choices even after a round trip', async (change) => {
    const f = fixture(); const pending = f.run(); const original = { ...f.state };
    if (change === 'selection') f.state.selectedEntityIds = ['later'];
    if (change === 'tool') Object.assign(f.state, { selectedTool: 'fill' });
    if (change === 'frame') Object.assign(f.state, { canvasAnimation: { activeFrameId: 'later' } });
    if (change === 'document') f.state.snapshot = { ...f.state.snapshot, activeDocument: { ...f.document, id: 'later' } };
    if (change === 'asset') f.state.snapshot = { ...f.state.snapshot, activeDocument: { ...f.document, activeAssetId: 'later' } };
    if (change === 'revision') f.state.snapshot = { ...f.state.snapshot, activeDocument: { ...f.document, revision: f.document.revision + 1 } };
    if (change === 'panel') Object.assign(f.state, { rightPanel: 'activity' });
    if (change === 'collapse') f.state.workspaceLayoutPreferences = { ...f.state.workspaceLayoutPreferences, inspectorCollapsed: true };
    f.emit(); Object.assign(f.state, original); f.emit(); f.state.snapshot = { ...f.state.snapshot, activeDocument: f.committed() as typeof f.document }; f.emit(); f.resolve(true); await expect(pending).resolves.toBe(true);
    expect(f.state.setSelectedEntity).not.toHaveBeenCalled(); expect(f.completion).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0); expect(f.lifetime.pending).toBe(false);
  });
  it.each(['refusal', 'exception'])('retains selection and releases ownership after %s', async (outcome) => {
    const f = fixture(); const pending = f.run(); if (outcome === 'refusal') f.resolve(false); else f.reject(); await expect(pending).resolves.toBe(false);
    expect(f.state.setSelectedEntity).not.toHaveBeenCalled(); expect(f.completion).not.toHaveBeenCalled(); expect(f.apply).toHaveBeenCalledOnce(); expect(f.listeners.size).toBe(0); expect(f.lifetime.pending).toBe(false); expect(f.state.notify).toHaveBeenCalledTimes(outcome === 'exception' ? 1 : 0);
  });
  it('does not notify a different document after an uncertain reply', async () => {
    const f = fixture(); const pending = f.run(); f.state.snapshot.activeDocument = { ...f.document, id: 'other' }; f.emit(); f.reject(); await pending; expect(f.state.notify).not.toHaveBeenCalled(); expect(f.completion).not.toHaveBeenCalled();
  });
  it('refuses a duplicate dispatch while its own request remains pending', async () => {
    const f = fixture(); const pending = f.run(); await expect(f.run('group')).resolves.toBe(false); expect(f.apply).toHaveBeenCalledOnce(); f.resolve(true); await pending; expect(f.lifetime.pending).toBe(false);
  });
  it('retirement at unmount releases listeners and prevents a late completion', async () => {
    const f = fixture(); const pending = f.run(); f.lifetime.mounted = false; f.lifetime.retire?.(); expect(f.listeners.size).toBe(0); f.lifetime.mounted = true; f.resolve(true); await pending; expect(f.state.setSelectedEntity).not.toHaveBeenCalled(); expect(f.completion).not.toHaveBeenCalled();
  });
  it.each(['unmounted', 'document revision', 'asset revision', 'document identity', 'active asset', 'asset type', 'collapsed', 'assets panel'])('refuses %s before dispatch', async (condition) => {
    const f = fixture(); const live = structuredClone(f.document); f.state.snapshot = { ...f.state.snapshot, activeDocument: live, activeDocumentId: live.id };
    if (condition === 'unmounted') f.lifetime.mounted = false;
    if (condition === 'document revision') live.revision++;
    if (condition === 'asset revision') live.pixelAssets[f.asset.id].revision++;
    if (condition === 'document identity') live.id = 'other';
    if (condition === 'active asset') live.activeAssetId = 'other';
    if (condition === 'asset type') Object.assign(live.pixelAssets[f.asset.id], { type: 'sprite' });
    if (condition === 'collapsed') f.state.workspaceLayoutPreferences.inspectorCollapsed = true;
    if (condition === 'assets panel') Object.assign(f.state, { rightPanel: 'assets' });
    await expect(f.run()).resolves.toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.state.setSelectedEntity).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });
  it.each([['sprite', 'tile'], ['sprite', 'object'], ['tilemap', 'pixel']] as const)('refuses %s controls for a %s layer', async (assetKind, layerKind) => {
    const f = fixture(assetKind); await expect(f.run(layerKind)).resolves.toBe(false); expect(f.apply).not.toHaveBeenCalled();
  });
  it('keeps the preferred animation-tab fallback usable on a sprite', async () => {
    const f = fixture('sprite'); Object.assign(f.state, { rightPanel: 'animation' }); const pending = f.run(); f.resolve(true); await expect(pending).resolves.toBe(true); expect(f.state.setSelectedEntity).toHaveBeenCalledOnce();
  });
});
