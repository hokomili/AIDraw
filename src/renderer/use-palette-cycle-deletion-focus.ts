import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PaletteCycle, PixelDocument } from '@aidraw/core';
import { useEditorStore } from './store';

interface FocusRequest {
  owner: { active: boolean; scope: string };
  confirmed: boolean;
  button: HTMLButtonElement;
  list: Element;
  index: number;
  sourceRevision: number;
  before: PaletteCycle[];
  after: PaletteCycle[];
  phase(): 'before' | 'after' | undefined;
  retire(): void;
}
export type PaletteCycleDeletionFocusCompletion = (() => void) & { dispose(): void };

function sameCycles(left: PaletteCycle[], right: PaletteCycle[]): boolean {
  return left.length === right.length && left.every((cycle, index) => {
    const other = right[index];
    return cycle.id === other.id && cycle.name === other.name && cycle.fromIndex === other.fromIndex && cycle.toIndex === other.toIndex && cycle.direction === other.direction && cycle.stepMs === other.stepMs;
  });
}

/** Recover the removed cycle's keyboard stop only while its confirmed edit owns the choice. */
export function usePaletteCycleDeletionFocus(document: PixelDocument, addButton: RefObject<HTMLButtonElement | null>, scope: RefObject<AbortController>) {
  const lifetime = useRef<FocusRequest['owner'] | undefined>(undefined);
  const request = useRef<FocusRequest | undefined>(undefined);
  const cleanups = useRef(new Set<() => void>());
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    const owner = { active: true, scope: document.id }; lifetime.current = owner;
    const pendingCleanups = cleanups.current;
    return () => { owner.active = false; if (lifetime.current === owner) lifetime.current = undefined; for (const cleanup of pendingCleanups) cleanup(); };
  }, [document.id]);
  useLayoutEffect(() => {
    const pending = request.current;
    if (!pending) return;
    const phase = pending.phase(), dom = pending.button.ownerDocument;
    if (pending.owner !== lifetime.current || !phase || !pending.list.isConnected || !dom.hasFocus()) { pending.retire(); return; }
    // Store publication and React adoption can each precede the transaction reply.
    if (pending.button.isConnected && dom.activeElement === pending.button && document.revision === pending.sourceRevision && sameCycles(document.paletteCycles, pending.before)) return;
    if (!pending.confirmed && phase === 'after' && !pending.button.isConnected && dom.activeElement === dom.body) return;
    pending.retire();
    if (!pending.confirmed || phase !== 'after' || document.revision !== pending.sourceRevision + 1 || !sameCycles(document.paletteCycles, pending.after) || pending.button.isConnected || dom.activeElement !== dom.body) return;
    const buttons = pending.list.querySelectorAll<HTMLButtonElement>('.palette-cycle-main');
    if (buttons.length !== pending.after.length) return;
    const target = buttons.length ? buttons[Math.min(pending.index, buttons.length - 1)] : addButton.current;
    if (!target?.isConnected || target.disabled) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [document, addButton, version]);

  return (cycleId: string, button: HTMLButtonElement | undefined): PaletteCycleDeletionFocusCompletion | undefined => {
    const owner = lifetime.current, signal = scope.current.signal;
    const before = structuredClone(document.paletteCycles), index = before.findIndex(cycle => cycle.id === cycleId), after = before.filter(cycle => cycle.id !== cycleId);
    const list = button?.closest('.palette-cycle-editor');
    if (!owner?.active || owner.scope !== document.id || signal.aborted || index < 0 || !button?.isConnected || !list?.isConnected || button.ownerDocument.activeElement !== button) return;
    const initial = useEditorStore.getState(), color = initial.primaryColor, indexChoice = initial.pixelIndex, tool = initial.selectedTool, frameId = initial.canvasAnimation?.activeFrameId;
    const phase = () => {
      const state = useEditorStore.getState(), live = state.snapshot?.activeDocument;
      if (!owner.active || signal.aborted || !Object.is(state.pixelIndex, indexChoice) || state.primaryColor !== color || state.selectedTool !== tool || state.canvasAnimation?.activeFrameId !== frameId || live?.kind !== 'pixel' || live.id !== document.id || live.activeAssetId !== document.activeAssetId) return;
      if (live.revision === document.revision && sameCycles(live.paletteCycles, before)) return 'before' as const;
      if (live.revision === document.revision + 1 && sameCycles(live.paletteCycles, after)) return 'after' as const;
    };
    if (phase() !== 'before') return;
    request.current?.retire(); const dom = button.ownerDocument, view = dom.defaultView;
    let disposed = false, unsubscribe = () => {};
    const retire = () => {
      if (disposed) return; disposed = true;
      if (request.current === pending) request.current = undefined;
      button.removeEventListener('blur', onBlur); dom.removeEventListener('focusin', onFocus); dom.removeEventListener('pointerdown', onPointer); view?.removeEventListener('blur', retire); signal.removeEventListener('abort', retire); unsubscribe(); cleanups.current.delete(retire);
    };
    const onBlur = (event: FocusEvent) => { if (event.relatedTarget || phase() !== 'after') retire(); };
    const onFocus = (event: FocusEvent) => { if (event.target !== button && event.target !== dom.body) retire(); };
    const onPointer = (event: PointerEvent) => { if (!button.contains(event.target as Node)) retire(); };
    const pending: FocusRequest = { owner, confirmed: false, button, list, index, sourceRevision: document.revision, before, after, phase, retire };
    request.current = pending; cleanups.current.add(retire);
    button.addEventListener('blur', onBlur); dom.addEventListener('focusin', onFocus); dom.addEventListener('pointerdown', onPointer); view?.addEventListener('blur', retire); signal.addEventListener('abort', retire, { once: true });
    unsubscribe = useEditorStore.subscribe(() => { if (!phase()) retire(); });
    return Object.assign(() => { if (!disposed && request.current === pending && phase()) { pending.confirmed = true; setVersion(value => value + 1); } }, { dispose: () => { if (!pending.confirmed) retire(); } });
  };
}
