import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { mapBitmapFontGlyphSheet, resolveBitmapFontId, type BitmapFont, type BitmapGlyphSheetMapping } from '@aidraw/core';
import { usePointerState } from '../canvas/use-pointer-state';
import { EditorDialog } from './EditorDialog';

export interface BitmapGlyphSheetMappingRequest {
  fontId: string;
  characters: string;
  columns: number;
  advance?: number;
  lineHeight?: number;
}

type GlyphSheetMappingSourceKey = 'font' | 'characters' | 'columns' | 'advance' | 'line-height' | 'form';

function displayCharacter(character: string): string {
  if (character === ' ') return 'Space';
  if (character === '\t') return 'Tab';
  return character;
}

function prepareMapping(font: BitmapFont | undefined, points: ReadonlyArray<{ x: number; y: number }>, readIndex: (x: number, y: number) => number, characters: string, columns: string, advance: string, lineHeight: string): { mapping?: BitmapGlyphSheetMapping; error?: string } {
  if (!font) return { error: 'The document has no bitmap font asset.' };
  try {
    return {
      mapping: mapBitmapFontGlyphSheet(
        font,
        points,
        readIndex,
        characters,
        Number(columns),
        advance === '' ? undefined : Number(advance),
        lineHeight === '' ? undefined : Number(lineHeight),
      ),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'The selected glyph sheet could not be mapped.' };
  }
}

