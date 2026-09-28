import { useEffect, useRef } from 'react';
import type { CanvasOperation, IllustrationDocument } from '@aidraw/core';
import { useEditorStore } from './store';

type SelectionState = Pick<ReturnType<typeof useEditorStore.getState>, 'snapshot' | 'selectedEntityIds' | 'selectedTool' | 'apply' | 'notify'>;
interface SelectionHost {
  getState(): SelectionState;
  subscribe(listener: (state: SelectionState) => void): () => void;
}
export interface IllustrationSelectionLifetime {
  mounted: boolean;
  pending: boolean;
  retire?: () => void;
}

/** A confirmed inspector edit may update only the selection that initiated it. */
export async function applyIllustrationSelectionEdit(host: SelectionHost, lifetime: IllustrationSelectionLifetime, document: IllustrationDocument, selection: string[], label: string, operations: CanvasOperation[], onConfirmed: () => void): Promise<boolean> {
  const initial = host.getState();
  const scopeMatches = (state: SelectionState) => lifetime.mounted && state.snapshot?.activeDocument?.kind === 'illustration' && state.snapshot.activeDocument.id === document.id;
  if (lifetime.pending || !scopeMatches(initial) || initial.selectedEntityIds !== selection || initial.snapshot?.activeDocument?.revision !== document.revision) return false;
  const tool = initial.selectedTool;
  const matches = (state: SelectionState) => scopeMatches(state) && state.selectedEntityIds === selection && state.selectedTool === tool
    && (state.snapshot?.activeDocument?.revision === document.revision || state.snapshot?.activeDocument?.revision === document.revision + 1);
  let owned = true;
  const unsubscribe = host.subscribe((state) => { if (!matches(state)) owned = false; });
  lifetime.retire = () => { owned = false; unsubscribe(); };
  lifetime.pending = true;
  try {
    const committed = await initial.apply(label, operations, document.id, document.revision);
    if (committed && owned && matches(host.getState())) onConfirmed();
    return committed;
  } catch {
    if (owned && scopeMatches(host.getState())) initial.notify('The illustration edit could not be confirmed. Check the document before trying again.', 'warning');
    return false;
  } finally {
    unsubscribe(); lifetime.retire = undefined; lifetime.pending = false;
  }
}

export function useIllustrationSelectionEdit(document: IllustrationDocument, selection: string[]) {
  const lifetime = useRef<IllustrationSelectionLifetime>({ mounted: true, pending: false });
  useEffect(() => {
    const current = lifetime.current; current.mounted = true;
    return () => { current.mounted = false; current.retire?.(); };
  }, []);
  return (label: string, operations: CanvasOperation[], onConfirmed: () => void) =>
    applyIllustrationSelectionEdit(useEditorStore, lifetime.current, document, selection, label, operations, onConfirmed);
}
