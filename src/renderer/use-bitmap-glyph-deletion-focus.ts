import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { bitmapFontEquals, type BitmapFont } from '@aidraw/core';
import { useEditorStore } from './store';

interface FocusRequest {
  owner: { active: boolean; scope: object };
  confirmed: boolean;
  button: HTMLButtonElement;
  before: BitmapFont;
  after: BitmapFont;
  phase(): 'before' | 'after' | undefined;
  retire(): void;
}
export type BitmapGlyphDeletionFocusCompletion = (() => void) & { dispose(): void };

/** Recover only the owned Delete control removed by a font's final glyph. */
export function useBitmapGlyphDeletionFocus(font: BitmapFont | undefined, fonts: BitmapFont[], select: RefObject<HTMLSelectElement | null>, busy: boolean, active: RefObject<boolean>, draft: RefObject<{ version: number }>) {
  const scope = useMemo(() => ({ fontId: font?.id }), [font?.id]);
  const lifetime = useRef<FocusRequest['owner'] | undefined>(undefined);
  const request = useRef<FocusRequest | undefined>(undefined);
  const cleanups = useRef(new Set<() => void>());
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    const owner = { active: true, scope }; lifetime.current = owner; const pendingCleanups = cleanups.current;
    return () => { owner.active = false; if (lifetime.current === owner) lifetime.current = undefined; for (const cleanup of pendingCleanups) cleanup(); };
  }, [scope]);
  useLayoutEffect(() => {
    const pending = request.current;
    if (!pending) return;
    const phase = pending.phase(), dom = pending.button.ownerDocument;
    if (pending.owner !== lifetime.current || !phase || !font || !bitmapFontEquals(font, pending.before) && !bitmapFontEquals(font, pending.after)) { pending.retire(); return; }
    if (pending.button.isConnected) { if (dom.activeElement !== pending.button) pending.retire(); return; }
    if (!pending.confirmed || !bitmapFontEquals(font, pending.after) || dom.activeElement !== dom.body) { pending.retire(); return; }
    // Own acceptance may remove the form before its canonical table reaches React.
    if (phase !== 'after' || !fonts.some(entry => bitmapFontEquals(entry, pending.after)) || busy) return;
    const target = select.current;
    if (target?.isConnected && target.disabled) return;
    pending.retire();
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [font, fonts, scope, select, busy, active, draft.current.version, version]);

  return (character: string, button: HTMLButtonElement | undefined): BitmapGlyphDeletionFocusCompletion | undefined => {
    const owner = lifetime.current;
    if (!owner?.active || owner.scope !== scope || !active.current || !font || Object.keys(font.glyphs).length !== 1 || !Object.hasOwn(font.glyphs, character) || !button?.isConnected || button.ownerDocument.activeElement !== button || !select.current?.closest('.bitmap-font-library-dialog')?.contains(button)) return;
    const state = useEditorStore.getState(), document = state.snapshot?.activeDocument;
    if (document?.kind !== 'pixel') return;
    const before = structuredClone(font), after = { ...before, glyphs: {} }, documentId = document.id, documentRevision = document.revision, assetId = document.activeAssetId;
    const tool = state.selectedTool, selection = state.selectedEntityId, frame = state.canvasAnimation?.activeFrameId, draftVersion = draft.current.version;
    const phase = () => {
      const liveState = useEditorStore.getState(), live = liveState.snapshot?.activeDocument;
      if (!owner.active || !active.current || draft.current.version !== draftVersion || liveState.selectedTool !== tool || liveState.selectedEntityId !== selection || liveState.canvasAnimation?.activeFrameId !== frame || live?.kind !== 'pixel' || live.id !== documentId || live.activeAssetId !== assetId) return;
      const liveFont = live.bitmapFonts.find(entry => entry.id === before.id);
      if (live.revision === documentRevision && liveFont && bitmapFontEquals(liveFont, before)) return 'before' as const;
      if (live.revision === documentRevision + 1 && liveFont && bitmapFontEquals(liveFont, after)) return 'after' as const;
    };
    if (phase() !== 'before') return;
    request.current?.retire(); const dom = button.ownerDocument, view = dom.defaultView;
    let disposed = false, unsubscribe = () => {};
    const retire = () => {
      if (disposed) return; disposed = true; if (request.current === pending) request.current = undefined;
      button.removeEventListener('blur', onBlur); dom.removeEventListener('focusin', onFocus); dom.removeEventListener('pointerdown', onPointer); view?.removeEventListener('blur', onWindowBlur); unsubscribe(); cleanups.current.delete(retire);
    };
    const onBlur = (event: FocusEvent) => { if (event.relatedTarget || !pending.confirmed && phase() !== 'after') retire(); };
    const onFocus = (event: FocusEvent) => { if (event.target !== button && event.target !== dom.body) retire(); };
    const onPointer = (event: PointerEvent) => { if (!button.contains(event.target as Node)) retire(); };
    const onWindowBlur = () => retire();
    const pending: FocusRequest = { owner, confirmed: false, button, before, after, phase, retire };
    request.current = pending; cleanups.current.add(retire); button.addEventListener('blur', onBlur); dom.addEventListener('focusin', onFocus); dom.addEventListener('pointerdown', onPointer); view?.addEventListener('blur', onWindowBlur);
    unsubscribe = useEditorStore.subscribe(() => { if (!phase()) retire(); });
    return Object.assign(() => { if (!disposed && !pending.confirmed && phase()) { pending.confirmed = true; setVersion(value => value + 1); } }, { dispose: () => { if (!pending.confirmed) retire(); } });
  };
}
