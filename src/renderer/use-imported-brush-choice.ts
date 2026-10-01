import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIDrawDocument, RasterBrushPreset } from '@aidraw/core';
import { useEditorStore } from './store';

interface ImportedChoice {
  owner: { active: boolean; scope: object };
  sourceRevision: number;
  preset: RasterBrushPreset;
  phase(): 'before' | 'after' | undefined;
  retire(): void;
}
const hasRecipe = (document: AIDrawDocument, preset: RasterBrushPreset) => document.kind === 'illustration'
  && document.brushPresets.some(entry => JSON.stringify(entry) === JSON.stringify(preset));

/** Select an own confirmed import only after its canonical recipe reaches React. */
export function useImportedBrushChoice(document: AIDrawDocument) {
  const scope = useMemo(() => ({ id: document.id, kind: document.kind }), [document.id, document.kind]);
  const lifetime = useRef<ImportedChoice['owner'] | undefined>(undefined);
  const request = useRef<ImportedChoice | undefined>(undefined);
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    const owner = { active: true, scope }; lifetime.current = owner;
    return () => { owner.active = false; if (lifetime.current === owner) lifetime.current = undefined; request.current?.retire(); };
  }, [scope]);
  useLayoutEffect(() => {
    const pending = request.current;
    if (!pending) return;
    const phase = pending.phase();
    if (pending.owner !== lifetime.current || !phase) { pending.retire(); return; }
    if (phase !== 'after' || document.revision <= pending.sourceRevision || !hasRecipe(document, pending.preset)) return;
    pending.retire();
    const state = useEditorStore.getState();
    state.setBrushPreset(pending.preset.id); state.setBrushSize(pending.preset.size); state.setOpacity(pending.preset.opacity);
  }, [document, scope, version]);

  const cancelImportedBrushChoice = useCallback(() => {
    if (lifetime.current?.scope === scope) request.current?.retire();
  }, [scope]);
  const queueImportedBrushChoice = useCallback((documentId: string, sourceRevision: number, preset: RasterBrushPreset) => {
    const owner = lifetime.current;
    if (!owner?.active || owner.scope !== scope || scope.kind !== 'illustration' || documentId !== scope.id) return;
    const state = useEditorStore.getState(), recipe = structuredClone(preset);
    const choice = { tool: state.selectedTool, preset: state.brushPreset, size: state.brushSize, opacity: state.opacity };
    const phase = () => {
      const next = useEditorStore.getState(), active = next.snapshot?.activeDocument;
      if (!owner.active || lifetime.current !== owner || next.selectedTool !== choice.tool || next.brushPreset !== choice.preset
        || next.brushSize !== choice.size || next.opacity !== choice.opacity || active?.kind !== 'illustration' || active.id !== documentId) return;
      if (active.revision === sourceRevision) return 'before' as const;
      if (active.revision > sourceRevision && hasRecipe(active, recipe)) return 'after' as const;
    };
    if (!phase()) return;
    request.current?.retire();
    let disposed = false, unsubscribe = () => {};
    const retire = () => { if (disposed) return; disposed = true; if (request.current === pending) request.current = undefined; unsubscribe(); };
    const pending: ImportedChoice = { owner, sourceRevision, preset: recipe, phase, retire };
    request.current = pending;
    unsubscribe = useEditorStore.subscribe(() => { const current = phase(); if (!current) retire(); else if (current === 'after') setVersion(value => value + 1); });
    setVersion(value => value + 1);
  }, [scope]);
  return { queueImportedBrushChoice, cancelImportedBrushChoice };
}
