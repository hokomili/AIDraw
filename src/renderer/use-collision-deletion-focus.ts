import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PixelDocument, PixelTileset, TileDefinition } from '@aidraw/core';
import { useEditorStore } from './store';

interface FocusRequest {
  owner: { active: boolean; scope: string };
  confirmed: boolean;
  button: HTMLButtonElement;
  list: Element;
  index: number;
  documentRevision: number;
  tilesetRevision: number;
  afterIds: string[];
  phase(): 'before' | 'after' | undefined;
  retire(): void;
}
export type CollisionDeletionFocusCompletion = ((completedChoice: number) => void) & { dispose(): void };

/** Recover only the focus removed by an owned collision deletion and its selection cleanup. */
export function useCollisionDeletionFocus(document: PixelDocument, tileset: PixelTileset, tile: TileDefinition | undefined, addButton: RefObject<HTMLButtonElement | null>, actionLifetime: RefObject<{ mounted: boolean; choice: number }>) {
  const scope = JSON.stringify([document.id, tileset.id, tile?.id]);
  const choice = actionLifetime.current.choice;
  const lifetime = useRef<FocusRequest['owner'] | undefined>(undefined);
  const request = useRef<FocusRequest | undefined>(undefined);
  const cleanups = useRef(new Set<() => void>());
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    const owner = { active: true, scope }; lifetime.current = owner;
    const pendingCleanups = cleanups.current;
    return () => { owner.active = false; if (lifetime.current === owner) lifetime.current = undefined; for (const cleanup of pendingCleanups) cleanup(); };
  }, [scope]);
  useLayoutEffect(() => {
    const pending = request.current;
    if (!pending) return;
    const phase = pending.phase();
    if (!pending.owner.active || pending.owner !== lifetime.current || !phase || !pending.list.isConnected) { pending.retire(); return; }
    if (pending.button.isConnected && pending.button.ownerDocument.activeElement === pending.button && document.revision === pending.documentRevision && tileset.revision === pending.tilesetRevision) return;
    if (!pending.confirmed && phase === 'after' && !pending.button.isConnected && pending.button.ownerDocument.activeElement === pending.button.ownerDocument.body) return;
    pending.retire();
    if (!pending.confirmed || phase !== 'after' || document.revision !== pending.documentRevision + 1 || tileset.revision !== pending.tilesetRevision + 1 || pending.button.isConnected || pending.button.ownerDocument.activeElement !== pending.button.ownerDocument.body
      || JSON.stringify(tile?.collisions.map(shape => shape.id)) !== JSON.stringify(pending.afterIds)) return;
    const buttons = pending.list.querySelectorAll<HTMLButtonElement>('.tile-collision-delete');
    if (buttons.length !== pending.afterIds.length) return;
    const target = buttons.length ? buttons[Math.min(pending.index, buttons.length - 1)] : addButton.current;
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [document, tileset, tile, scope, choice, addButton, version]);
  return (shapeId: string, button: HTMLButtonElement): CollisionDeletionFocusCompletion | undefined => {
    const owner = lifetime.current;
    const index = tile?.collisions.findIndex(shape => shape.id === shapeId) ?? -1;
    const list = button.closest('.tile-collision-list');
    if (!owner?.active || owner.scope !== scope || !tile || index < 0 || !button.isConnected || !list?.isConnected || button.ownerDocument.activeElement !== button) return;
    const tool = useEditorStore.getState().selectedTool; const originalChoice = actionLifetime.current.choice; let selectedChoice = originalChoice;
    const beforeIds = tile.collisions.map(shape => shape.id); const afterIds = beforeIds.filter(id => id !== shapeId);
    const phase = () => {
      const state = useEditorStore.getState(); const live = state.snapshot?.activeDocument;
      const asset = live?.kind === 'pixel' && Object.hasOwn(live.pixelAssets, tileset.id) ? live.pixelAssets[tileset.id] : undefined;
      const liveTile = asset?.type === 'tileset' && Object.hasOwn(asset.tiles, String(tile.id)) ? asset.tiles[tile.id] : undefined;
      if (!owner.active || !actionLifetime.current.mounted || actionLifetime.current.choice !== selectedChoice || state.selectedTool !== tool || live?.kind !== 'pixel' || live.id !== document.id || live.activeAssetId !== tileset.id || !liveTile) return;
      const ids = JSON.stringify(liveTile.collisions.map(shape => shape.id));
      if (live.revision === document.revision && asset?.revision === tileset.revision && ids === JSON.stringify(beforeIds)) return 'before' as const;
      if (live.revision === document.revision + 1 && asset?.revision === tileset.revision + 1 && ids === JSON.stringify(afterIds)) return 'after' as const;
    };
    if (phase() !== 'before') return;
    request.current?.retire();
    const dom = button.ownerDocument; const view = dom.defaultView;
    let disposed = false; let unsubscribe = () => {};
    const retire = () => {
      if (disposed) return; disposed = true;
      if (request.current === pending) request.current = undefined;
      button.removeEventListener('blur', onBlur); dom.removeEventListener('focusin', onFocus); view?.removeEventListener('blur', onWindowBlur); unsubscribe(); cleanups.current.delete(retire);
    };
    const onBlur = (event: FocusEvent) => { if (event.relatedTarget || phase() !== 'after') retire(); };
    const onFocus = (event: FocusEvent) => { if (event.target !== button && event.target !== dom.body) retire(); };
    const onWindowBlur = () => retire();
    const pending: FocusRequest = { owner, confirmed: false, button, list, index, documentRevision: document.revision, tilesetRevision: tileset.revision, afterIds, phase, retire };
    request.current = pending; cleanups.current.add(retire);
    button.addEventListener('blur', onBlur); dom.addEventListener('focusin', onFocus); view?.addEventListener('blur', onWindowBlur);
    unsubscribe = useEditorStore.subscribe(() => { if (!phase()) retire(); });
    return Object.assign((completedChoice: number) => {
      if (disposed || pending.confirmed) return;
      // Only the parent's owned completion may adopt its single selection cleanup.
      if (completedChoice !== originalChoice + 1 || actionLifetime.current.choice !== completedChoice) { retire(); return; }
      selectedChoice = completedChoice;
      if (!phase()) { retire(); return; }
      pending.confirmed = true; setVersion(value => value + 1);
    }, { dispose: () => { if (!pending.confirmed) retire(); } });
  };
}
