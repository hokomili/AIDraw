import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import { bitmapTextCells, measureBitmapText, resolveBitmapFontId, wrapPixelPoints, type BitmapFont } from '@aidraw/core';
import { parseBitmapFontJson } from '../../common/bitmap-font-interchange';
import { EditorDialog } from './EditorDialog';
import { CopyTextButton } from './CopyTextButton';

export interface BitmapTextRequest { text: string; fontId: string; letterSpacing: number; lineSpacing: number; scale: number; align: 'left' | 'center' | 'right'; origin?: { x: number; y: number } }

type NumericField = 'scale' | 'letterSpacing' | 'lineSpacing';
type CoordinateField = 'x' | 'y';
type BitmapTextSourceKey = 'text' | 'font' | 'scale' | 'letterSpacing' | 'lineSpacing' | 'align' | 'import' | CoordinateField;
type BitmapTextDraft = Omit<BitmapTextRequest, 'fontId' | 'origin' | NumericField> & Record<NumericField | CoordinateField, string>;
const MAX_BITMAP_TEXT_POSITION = 16_777_216;
const numberLimits = { scale: { min: 1, max: 16, label: 'scale' }, letterSpacing: { min: 0, max: 32, label: 'letter gap' }, lineSpacing: { min: 0, max: 64, label: 'line gap' } };

function parseNumberDraft(raw: string, field: NumericField): number {
  const { min, max, label } = numberLimits[field];
  if (!raw.trim() || !Number.isFinite(Number(raw))) throw new Error(`Enter a ${label} from ${min} to ${max}.`);
  return Math.max(min, Math.min(max, Math.trunc(Number(raw))));
}

function parseCoordinateDraft(raw: string, axis: CoordinateField): number {
  const text = raw.trim();
  const value = Number(text);
  if (!/^[+-]?\d+$/.test(text) || !Number.isInteger(value) || Math.abs(value) > MAX_BITMAP_TEXT_POSITION) throw new Error(`Enter a whole ${axis.toUpperCase()} coordinate from -${MAX_BITMAP_TEXT_POSITION} to ${MAX_BITMAP_TEXT_POSITION}.`);
  return value;
}

function preparePreview(font: BitmapFont | undefined, draft: BitmapTextDraft, origin: { x: number; y: number }, spriteSize: { width: number; height: number }, wrap: boolean) {
  try {
    const position = { x: parseCoordinateDraft(draft.x, 'x'), y: parseCoordinateDraft(draft.y, 'y') };
    const request = { text: draft.text, align: draft.align, scale: parseNumberDraft(draft.scale, 'scale'), letterSpacing: parseNumberDraft(draft.letterSpacing, 'letterSpacing'), lineSpacing: parseNumberDraft(draft.lineSpacing, 'lineSpacing'), ...(position.x !== origin.x || position.y !== origin.y ? { origin: position } : {}) };
    const options = { ...position, letterSpacing: request.letterSpacing, lineSpacing: request.lineSpacing, scale: request.scale, align: request.align };
    const authoredPoints = font ? bitmapTextCells(font, draft.text, options) : [];
    const points = wrap ? wrapPixelPoints(authoredPoints, spriteSize.width, spriteSize.height) : authoredPoints;
    return { request, points, origin: position, footprint: font ? measureBitmapText(font, draft.text, options) : { width: 0, height: 0 }, hasInk: authoredPoints.length > 0, visible: points.some((point) => point.x >= 0 && point.y >= 0 && point.x < spriteSize.width && point.y < spriteSize.height), error: undefined };
  } catch (failure) {
    return { request: undefined, points: [], origin, footprint: { width: 0, height: 0 }, hasInk: false, visible: false, error: failure instanceof Error ? failure.message : 'The bitmap text preview could not be prepared.' };
  }
}

