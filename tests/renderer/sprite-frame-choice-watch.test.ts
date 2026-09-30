import { createPixelDocument, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpriteFrameActionGuard, observeSpriteFrameActionChoices } from '../../src/renderer/sprite-frame-action';
import { useEditorStore } from '../../src/renderer/store';

const initial = useEditorStore.getState(); const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); useEditorStore.setState(initial); });
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  useEditorStore.setState({ snapshot: { workspaceRevision: 0, activeDocument: document, activeDocumentId: document.id, documents: [], jobs: [], mcp: { running: false, sessions: [] }, canUndo: false, canRedo: false, agentHistories: [], checkpoints: [] }, selectedEntityId: sprite.layerIds[0], selectedEntityIds: sprite.layerIds.slice(0, 1), selectedTool: 'pencil' });
  const guard = createSpriteFrameActionGuard(() => true, retire => observeSpriteFrameActionChoices(useEditorStore, retire)); guard.attach(); cleanups.push(() => guard.detach());
  return { document, sprite, guard };
}
describe('sprite frame completion choices in the actual editor store', () => {
  it.each(['layer', 'tool', 'document', 'asset', 'source sprite'])('permanently retires a %s round trip without a React render', change => {
    const f = fixture(); const accept = f.guard.begin(); const before = useEditorStore.getState();
    if (change === 'layer') before.setSelectedEntity('later');
    if (change === 'tool') useEditorStore.setState({ selectedTool: 'fill' });
    const live = structuredClone(f.document);
    if (change === 'document') live.id = 'other';
    if (change === 'asset') live.activeAssetId = 'other';
    if (change === 'source sprite') live.pixelAssets[f.sprite.id].id = 'other';
    if (['document', 'asset', 'source sprite'].includes(change)) useEditorStore.setState({ snapshot: { ...before.snapshot!, activeDocument: live } });
    useEditorStore.setState({ snapshot: before.snapshot, selectedEntityId: before.selectedEntityId, selectedEntityIds: before.selectedEntityIds, selectedTool: before.selectedTool });
    expect(accept()).toBe(false); expect(f.guard.begin()()).toBe(true);
  });
  it('keeps confirmation current through same-source artwork, animation and unrelated UI publication', () => {
    const f = fixture(); const accept = f.guard.begin(); const state = useEditorStore.getState(); const document = structuredClone(f.document); document.revision++; const sprite = document.pixelAssets[f.sprite.id] as PixelSprite; sprite.revision++; sprite.frames[sprite.frameIds[0]].name = 'Committed frame';
    useEditorStore.setState({ snapshot: { ...state.snapshot!, activeDocument: document as PixelDocument }, canvasAnimation: { activeAssetId: sprite.id, activeFrameId: sprite.frameIds[0], playing: false, onionSkin: false, direction: 'forward' }, zoom: 2 });
    expect(accept()).toBe(true); expect(accept()).toBe(false);
  });
  it('unsubscribes replaced watchers and keeps their retained callbacks inert', () => {
    const callbacks: Array<() => void> = []; const disposals = [vi.fn(), vi.fn(), vi.fn()];
    const watch = vi.fn((retire: () => void) => { callbacks.push(retire); return disposals[callbacks.length - 1]; });
    const guard = createSpriteFrameActionGuard(() => true, watch);
    guard.attach(); const old = guard.begin(); guard.attach(); const replacement = guard.begin(); expect(disposals[0]).toHaveBeenCalledOnce(); callbacks[0](); expect(old()).toBe(false); expect(replacement()).toBe(true);
    const pending = guard.begin(); guard.detach(); expect(disposals[1]).toHaveBeenCalledOnce(); expect(pending()).toBe(false);
    guard.attach(); const returned = guard.begin(); callbacks[1](); expect(returned()).toBe(true); guard.detach(); expect(disposals[2]).toHaveBeenCalledOnce(); guard.detach(); expect(disposals[2]).toHaveBeenCalledOnce();
  });
});
