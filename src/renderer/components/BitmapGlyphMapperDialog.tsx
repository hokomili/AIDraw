import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { bitmapFontCharacterError, minimumBitmapFontLineHeight, resolveBitmapFontId, type BitmapFont, type BitmapGlyphCapture } from '@aidraw/core';
import { usePointerState } from '../canvas/use-pointer-state';
import { EditorDialog } from './EditorDialog';

export interface BitmapGlyphMappingRequest {
  fontId: string;
  character: string;
  advance: number;
  lineHeight: number;
}

type GlyphMappingSourceKey = 'font' | 'character' | 'advance' | 'line-height' | 'form';

function mappingError(font: BitmapFont | undefined, capture: BitmapGlyphCapture | undefined, captureError: string | undefined, character: string, advance: string, lineHeight: string): string | undefined {
  const minimumLineHeight = font ? minimumBitmapFontLineHeight(font, capture?.glyph) : capture?.glyph.rows.length ?? 1;
  if (captureError) return captureError;
  if (!capture) return 'The glyph capture is unavailable.';
  if (!font) return 'The document has no bitmap font asset.';
  const characterError = bitmapFontCharacterError(character);
  if (characterError) return characterError;
  const advanceValue = Number(advance);
  if (!Number.isInteger(advanceValue) || advanceValue < 1 || advanceValue > 128) return 'Advance must be a whole number from 1 through 128.';
  const lineHeightValue = Number(lineHeight);
  if (!Number.isInteger(lineHeightValue) || lineHeightValue < minimumLineHeight || lineHeightValue > 128) return `Line height must be a whole number from ${minimumLineHeight} through 128.`;
  return undefined;
}