export function BitmapTextDialog({ fonts, selectedFontId, origin, spriteSize, paletteIndex, wrap, onSelectedFontChange, onManageFonts, onSubmit, onFontsReplace, onClose }: {
  fonts: BitmapFont[]; selectedFontId?: string; origin: { x: number; y: number }; spriteSize: { width: number; height: number }; paletteIndex: number; wrap: boolean;
  onSelectedFontChange: (fontId: string) => void; onManageFonts: () => void; onSubmit: (request: BitmapTextRequest) => Promise<void>; onFontsReplace: (fonts: BitmapFont[]) => Promise<boolean>; onClose: () => void;
}) {
  const [draft, setDraft, draftRef] = usePointerState<BitmapTextDraft>({ text: 'PIXEL', letterSpacing: '0', lineSpacing: '0', scale: '1', align: 'left', x: String(origin.x), y: String(origin.y) });
  const { text, letterSpacing, lineSpacing, scale, align, x, y } = draft;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef(false);
  const active = useRef(true);
  const textSourcesRef = useRef<Partial<Record<BitmapTextSourceKey, { source: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement; lease: object }>>>({});
  const textLease = {};
  const bindBitmapTextSource = (key: BitmapTextSourceKey) => (source: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null) => { if (source) textSourcesRef.current[key] = { source, lease: textLease }; else if (textSourcesRef.current[key]?.lease === textLease) textSourcesRef.current[key] = undefined; };
  const ownsBitmapTextSource = (key: BitmapTextSourceKey, source: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => source.isConnected && textSourcesRef.current[key]?.source === source && textSourcesRef.current[key]?.lease === textLease;
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = (callback: () => void) => { if (!active.current) return; active.current = false; callback(); };
  const change = (callback: () => void) => { if (!pending.current && active.current) { setError(undefined); callback(); } };
  const normalizeNumber = (field: NumericField) => change(() => {
    const current = draftRef.current;
    try {
      const value = String(parseNumberDraft(current[field], field));
      if (value !== current[field]) setDraft({ ...current, [field]: value });
    } catch { /* Keep incomplete text editable; preview exposes the validation error. */ }
  });
  const normalizeCoordinate = (axis: CoordinateField) => change(() => {
    const current = draftRef.current;
    try {
      const value = String(parseCoordinateDraft(current[axis], axis));
      if (value !== current[axis]) setDraft({ ...current, [axis]: value });
    } catch { /* Keep incomplete coordinates editable; preview exposes the validation error. */ }
  });
  const resolvedFontId = resolveBitmapFontId(fonts, selectedFontId);
  const font = fonts.find((entry) => entry.id === resolvedFontId);
  const fontChoice = useRef(resolvedFontId);
  const [importedFontId, setImportedFontId, importedFontRef] = usePointerState<string | undefined>(undefined);
  useLayoutEffect(() => { fontChoice.current = resolvedFontId; }, [resolvedFontId]);
  useEffect(() => { if (active.current && resolvedFontId && resolvedFontId !== selectedFontId) onSelectedFontChange(resolvedFontId); }, [onSelectedFontChange, resolvedFontId, selectedFontId]);
  useEffect(() => {
    const id = importedFontRef.current;
    if (!active.current || !id || !fonts.some((entry) => entry.id === id)) return;
    setImportedFontId(undefined); fontChoice.current = id; onSelectedFontChange(id);
  }, [fonts, importedFontId, importedFontRef, onSelectedFontChange, setImportedFontId]);
  const preview = useMemo(() => preparePreview(font, draft, { x: origin.x, y: origin.y }, { width: spriteSize.width, height: spriteSize.height }, wrap), [font, draft, origin.x, origin.y, spriteSize.width, spriteSize.height, wrap]);
  const { points, footprint, hasInk, visible } = preview;
  const local = points.reduce((bounds, point) => ({ minX: Math.min(bounds.minX, point.x), minY: Math.min(bounds.minY, point.y), maxX: Math.max(bounds.maxX, point.x), maxY: Math.max(bounds.maxY, point.y) }), points.length ? { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity } : { minX: 0, minY: 0, maxX: 1, maxY: 1 });
  const run = async (action: () => Promise<void>) => {
    if (pending.current || !active.current) return;
    pending.current = true; setBusy(true); setError(undefined);
    try { await action(); }
    catch (failure) { if (active.current) setError(failure instanceof Error ? failure.message : 'Could not confirm the update. Check the current document before trying again.'); }
    finally { pending.current = false; if (active.current) setBusy(false); }
  };
  const importFont = (file: File) => run(async () => {
    if (file.size > 1024 * 1024) throw new Error('Bitmap font JSON is limited to 1 MiB.');
    const content = await file.text();
    if (!active.current) return;
    const next = parseBitmapFontJson(content, fonts.map((entry) => entry.id));
    if (!(await onFontsReplace([...fonts, next]))) throw new Error('The bitmap font could not be added to this document.');
    if (active.current) setImportedFontId(next.id);
  });
  const paint = () => {
    if (!active.current || pending.current) return;
    const submitted = draftRef.current; const selected = fonts.find((entry) => entry.id === fontChoice.current);
    if (!selected || !submitted.text.trim()) return;
    const latest = submitted === draft && selected === font ? preview : preparePreview(selected, submitted, origin, spriteSize, wrap);
    if (latest.error) { setError(latest.error); return; }
    const request = latest.request;
    if (!latest.visible || !request) return;
    return run(async () => {
      try { await onSubmit({ ...request, fontId: selected.id }); }
      catch { throw new Error('Could not confirm the update. Check the current document before trying again.'); }
    });
  };
  return <EditorDialog title="Add bitmap text" description="Document-owned glyphs render identically in the editor, headless MCP, replay, and export." className="bitmap-text-dialog" onClose={() => close(onClose)}>
    <div className="bitmap-text-body" aria-busy={busy}>
      <label className="dialog-field"><span>Text</span><textarea ref={bindBitmapTextSource('text')} autoFocus rows={3} maxLength={2_000} value={text} readOnly={busy} onChange={(event) => { if (!ownsBitmapTextSource('text', event.currentTarget)) return; change(() => setDraft((current) => ({ ...current, text: event.currentTarget.value }))); }} /></label>
      <div className="bitmap-font-row">
        <label className="dialog-field"><span>Bitmap font asset</span><select ref={bindBitmapTextSource('font')} value={font?.id ?? ''} disabled={busy} onChange={(event) => { if (!ownsBitmapTextSource('font', event.currentTarget)) return; change(() => { setImportedFontId(undefined); fontChoice.current = event.currentTarget.value; onSelectedFontChange(event.currentTarget.value); }); }}>{fonts.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
        <button type="button" onClick={() => close(onManageFonts)}>Manage fonts</button>
        <CopyTextButton text={JSON.stringify({ version: 1, font }, null, 2)} label="Copy font JSON" disabled={!font} />
        <label className="bitmap-font-import">Import JSON<input ref={bindBitmapTextSource('import')} type="file" disabled={busy} accept="application/json,.json" onChange={(event) => { if (!ownsBitmapTextSource('import', event.currentTarget)) return; const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void importFont(file); }} /></label>
      </div>
      {(preview.error || error) && <p className="entry-dialog-error" role="alert">{preview.error ?? error}</p>}
      <div className="bitmap-text-options">
        <label><span>Scale</span><input ref={bindBitmapTextSource('scale')} type="number" min="1" max="16" value={scale} readOnly={busy} onBlur={(event) => { if (!ownsBitmapTextSource('scale', event.currentTarget)) return; normalizeNumber('scale'); }} onChange={(event) => { if (!ownsBitmapTextSource('scale', event.currentTarget)) return; change(() => setDraft((current) => ({ ...current, scale: event.currentTarget.value }))); }} /></label>
        <label><span>Letter gap</span><input ref={bindBitmapTextSource('letterSpacing')} type="number" min="0" max="32" value={letterSpacing} readOnly={busy} onBlur={(event) => { if (!ownsBitmapTextSource('letterSpacing', event.currentTarget)) return; normalizeNumber('letterSpacing'); }} onChange={(event) => { if (!ownsBitmapTextSource('letterSpacing', event.currentTarget)) return; change(() => setDraft((current) => ({ ...current, letterSpacing: event.currentTarget.value }))); }} /></label>
        <label><span>Line gap</span><input ref={bindBitmapTextSource('lineSpacing')} type="number" min="0" max="64" value={lineSpacing} readOnly={busy} onBlur={(event) => { if (!ownsBitmapTextSource('lineSpacing', event.currentTarget)) return; normalizeNumber('lineSpacing'); }} onChange={(event) => { if (!ownsBitmapTextSource('lineSpacing', event.currentTarget)) return; change(() => setDraft((current) => ({ ...current, lineSpacing: event.currentTarget.value }))); }} /></label>
        <label><span>Anchor</span><select ref={bindBitmapTextSource('align')} value={align} disabled={busy} onChange={(event) => { if (!ownsBitmapTextSource('align', event.currentTarget)) return; change(() => setDraft((current) => ({ ...current, align: event.currentTarget.value as BitmapTextRequest['align'] }))); }}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
        <label><span>X</span><input ref={bindBitmapTextSource('x')} aria-label="Bitmap text X" type="number" step="1" min="-16777216" max="16777216" value={x} readOnly={busy} onBlur={(event) => { if (!ownsBitmapTextSource('x', event.currentTarget)) return; normalizeCoordinate('x'); }} onChange={(event) => { if (!ownsBitmapTextSource('x', event.currentTarget)) return; change(() => setDraft((current) => ({ ...current, x: event.currentTarget.value }))); }} /></label>
        <label><span>Y</span><input ref={bindBitmapTextSource('y')} aria-label="Bitmap text Y" type="number" step="1" min="-16777216" max="16777216" value={y} readOnly={busy} onBlur={(event) => { if (!ownsBitmapTextSource('y', event.currentTarget)) return; normalizeCoordinate('y'); }} onChange={(event) => { if (!ownsBitmapTextSource('y', event.currentTarget)) return; change(() => setDraft((current) => ({ ...current, y: event.currentTarget.value }))); }} /></label>
      </div>
      <div className="bitmap-glyph-preview"><svg viewBox={`${local.minX} ${local.minY} ${Math.max(1, local.maxX - local.minX + 1)} ${Math.max(1, local.maxY - local.minY + 1)}`} preserveAspectRatio="xMidYMid meet" aria-label="Bitmap text glyph preview">{points.slice(0, 20_000).map((point) => <rect key={`${point.x},${point.y}`} x={point.x} y={point.y} width="1" height="1" />)}</svg><span><strong>{footprint.width} × {footprint.height}px</strong><small>palette index {paletteIndex} · anchor {preview.origin.x}, {preview.origin.y}</small></span></div>
      {!preview.error && (!hasInk ? <div className="entry-dialog-error">The selected font has no mapped ink for this text. Use Glyph or Glyph sheet to add characters.</div> : !visible && <div className="entry-dialog-error">The text falls completely outside the sprite.</div>)}
    </div>
    <footer className="modal-footer"><button type="button" onClick={() => close(onClose)}>Cancel</button><button type="button" className="primary-modal-button" aria-disabled={busy || !font || !text.trim() || !visible} onClick={() => void paint()}>{busy ? 'Applying…' : 'Paint editable pixels'}</button></footer>
  </EditorDialog>;
}
