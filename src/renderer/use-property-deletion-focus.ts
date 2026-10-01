import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { CustomPropertyValue } from './custom-properties';
import { useEditorStore } from './store';

type Properties = Record<string, CustomPropertyValue>;
interface FocusRequest {
  owner: { active: boolean };
  confirmed: boolean;
  button: HTMLButtonElement;
  list: Element;
  index: number;
  before: Properties;
  after: Properties;
  phase(): 'before' | 'after' | undefined;
  retire(): void;
}
export type PropertyDeletionFocusCompletion = (() => void) & { dispose(): void };

function sameProperties(first: Properties, second: Properties): boolean {
  const entries = Object.entries(first); const other = Object.entries(second);
  return entries.length === other.length && entries.every(([key, value], index) => key === other[index][0] && Object.is(value, other[index][1]));
}

/** Restore only the keyboard stop removed by this editor's confirmed property deletion. */
export function usePropertyDeletionFocus(properties: Properties, scope: string, nameInput: RefObject<HTMLInputElement | null>, disabled: boolean, disabledRef: RefObject<boolean>, draft: RefObject<{ version: number }>, selectors?: { list: string; deleteButton: string }) {
  const listSelector = selectors?.list ?? '.custom-property-list';
  const deleteButtonSelector = selectors?.deleteButton ?? '.custom-property-delete';
  const lifetime = useRef<FocusRequest['owner'] | undefined>(undefined);
  const currentProperties = useRef(properties);
  const request = useRef<FocusRequest | undefined>(undefined);
  const cleanups = useRef(new Set<() => void>());
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    const owner = { active: true }; lifetime.current = owner; const pendingCleanups = cleanups.current;
    return () => { owner.active = false; if (lifetime.current === owner) lifetime.current = undefined; for (const cleanup of pendingCleanups) cleanup(); };
  }, [scope, listSelector, deleteButtonSelector]);
  useLayoutEffect(() => { currentProperties.current = properties; }, [properties]);
  useLayoutEffect(() => {
    const pending = request.current;
    if (!pending) return;
    const phase = pending.phase();
    if (pending.owner !== lifetime.current || !phase || !pending.list.isConnected) { pending.retire(); return; }
    const dom = pending.button.ownerDocument;
    // The store can publish before React adopts the corresponding property rows.
    if (sameProperties(properties, pending.before) && pending.button.isConnected && dom.activeElement === pending.button) return;
    if (phase !== 'after' || !sameProperties(properties, pending.after)) { pending.retire(); return; }
    if (!pending.confirmed && phase === 'after' && !pending.button.isConnected && dom.activeElement === dom.body) return;
    pending.retire();
    if (!pending.confirmed || phase !== 'after' || pending.button.isConnected || dom.activeElement !== dom.body) return;
    const buttons = pending.list.querySelectorAll<HTMLButtonElement>(deleteButtonSelector);
    if (buttons.length !== Object.keys(pending.after).length) return;
    const target = buttons.length ? buttons[Math.min(pending.index, buttons.length - 1)] : nameInput.current;
    if (!target?.isConnected || target.disabled) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [properties, scope, disabled, nameInput, draft.current.version, version, listSelector, deleteButtonSelector]);
  return (key: string, after: Properties, button: HTMLButtonElement | undefined): PropertyDeletionFocusCompletion | undefined => {
    const owner = lifetime.current; const before = Object.fromEntries(Object.entries(currentProperties.current)); const index = Object.keys(before).indexOf(key);
    const list = button?.closest(listSelector);
    const state = useEditorStore.getState(); const document = state.snapshot?.activeDocument;
    const asset = document?.kind === 'pixel' && Object.hasOwn(document.pixelAssets, document.activeAssetId) ? document.pixelAssets[document.activeAssetId] : undefined;
    if (!owner?.active || !button?.isConnected || !list?.isConnected || index < 0 || button.ownerDocument.activeElement !== button || document?.kind !== 'pixel' || !asset) return;
    const draftVersion = draft.current.version; const tool = state.selectedTool; const selection = state.selectedEntityId; const frame = state.canvasAnimation?.activeFrameId;
    const phase = () => {
      const liveState = useEditorStore.getState(); const live = liveState.snapshot?.activeDocument;
      const liveAsset = live?.kind === 'pixel' && Object.hasOwn(live.pixelAssets, asset.id) ? live.pixelAssets[asset.id] : undefined;
      if (!owner.active || disabledRef.current || draft.current.version !== draftVersion || liveState.selectedTool !== tool || liveState.selectedEntityId !== selection || liveState.canvasAnimation?.activeFrameId !== frame || live?.kind !== 'pixel' || live.id !== document.id || live.activeAssetId !== asset.id || !liveAsset) return;
      if (live.revision === document.revision && liveAsset.revision === asset.revision) return 'before' as const;
      if (live.revision === document.revision + 1 && liveAsset.revision === asset.revision + 1) return 'after' as const;
    };
    if (phase() !== 'before') return;
    request.current?.retire(); const dom = button.ownerDocument; const view = dom.defaultView;
    let disposed = false; let unsubscribe = () => {};
    const retire = () => {
      if (disposed) return; disposed = true; if (request.current === pending) request.current = undefined;
      button.removeEventListener('blur', onBlur); dom.removeEventListener('focusin', onFocus); view?.removeEventListener('blur', onWindowBlur); unsubscribe(); cleanups.current.delete(retire);
    };
    const onBlur = (event: FocusEvent) => { if (event.relatedTarget || phase() !== 'after') retire(); };
    const onFocus = (event: FocusEvent) => { if (event.target !== button && event.target !== dom.body) retire(); };
    const onWindowBlur = () => retire();
    const pending: FocusRequest = { owner, confirmed: false, button, list, index, before, after: Object.fromEntries(Object.entries(after)), phase, retire };
    request.current = pending; cleanups.current.add(retire);
    button.addEventListener('blur', onBlur); dom.addEventListener('focusin', onFocus); view?.addEventListener('blur', onWindowBlur);
    unsubscribe = useEditorStore.subscribe(() => { if (!phase()) retire(); });
    return Object.assign(() => { if (!disposed && !pending.confirmed && phase()) { pending.confirmed = true; setVersion(value => value + 1); } }, { dispose: () => { if (!pending.confirmed) retire(); } });
  };
}
