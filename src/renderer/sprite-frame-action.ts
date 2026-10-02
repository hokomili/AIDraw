import type { useEditorStore } from './store';

type ChoiceState = Pick<ReturnType<typeof useEditorStore.getState>, 'snapshot' | 'selectedEntityId' | 'selectedEntityIds' | 'selectedTool'>;
interface ChoiceHost { getState(): ChoiceState; subscribe(listener: () => void): () => void }

/** Observe complete UI choices, including transient departures before React repaints. */
export function observeSpriteFrameActionChoices(host: ChoiceHost, retire: () => void) {
  const read = () => {
    const state = host.getState(); const document = state.snapshot?.activeDocument;
    const asset = document?.kind === 'pixel' && Object.hasOwn(document.pixelAssets, document.activeAssetId) ? document.pixelAssets[document.activeAssetId] : undefined;
    const spriteId = asset?.type === 'sprite' ? asset.id : asset?.type === 'tileset' ? asset.spriteAssetId : undefined;
    return [state.selectedEntityId, state.selectedEntityIds, state.selectedTool, document?.kind, document?.id, document?.kind === 'pixel' ? document.activeAssetId : undefined, asset?.type, spriteId];
  };
  let previous = read();
  return host.subscribe(() => { const current = read(); if (current.some((value, index) => !Object.is(value, previous[index]))) retire(); previous = current; });
}

/** Owns timeline scope and post-commit selection; canonical transactions retain their own guards. */
export function createSpriteFrameActionGuard(isCurrentScope: () => boolean, observeChoices?: (retire: () => void) => () => void) {
  let epoch = 0;
  let attached = false;
  let unsubscribe: (() => void) | undefined;
  let observerOwner: object | undefined;
  return {
    attach() {
      observerOwner = undefined; unsubscribe?.();
      const owner = {}; observerOwner = owner; attached = true; epoch += 1;
      unsubscribe = observeChoices?.(() => { if (attached && observerOwner === owner) epoch += 1; });
    },
    detach() { attached = false; observerOwner = undefined; epoch += 1; unsubscribe?.(); unsubscribe = undefined; },
    isCurrent() { return attached && isCurrentScope(); },
    supersede() { epoch += 1; },
    captureCurrentAction() {
      const captured = epoch;
      return () => attached && captured === epoch && isCurrentScope();
    },
    begin() {
      const captured = ++epoch;
      let consumed = false;
      return () => {
        if (consumed) return false;
        consumed = true;
        return attached && captured === epoch && isCurrentScope();
      };
    },
  };
}
