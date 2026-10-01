import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PixelDocument, PixelTileset, WangSet } from '@aidraw/core';
import { useEditorStore } from './store';

interface FocusRequest {
  owner: { active: boolean; scope: string };
  confirmed: boolean;
  button: HTMLButtonElement;
  list: Element;
  index: number;
  documentRevision: number;
  tilesetRevision: number;
  afterIds: number[];
  phase(): 'before' | 'after' | undefined;
  retire(): void;
}
export type WangColorDeletionFocusCompletion = (() => void) & { dispose(): void };

/** Recover the removed color's focus only while its confirmed edit still owns the choice. */
export function useWangColorDeletionFocus(document: PixelDocument, tileset: PixelTileset, set: WangSet | undefined, addButton: RefObject<HTMLButtonElement | null>, actionLifetime: RefObject<{ mounted: boolean; choice: number }>) {
  const scope = JSON.stringify([document.id, tileset.id, set?.id]);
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
    // Publication can precede confirmation, and confirmation can precede publication.
    // In either gap, keep listening for a later user choice.
    if (pending.button.isConnected && pending.button.ownerDocument.activeElement === pending.button && document.revision === pending.documentRevision && tileset.revision === pending.tilesetRevision) return;
    if (!pending.confirmed && phase === 'after' && !pending.button.isConnected && pending.button.ownerDocument.activeElement === pending.button.ownerDocument.body) return;
    pending.retire();
    if (!pending.confirmed || phase !== 'after' || document.revision !== pending.documentRevision + 1 || tileset.revision !== pending.tilesetRevision + 1 || pending.button.isConnected || pending.button.ownerDocument.activeElement !== pending.button.ownerDocument.body
      || set?.colors.map(color => color.id).join(',') !== pending.afterIds.join(',')) return;
    const buttons = pending.list.querySelectorAll<HTMLButtonElement>('.wang-color-delete');
    if (buttons.length !== pending.afterIds.length) return;
    const target = buttons.length ? buttons[Math.min(pending.index, buttons.length - 1)] : addButton.current;
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [document, tileset, set, scope, choice, addButton, version]);
  return (colorId: number, button: HTMLButtonElement): WangColorDeletionFocusCompletion | undefined => {
    const owner = lifetime.current;
    const index = set?.colors.findIndex(color => color.id === colorId) ?? -1;
    const list = button.closest('.wang-color-list');
    if (!owner?.active || owner.scope !== scope || !set || index < 0 || !button.isConnected || !list?.isConnected || button.ownerDocument.activeElement !== button) return;
    const tool = useEditorStore.getState().selectedTool; const selectedChoice = actionLifetime.current.choice;
    const beforeIds = set.colors.map(color => color.id); const afterIds = beforeIds.filter(id => id !== colorId);
    const phase = () => {
      const state = useEditorStore.getState(); const live = state.snapshot?.activeDocument;
      const asset = live?.kind === 'pixel' && Object.hasOwn(live.pixelAssets, tileset.id) ? live.pixelAssets[tileset.id] : undefined;
      const liveSet = asset?.type === 'tileset' ? asset.wangSets.find(entry => entry.id === set.id) : undefined;
      if (!owner.active || !actionLifetime.current.mounted || actionLifetime.current.choice !== selectedChoice || state.selectedTool !== tool || live?.kind !== 'pixel' || live.id !== document.id || live.activeAssetId !== tileset.id || !liveSet) return;
      const ids = liveSet.colors.map(color => color.id).join(',');
      if (live.revision === document.revision && asset?.revision === tileset.revision && ids === beforeIds.join(',')) return 'before' as const;
      if (live.revision === document.revision + 1 && asset?.revision === tileset.revision + 1 && ids === afterIds.join(',')) return 'after' as const;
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
    const onBlur = (event: FocusEvent) => {
      // Chromium can blur during removal before marking the old button disconnected.
      if (event.relatedTarget || phase() !== 'after') retire();
    };
    const onFocus = (event: FocusEvent) => { if (event.target !== button && event.target !== dom.body) retire(); };
    const onWindowBlur = () => retire();
    const pending: FocusRequest = { owner, confirmed: false, button, list, index, documentRevision: document.revision, tilesetRevision: tileset.revision, afterIds, phase, retire };
    request.current = pending; cleanups.current.add(retire);
    button.addEventListener('blur', onBlur); dom.addEventListener('focusin', onFocus); view?.addEventListener('blur', onWindowBlur);
    unsubscribe = useEditorStore.subscribe(() => { if (!phase()) retire(); });
    return Object.assign(() => { if (!disposed && request.current === pending && phase()) { pending.confirmed = true; setVersion(value => value + 1); } }, { dispose: () => { if (!pending.confirmed) retire(); } });
  };
}