export function BitmapGlyphSheetMapperDialog({
  fonts,
  points,
  readIndex,
  selectedFontId,
  onSelectedFontChange,
  onManageFonts,
  onSubmit,
  onClose,
}: {
  fonts: BitmapFont[];
  points: ReadonlyArray<{ x: number; y: number }>;
  readIndex: (x: number, y: number) => number;
  selectedFontId?: string;
  onSelectedFontChange?: (fontId: string) => void;
  onManageFonts?: () => void;
  onSubmit: (request: BitmapGlyphSheetMappingRequest) => boolean | Promise<boolean>;
  onClose: () => void;
}) {
  const resolvedFontId = resolveBitmapFontId(fonts, selectedFontId);
  const [characters, setCharacters, charactersRef] = usePointerState('AB');
  const [columns, setColumns, columnsRef] = usePointerState('2');
  const [advance, setAdvance, advanceRef] = usePointerState('');
  const [lineHeight, setLineHeight, lineHeightRef] = usePointerState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const active = useRef(true);
  const fontChoice = useRef(resolvedFontId);
  const mappingSourcesRef = useRef<Partial<Record<GlyphSheetMappingSourceKey, { source: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLFormElement; lease: object }>>>({});
  const mappingLease = {};
  const bindMappingSource = (key: GlyphSheetMappingSourceKey) => (source: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLFormElement | null) => { if (source) mappingSourcesRef.current[key] = { source, lease: mappingLease }; else if (mappingSourcesRef.current[key]?.lease === mappingLease) mappingSourcesRef.current[key] = undefined; };
  const ownsMappingSource = (key: GlyphSheetMappingSourceKey, source: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLFormElement) => source.isConnected && mappingSourcesRef.current[key]?.source === source && mappingSourcesRef.current[key]?.lease === mappingLease;
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useLayoutEffect(() => { fontChoice.current = resolvedFontId; }, [resolvedFontId]);
  const close = (manage = false) => { if (active.current) { active.current = false; if (manage) onManageFonts?.(); else onClose(); } };
  const [submitError, setSubmitError] = useState<string>();
  const font = fonts.find((entry) => entry.id === resolvedFontId);

  useEffect(() => {
    if (resolvedFontId && resolvedFontId !== selectedFontId) onSelectedFontChange?.(resolvedFontId);
  }, [onSelectedFontChange, resolvedFontId, selectedFontId]);
  const result = useMemo(() => prepareMapping(font, points, readIndex, characters, columns, advance, lineHeight), [advance, characters, columns, font, lineHeight, points, readIndex]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ownsMappingSource('form', event.currentTarget)) return;
    if (!active.current || !font || pending.current || fontChoice.current !== font.id) return;
    const latest = { characters: charactersRef.current, columns: columnsRef.current, advance: advanceRef.current, lineHeight: lineHeightRef.current };
    const currentResult = latest.characters === characters && latest.columns === columns && latest.advance === advance && latest.lineHeight === lineHeight
      ? result : prepareMapping(font, points, readIndex, latest.characters, latest.columns, latest.advance, latest.lineHeight);
    if (!currentResult.mapping) { setSubmitError(currentResult.error); return; }
    pending.current = true;
    setBusy(true); setSubmitError(undefined);
    try {
      const applied = await onSubmit({
        fontId: font.id,
        characters: latest.characters,
        columns: Number(latest.columns),
        advance: latest.advance === '' ? undefined : Number(latest.advance),
        lineHeight: latest.lineHeight === '' ? undefined : Number(latest.lineHeight),
      });
      if (active.current && !applied) setSubmitError('The glyph-sheet mapping was not applied. The document was left unchanged.');
    } catch (error) {
      if (active.current) setSubmitError(error instanceof Error ? error.message : 'The glyph-sheet mapping could not be applied.');
    } finally { pending.current = false; if (active.current) setBusy(false); }
  };
  const change = (update: () => void) => { if (active.current && !pending.current) { update(); setSubmitError(undefined); } };

  return (
    <EditorDialog
      title="Map indexed selection as glyph sheet"
      description="Divide one reviewed active-frame selection into uniform row-major cells and map the explicit character order into an existing document font. The source sprite, palette, frame, and selection stay unchanged."
      className="bitmap-glyph-mapper-dialog bitmap-glyph-sheet-mapper-dialog"
      onClose={() => close()}
    >
      <form ref={bindMappingSource('form')} aria-busy={busy} onSubmit={(event) => void submit(event)}>
        <div className="entry-dialog-body bitmap-glyph-mapper-body">
          <div className="bitmap-glyph-map-fields">
            <label className="dialog-field"><span>Font asset</span><select ref={bindMappingSource('font')} autoFocus value={font?.id ?? ''} disabled={busy} onChange={(event) => { if (!ownsMappingSource('font', event.currentTarget)) return; change(() => { fontChoice.current = event.currentTarget.value; onSelectedFontChange?.(event.currentTarget.value); }); }}>{fonts.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
            <label className="dialog-field"><span>Columns</span><input ref={bindMappingSource('columns')} aria-label="Bitmap glyph sheet columns" type="number" min={1} max={Math.max(1, [...characters].length)} value={columns} readOnly={busy} onChange={(event) => { if (!ownsMappingSource('columns', event.currentTarget)) return; change(() => setColumns(event.currentTarget.value)); }} /></label>
            <label className="dialog-field bitmap-glyph-sheet-order"><span>Characters in row-major order</span><textarea ref={bindMappingSource('characters')} aria-label="Bitmap glyph sheet character order" rows={2} maxLength={512} value={characters} readOnly={busy} onChange={(event) => { if (!ownsMappingSource('characters', event.currentTarget)) return; change(() => setCharacters(event.currentTarget.value)); }} /></label>
            <label className="dialog-field"><span>Shared advance <small>blank = cell width</small></span><input ref={bindMappingSource('advance')} aria-label="Bitmap glyph sheet advance" type="number" min={1} max={128} placeholder="Cell width" value={advance} readOnly={busy} onChange={(event) => { if (!ownsMappingSource('advance', event.currentTarget)) return; change(() => setAdvance(event.currentTarget.value)); }} /></label>
            <label className="dialog-field"><span>Line height <small>blank = safe minimum</small></span><input ref={bindMappingSource('line-height')} aria-label="Bitmap glyph sheet line height" type="number" min={1} max={128} placeholder="Font/cell minimum" value={lineHeight} readOnly={busy} onChange={(event) => { if (!ownsMappingSource('line-height', event.currentTarget)) return; change(() => setLineHeight(event.currentTarget.value)); }} /></label>
          </div>
          {result.mapping && <>
            <div className="bitmap-glyph-sheet-summary">
              <strong>{result.mapping.characterCount} glyphs · {result.mapping.columns} × {result.mapping.rows} grid</strong>
              <small>{result.mapping.cellWidth} × {result.mapping.cellHeight}px cells · {result.mapping.selectedCellCount} selected · {result.mapping.inkCellCount} ink · {result.mapping.newGlyphCount} new · {result.mapping.replacedGlyphCount} replaced · {result.mapping.blankGlyphCount} blank</small>
            </div>
            <div className="bitmap-glyph-sheet-preview" aria-label="First mapped bitmap glyphs">
              {result.mapping.mappings.slice(0, 8).map((mapping) => <figure key={mapping.character}>
                <svg role="img" aria-label={`${displayCharacter(mapping.character)} glyph preview, ${mapping.glyph.width} by ${mapping.glyph.rows.length} pixels`} viewBox={`0 0 ${mapping.glyph.width} ${mapping.glyph.rows.length}`} shapeRendering="crispEdges">
                  <rect width={mapping.glyph.width} height={mapping.glyph.rows.length} className="bitmap-glyph-preview-background" />
                  {mapping.glyph.rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === '#' ? [<rect key={`${x}:${y}`} x={x} y={y} width={1} height={1} className="bitmap-glyph-preview-ink" />] : []))}
                </svg>
                <figcaption><strong>{displayCharacter(mapping.character)}</strong><small>{mapping.inkCellCount} ink · {mapping.replaced ? 'replace' : 'new'}</small></figcaption>
              </figure>)}
            </div>
          </>}
          <p className="bitmap-glyph-map-note">Cells are interpreted only by the entered order and column count. Selected nonzero indices become ink; index 0 and unselected cells are clear. Blank mapped cells are valid, but unused trailing grid cells must contain no selected ink.</p>
          {(result.error || submitError) && <p className="entry-dialog-error" role="alert">{result.error ?? submitError}</p>}
        </div>
        <footer className="modal-footer">
          {onManageFonts && <button type="button" className="secondary-modal-button" onClick={() => close(true)}>Manage fonts</button>}
          <button type="button" className="secondary-modal-button" onClick={() => close()}>Cancel</button>
          <button type="submit" className="primary-modal-button" aria-disabled={busy || !result.mapping}>{busy ? 'Mapping…' : result.mapping ? `Map ${result.mapping.characterCount} glyphs` : 'Map glyph sheet'}</button>
        </footer>
      </form>
    </EditorDialog>
  );
}
