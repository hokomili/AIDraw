import { useLayoutEffect, useRef, useState } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import { CopyTextButton } from './CopyTextButton';
import type { IllustrationDocument } from '@aidraw/core';
import {
  MAX_BRUSH_LIBRARY_BYTES,
  parseBrushLibraryJson,
  prepareBrushLibraryImport,
  serializeBrushLibrary,
  type BrushLibraryImportMode,
  type BrushLibraryImportPlan,
} from '../../common/brush-library-interchange';
import { EditorDialog } from './EditorDialog';

interface BrushLibraryDialogProps {
  document: IllustrationDocument;
  onApply(plan: BrushLibraryImportPlan): Promise<boolean>;
  onClose(): void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function BrushLibraryDialog({ document, onApply, onClose }: BrushLibraryDialogProps) {
  const currentCount = document.brushPresets.length;
  let copyText = ''; let copyError: string | undefined;
  try { if (currentCount) copyText = serializeBrushLibrary(document); }
  catch (caught) { copyError = errorMessage(caught); }
  const [json, setJson, jsonRef] = usePointerState('');
  const [mode, setMode, modeRef] = usePointerState<BrushLibraryImportMode>('append');
  const [review, setReview, reviewRef] = usePointerState<{ plan: BrushLibraryImportPlan; documentId: string; revision: number } | undefined>(undefined);
  const plan = review?.plan;
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy, busyRef] = usePointerState(false);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = () => { if (!active.current) return; active.current = false; onClose(); };
  const available = () => active.current && !busyRef.current;
  const clearPreview = () => { setReview(undefined); setError(undefined); setNotice(undefined); };
  const changeJson = (value: string) => { if (!available()) return; setJson(value); clearPreview(); };
  const changeMode = (value: BrushLibraryImportMode) => { if (!available()) return; setMode(value); clearPreview(); };
  const buildPlan = (): BrushLibraryImportPlan => {
    const json = jsonRef.current; const mode = modeRef.current;
    return prepareBrushLibraryImport(document, parseBrushLibraryJson(json), mode);
  };
  const preview = () => {
    if (!available() || !jsonRef.current.trim()) return;
    clearPreview();
    try { setReview({ plan: buildPlan(), documentId: document.id, revision: document.revision }); }
    catch (caught) { setError(errorMessage(caught)); }
  };
  const loadFile = async (file: File) => {
    if (!available()) return;
    setBusy(true); setError(undefined); setNotice(undefined);
    try {
      if (file.size > MAX_BRUSH_LIBRARY_BYTES) throw new Error('Brush library JSON is limited to 1 MiB.');
      const text = await file.text();
      if (!active.current) return;
      setJson(text); clearPreview(); setNotice(`Loaded ${file.name}. Preview before applying.`);
    } catch (caught) { if (active.current) setError(errorMessage(caught)); }
    finally { if (active.current) setBusy(false); }
  };
  const applyPreview = async () => {
    const current = reviewRef.current;
    if (!available() || !current || current.documentId !== document.id || current.revision !== document.revision) return;
    setBusy(true); setError(undefined);
    try {
      const applied = await onApply(current.plan);
      if (!active.current) return;
      if (applied) close();
      else setError('The brush library transaction was not applied.');
    } catch (caught) { if (active.current) { clearPreview(); setError(errorMessage(caught)); } }
    finally { if (active.current) setBusy(false); }
  };
  const previewIsCurrent = Boolean(review && review.documentId === document.id && review.revision === document.revision);

  return <EditorDialog
    title="Custom brush library JSON"
    description="Copy or import the custom raster-brush recipes owned by this illustration. Parsing and preview do not change the document."
    className="library-interchange-dialog"
    onClose={close}
  >
    <div className="library-interchange-body" aria-busy={busy}>
      <section className="library-interchange-current">
        <span><strong>Current library</strong><small>{currentCount} custom brush preset{currentCount === 1 ? '' : 's'}</small></span>
        <CopyTextButton text={copyText} label="Copy current JSON" disabled={currentCount === 0 || busy || Boolean(copyError)} />
      </section>
      {copyError && <p className="entry-dialog-error" role="alert">{copyError}</p>}
      <div className="library-interchange-boundary">
        <strong>Compatibility boundary</strong>
        <p>Only document-owned custom recipes transfer. Built-ins, strokes, tip images, folders/tags, and application-wide libraries are not included. Existing strokes keep their embedded recipes when this library is replaced.</p>
      </div>
      <label className="dialog-field library-interchange-json"><span>Paste or load AIDraw brush-library JSON</span><textarea autoFocus rows={10} maxLength={MAX_BRUSH_LIBRARY_BYTES} spellCheck={false} readOnly={busy} value={json} onChange={(event) => changeJson(event.target.value)} placeholder='{"format":"aidraw-brush-library","version":1,…}' /></label>
      <div className="library-interchange-actions"><label className="library-interchange-file">Load JSON file<input type="file" accept="application/json,.json" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.currentTarget.value = ''; if (file) void loadFile(file); }} /></label><small>1 MiB · 256 custom presets · exact validated dab recipes</small></div>
      <fieldset className="library-interchange-modes"><legend>Import behavior</legend>
        <label><input type="radio" disabled={busy} name="brush-library-mode" checked={mode === 'append'} onChange={() => changeMode('append')} /><span><strong>Add copies</strong><small>Keep this library; imported presets receive fresh IDs and unique names.</small></span></label>
        <label><input type="radio" disabled={busy} name="brush-library-mode" checked={mode === 'replace'} onChange={() => changeMode('replace')} /><span><strong>Replace library</strong><small>Remove the current custom presets and preserve the imported library IDs.</small></span></label>
      </fieldset>
      {plan && previewIsCurrent && <div className="library-interchange-summary" role="status"><strong>Preview ready</strong><span>{plan.incomingCount} incoming → {plan.totalCount} total custom preset{plan.totalCount === 1 ? '' : 's'}</span><small>No document operation has run yet.</small></div>}
      {plan && !previewIsCurrent && <p className="entry-dialog-error" role="status">The document changed after preview. Preview again before applying.</p>}
      {notice && <p className="library-interchange-notice" role="status">{notice}</p>}
      {error && <p className="entry-dialog-error" role="alert">{error}</p>}
    </div>
    <footer className="modal-footer library-interchange-footer"><button type="button" className="secondary-modal-button" onClick={close}>Cancel</button><button type="button" aria-disabled={busy || !json.trim()} onClick={preview}>Preview import</button><button type="button" className="primary-modal-button" aria-disabled={busy || !previewIsCurrent} onClick={() => void applyPreview()}>{busy ? 'Working…' : mode === 'replace' ? 'Replace library' : 'Add copies'}</button></footer>
  </EditorDialog>;
}