export function BitmapGlyphMapperDialog({
  fonts,
  capture,
  captureError,
  selectedFontId,
  onSelectedFontChange,
  onManageFonts,
  onSubmit,
  onClose,
}: {
  fonts: BitmapFont[];
  capture?: BitmapGlyphCapture;
  captureError?: string;
  selectedFontId?: string;
  onSelectedFontChange?: (fontId: string) => void;
  onManageFonts?: () => void;
  onSubmit: (request: BitmapGlyphMappingRequest) => boolean | Promise<boolean>;
  onClose: () => void;
}) {
  const resolvedFontId = resolveBitmapFontId(fonts, selectedFontId);
  const [character, setCharacter, characterRef] = usePointerState('A');
  const [advanceDraft, setAdvance, advanceRef] = usePointerState<string | undefined>(undefined);
  const [lineHeightDraft, setLineHeight, lineHeightRef] = usePointerState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const active = useRef(true);
  const fontChoice = useRef(resolvedFontId);
  const mappingSourcesRef = useRef<Partial<Record<GlyphMappingSourceKey, { source: HTMLInputElement | HTMLSelectElement | HTMLFormElement; lease: object }>>>({});
  const mappingLease = {};
  const bindMappingSource = (key: GlyphMappingSourceKey) => (source: HTMLInputElement | HTMLSelectElement | HTMLFormElement | null) => { if (source) mappingSourcesRef.current[key] = { source, lease: mappingLease }; else if (mappingSourcesRef.current[key]?.lease === mappingLease) mappingSourcesRef.current[key] = undefined; };
  const ownsMappingSource = (key: GlyphMappingSourceKey, source: HTMLInputElement | HTMLSelectElement | HTMLFormElement) => source.isConnected && mappingSourcesRef.current[key]?.source === source && mappingSourcesRef.current[key]?.lease === mappingLease;
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useLayoutEffect(() => { fontChoice.current = resolvedFontId; }, [resolvedFontId]);
  const close = (manage = false) => { if (active.current) { active.current = false; if (manage) onManageFonts?.(); else onClose(); } };
  const [submitError, setSubmitError] = useState<string>();
  const font = fonts.find((entry) => entry.id === resolvedFontId);
  const minimumLineHeight = font ? minimumBitmapFontLineHeight(font, capture?.glyph) : capture?.glyph.rows.length ?? 1;
  const defaultAdvance = String(capture?.glyph.advance ?? 1);
  const defaultLineHeight = String(Math.max(font?.lineHeight ?? 1, minimumLineHeight));
  const advance = advanceDraft ?? defaultAdvance;
  const lineHeight = lineHeightDraft ?? defaultLineHeight;

  useEffect(() => {
    if (resolvedFontId && resolvedFontId !== selectedFontId) onSelectedFontChange?.(resolvedFontId);
  }, [onSelectedFontChange, resolvedFontId, selectedFontId]);

  const validationError = useMemo(() => mappingError(font, capture, captureError, character, advance, lineHeight), [advance, capture, captureError, character, font, lineHeight]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ownsMappingSource('form', event.currentTarget)) return;
    if (!active.current || !font || !capture || pending.current || fontChoice.current !== font.id) return;
    const latest = { character: characterRef.current, advance: advanceRef.current ?? defaultAdvance, lineHeight: lineHeightRef.current ?? defaultLineHeight };
    const error = mappingError(font, capture, captureError, latest.character, latest.advance, latest.lineHeight);
    if (error) { setSubmitError(error); return; }
    pending.current = true;
    setBusy(true); setSubmitError(undefined);
    try {
      const applied = await onSubmit({ fontId: font.id, character: latest.character, advance: Number(latest.advance), lineHeight: Number(latest.lineHeight) });
      if (active.current && !applied) setSubmitError('The glyph mapping was not applied. The document was left unchanged.');
    } catch (error) {
      if (active.current) setSubmitError(error instanceof Error ? error.message : 'The glyph mapping could not be applied.');
    } finally { pending.current = false; if (active.current) setBusy(false); }
  };
  const change = (update: () => void) => { if (active.current && !pending.current) { update(); setSubmitError(undefined); } };
  const resetMetrics = () => {
    if (advanceRef.current === undefined && lineHeightRef.current === undefined) return;
    change(() => { setAdvance(undefined); setLineHeight(undefined); });
  };

  const replacing = Boolean(font?.glyphs[character]);
  return (
    <EditorDialog
      title="Map selection to bitmap glyph"
      description="Selected nonzero indexed cells become a reusable document-font character; the source sprite and palette stay unchanged."
      className="bitmap-glyph-mapper-dialog"
      onClose={() => close()}
    >
      <form ref={bindMappingSource('form')} aria-busy={busy} onSubmit={(event) => void submit(event)}>
        <div className="entry-dialog-body bitmap-glyph-mapper-body">
          <div className="bitmap-glyph-map-fields">
            <label className="dialog-field"><span>Font asset</span><select ref={bindMappingSource('font')} autoFocus value={font?.id ?? ''} disabled={busy} onChange={(event) => { if (!ownsMappingSource('font', event.currentTarget)) return; change(() => { fontChoice.current = event.currentTarget.value; onSelectedFontChange?.(event.currentTarget.value); }); }}>{fonts.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
            <label className="dialog-field"><span>Character</span><input ref={bindMappingSource('character')} aria-label="Bitmap glyph character" value={character} maxLength={4} readOnly={busy} onChange={(event) => { if (!ownsMappingSource('character', event.currentTarget)) return; change(() => setCharacter(event.currentTarget.value)); }} aria-invalid={Boolean(bitmapFontCharacterError(character))} /></label>
            <label className="dialog-field"><span>Advance</span><input ref={bindMappingSource('advance')} aria-label="Bitmap glyph advance" type="number" min={1} max={128} value={advance} readOnly={busy} onChange={(event) => { if (!ownsMappingSource('advance', event.currentTarget)) return; change(() => setAdvance(event.currentTarget.value)); }} /></label>
            <label className="dialog-field"><span>Line height</span><input ref={bindMappingSource('line-height')} aria-label="Bitmap font line height" type="number" min={minimumLineHeight} max={128} value={lineHeight} readOnly={busy} onChange={(event) => { if (!ownsMappingSource('line-height', event.currentTarget)) return; change(() => setLineHeight(event.currentTarget.value)); }} /></label>
          </div>
          {capture && <div className="bitmap-glyph-capture-preview">
            <svg role="img" aria-label={`Captured glyph preview, ${capture.glyph.width} by ${capture.glyph.rows.length} pixels`} viewBox={`0 0 ${capture.glyph.width} ${capture.glyph.rows.length}`} shapeRendering="crispEdges">
              <rect width={capture.glyph.width} height={capture.glyph.rows.length} className="bitmap-glyph-preview-background" />
              {capture.glyph.rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === '#' ? [<rect key={`${x}:${y}`} x={x} y={y} width={1} height={1} className="bitmap-glyph-preview-ink" />] : []))}
            </svg>
            <span><strong>{capture.glyph.width} × {capture.glyph.rows.length}px</strong><small>{capture.selectedCellCount} selected · {capture.inkCellCount} ink · active-frame indices</small></span>
          </div>}
          <p className="bitmap-glyph-map-note">Only selected cells participate. Every nonzero palette index maps to glyph ink; index 0 and unselected holes stay clear.</p>
          {(validationError || submitError) && <p className="entry-dialog-error" role="alert">{validationError ?? submitError}</p>}
        </div>
        <footer className="modal-footer">
          {onManageFonts && <button type="button" className="secondary-modal-button" onClick={() => close(true)}>Manage fonts</button>}
          <button type="button" className="secondary-modal-button" aria-disabled={busy || (advanceDraft === undefined && lineHeightDraft === undefined)} onClick={resetMetrics}>Reset metrics</button>
          <button type="button" className="secondary-modal-button" onClick={() => close()}>Cancel</button>
          <button type="submit" className="primary-modal-button" aria-disabled={busy || Boolean(validationError)}>{busy ? 'Mapping…' : replacing ? 'Replace glyph' : 'Map glyph'}</button>
        </footer>
      </form>
    </EditorDialog>
  );
}
