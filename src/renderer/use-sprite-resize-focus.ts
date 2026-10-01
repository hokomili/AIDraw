import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PixelAsset, PixelDocument } from '@aidraw/core';
import { useEditorStore } from './store';

interface FocusRequest {
  owner: { active: boolean };
  button: HTMLButtonElement;
  documentRevision: number;
  assetRevision: number;
  width: number;
  height: number;
  confirmed: boolean;
  phase(): 'before' | 'after' | undefined;
  retire(): void;
}
export type SpriteResizeFocusCompletion = (() => void) & { dispose(): void };

/** Follow the initiating Resize button across its own dimension-based remount. */
export function useSpriteResizeFocus(document: PixelDocument, asset: PixelAsset | undefined, buttonRef: RefObject<HTMLButtonElement | null>, draft: RefObject<{ version: number }>) {
  const scope = JSON.stringify([document.id, asset?.id, asset?.type]);
  const lifetime = useRef<FocusRequest['owner'] | undefined>(undefined);
  const request = useRef<FocusRequest | undefined>(undefined);
  const cleanups = useRef(new Set<() => void>());
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    const owner = { active: true }; lifetime.current = owner; const pendingCleanups = cleanups.current;
    return () => { owner.active = false; if (lifetime.current === owner) lifetime.current = undefined; for (const cleanup of pendingCleanups) cleanup(); };
  }, [scope]);
  useLayoutEffect(() => {
    const pending = request.current;
    if (!pending) return;
    const phase = pending.phase();
    if (pending.owner !== lifetime.current || !phase) { pending.retire(); return; }
    const dom = pending.button.ownerDocument;
    // A live snapshot can precede React's adoption of the replacement controls.
    if (document.revision === pending.documentRevision && asset?.revision === pending.assetRevision && pending.button.isConnected && dom.activeElement === pending.button) return;
    if (phase !== 'after' || asset?.type !== 'sprite' || document.revision !== pending.documentRevision + 1 || asset.revision !== pending.assetRevision + 1 || asset.width !== pending.width || asset.height !== pending.height || pending.button.isConnected || dom.activeElement !== dom.body) { pending.retire(); return; }
    if (!pending.confirmed) return;
    const target = buttonRef.current; pending.retire();
    if (!target?.isConnected || target.disabled || target === pending.button) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [document, asset, scope, buttonRef, draft.current.version, version]);
  return (width: number, height: number, button?: HTMLButtonElement): SpriteResizeFocusCompletion | undefined => {
    const owner = lifetime.current;
    if (!owner?.active || asset?.type !== 'sprite' || !button?.isConnected || buttonRef.current !== button || button.ownerDocument.activeElement !== button || width === asset.width && height === asset.height) return;
    const documentId = document.id, documentRevision = document.revision, assetId = asset.id, assetRevision = asset.revision, sourceWidth = asset.width, sourceHeight = asset.height;
    const state = useEditorStore.getState(); const tool = state.selectedTool, selection = state.selectedEntityId, frame = state.canvasAnimation?.activeFrameId, draftVersion = draft.current.version;
    const phase = () => {
      const liveState = useEditorStore.getState(); const live = liveState.snapshot?.activeDocument;
      const sprite = live?.kind === 'pixel' && Object.hasOwn(live.pixelAssets, assetId) ? live.pixelAssets[assetId] : undefined;
      if (!owner.active || draft.current.version !== draftVersion || liveState.selectedTool !== tool || liveState.selectedEntityId !== selection || liveState.canvasAnimation?.activeFrameId !== frame || live?.kind !== 'pixel' || live.id !== documentId || live.activeAssetId !== assetId || sprite?.type !== 'sprite') return;
      if (live.revision === documentRevision && sprite.revision === assetRevision && sprite.width === sourceWidth && sprite.height === sourceHeight) return 'before' as const;
      if (live.revision === documentRevision + 1 && sprite.revision === assetRevision + 1 && sprite.width === width && sprite.height === height) return 'after' as const;
    };
    if (phase() !== 'before') return;
    request.current?.retire(); const dom = button.ownerDocument, view = dom.defaultView;
    let disposed = false; let unsubscribe = () => {};
    const retire = () => {
      if (disposed) return; disposed = true; if (request.current === pending) request.current = undefined;
      button.removeEventListener('blur', onBlur); dom.removeEventListener('focusin', onFocus); view?.removeEventListener('blur', onWindowBlur); unsubscribe(); cleanups.current.delete(retire);
    };
    const onBlur = (event: FocusEvent) => { if (event.relatedTarget || phase() !== 'after') retire(); };
    const onFocus = (event: FocusEvent) => { if (event.target !== button && event.target !== dom.body) retire(); };
    const onWindowBlur = () => retire();
    const pending: FocusRequest = { owner, button, documentRevision, assetRevision, width, height, confirmed: false, phase, retire };
    request.current = pending; cleanups.current.add(retire); button.addEventListener('blur', onBlur); dom.addEventListener('focusin', onFocus); view?.addEventListener('blur', onWindowBlur);
    unsubscribe = useEditorStore.subscribe(() => { if (!phase()) retire(); });
    return Object.assign(() => { if (!disposed && !pending.confirmed && phase()) { pending.confirmed = true; setVersion(value => value + 1); } }, { dispose: () => { if (!pending.confirmed) retire(); } });
  };
}
