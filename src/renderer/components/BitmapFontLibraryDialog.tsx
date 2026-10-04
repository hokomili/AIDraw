import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  bitmapFontCreationError,
  bitmapFontCharacterError,
  bitmapFontDeletionError,
  bitmapFontGlyphEditError,
  bitmapFontRenameError,
  orderedBitmapFontCharacters,
  resolveBitmapFontCharacter,
  resolveBitmapFontId,
  toggleBitmapGlyphCell,
  upsertBitmapFontGlyph,
  type BitmapFont,
  type BitmapGlyph,
} from '@aidraw/core';
import {
  bitmapGlyphGridKeyAction,
  cancelBitmapGlyphDimensionDraft,
  commitBitmapGlyphDimensionDraft,
  createBitmapGlyphCellFocusRegistry,
  createBitmapGlyphDimensionDraft,
  updateBitmapGlyphDimensionDraft,
  type BitmapGlyphDimensionAxis,
  type BitmapGlyphDimensionDraftState,
} from '../bitmap-font-editor';
import { usePointerState } from '../canvas/use-pointer-state';
import { EditorDialog } from './EditorDialog';
import { useBitmapFontDraftSource } from '../use-bitmap-font-draft-source';
import { useBitmapGlyphDeletionFocus } from '../use-bitmap-glyph-deletion-focus';

export interface BitmapFontCreationRequest {
  name: string;
  lineHeight: number;
}

export interface BitmapFontRenameRequest {
  expectedFont: BitmapFont;
  name: string;
}

export interface BitmapFontDeleteRequest {
  expectedFont: BitmapFont;
}

export interface BitmapFontGlyphEditRequest {
  expectedFont: BitmapFont;
  character: string;
  glyph: BitmapGlyph;
  lineHeight: number;
}

export interface BitmapFontGlyphDeleteRequest {
  expectedFont: BitmapFont;
  character: string;
}

export interface BitmapFontGlyphCreationRequest {
  expectedFont: BitmapFont;
  character: string;
}

type FontMetadataSourceKey = 'new-name' | 'new-line-height' | 'rename-name' | 'create-form' | 'rename-form' | 'glyph-width' | 'glyph-height' | 'glyph-advance' | 'glyph-line-height' | 'glyph-form' | 'font-choice' | 'glyph-choice';

function characterLabel(character: string): string {
  const codePoint = character.codePointAt(0) ?? 0;
  const code = `U+${codePoint.toString(16).toUpperCase().padStart(codePoint <= 0xffff ? 4 : 6, '0')}`;
  return /^\s$/u.test(character) || codePoint < 0x20 || codePoint === 0x7f ? code : `${character} · ${code}`;
}

function prepareGlyphEdit(font: BitmapFont | undefined, character: string, edit: BitmapGlyphDimensionDraftState | undefined, advance: string, lineHeight: string, conflict?: string): { glyph?: BitmapGlyph; lineHeight?: number; error?: string } {
  if (conflict) return { error: conflict };
  if (!font || !edit || !character) return {};
  try {
    if (edit.width !== String(edit.glyph.width) || edit.height !== String(edit.glyph.rows.length)) return { error: 'Commit or cancel the width and height drafts before applying glyph changes.' };
    const glyph = { ...edit.glyph, advance: Number(advance) };
    const nextLineHeight = Number(lineHeight);
    return { glyph, lineHeight: nextLineHeight, error: bitmapFontGlyphEditError(font, character, glyph, nextLineHeight) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'The bitmap glyph metrics are invalid.' };
  }
}

export function BitmapFontLibraryDialog({
  fonts,
  selectedFontId,
  onSelectedFontChange,
  onCreate,
  onDelete,
  onRename,
  onEditGlyph,
  onCreateGlyph,
  onDeleteGlyph,
  onClose,
}: {
  fonts: BitmapFont[];
  selectedFontId?: string;
  onSelectedFontChange: (fontId: string) => void;
  onCreate: (request: BitmapFontCreationRequest) => boolean | Promise<boolean>;
  onDelete: (request: BitmapFontDeleteRequest) => boolean | Promise<boolean>;
  onRename: (request: BitmapFontRenameRequest) => boolean | Promise<boolean>;
  onEditGlyph: (request: BitmapFontGlyphEditRequest) => boolean | Promise<boolean>;
  onCreateGlyph?: (request: BitmapFontGlyphCreationRequest) => boolean | Promise<boolean>;
  onDeleteGlyph: (request: BitmapFontGlyphDeleteRequest) => boolean | Promise<boolean>;
  onClose: () => void;
}) {
  const resolvedFontId = resolveBitmapFontId(fonts, selectedFontId);
  const currentFont = fonts.find((entry) => entry.id === resolvedFontId);
  const { font, changed: sourceChanged, reload: reloadFont, accept: acceptFont } = useBitmapFontDraftSource(currentFont);
  const conflict = sourceChanged ? 'The selected font changed. Your draft is kept. Reload the current font to replace this draft before applying.' : undefined;
  const initialCharacter = font ? resolveBitmapFontCharacter(font) : '';
  const initialGlyph = initialCharacter && font ? font.glyphs[initialCharacter] : undefined;
  const [name, setName, nameRef] = usePointerState(`Font ${fonts.length + 1}`);
  const [lineHeight, setLineHeight, lineHeightRef] = usePointerState('8');
  const [renameName, setRenameName, renameNameRef] = usePointerState(font?.name ?? '');
  const fontMetadataSourcesRef = useRef<Partial<Record<FontMetadataSourceKey, { source: HTMLInputElement | HTMLFormElement | HTMLSelectElement; lease: object }>>>({});
  const fontMetadataLease = {};
  const bindFontMetadataSource = (key: FontMetadataSourceKey) => (source: HTMLInputElement | HTMLFormElement | HTMLSelectElement | null) => { if (source) fontMetadataSourcesRef.current[key] = { source, lease: fontMetadataLease }; else if (fontMetadataSourcesRef.current[key]?.lease === fontMetadataLease) fontMetadataSourcesRef.current[key] = undefined; };
  const ownsFontMetadataSource = (key: FontMetadataSourceKey, source: HTMLInputElement | HTMLFormElement | HTMLSelectElement) => source.isConnected && fontMetadataSourcesRef.current[key]?.source === source && fontMetadataSourcesRef.current[key]?.lease === fontMetadataLease;
  const [selectedCharacter, setSelectedCharacter] = useState(initialCharacter);
  const [glyphEdit, setGlyphEdit, glyphEditRef] = usePointerState<BitmapGlyphDimensionDraftState | undefined>(initialGlyph ? createBitmapGlyphDimensionDraft(initialGlyph) : undefined);
  const [glyphAdvance, setGlyphAdvance, glyphAdvanceRef] = usePointerState(initialGlyph ? String(initialGlyph.advance) : '');
  const [glyphLineHeight, setGlyphLineHeight, glyphLineHeightRef] = usePointerState(font ? String(font.lineHeight) : '');
  const [newGlyphCharacter, setNewGlyphCharacter, newGlyphCharacterRef] = usePointerState('');
  const newGlyphCharacterSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const newGlyphFormSourceRef = useRef<{ source: HTMLFormElement; lease: object } | undefined>(undefined);
  const glyphCreationLease = {};
  const [glyphFocus, setGlyphFocus] = useState({ x: 0, y: 0 });
  const glyphCellFocusRegistry = useRef(createBitmapGlyphCellFocusRegistry<HTMLButtonElement>());
  const [busy, setBusy] = useState<'create' | 'delete-font' | 'rename' | 'edit-glyph' | 'delete-glyph' | 'create-glyph'>();
  const fontSelectRef = useRef<HTMLSelectElement>(null);
  const bindBitmapFontChoice = (source: HTMLSelectElement | null) => {
    const ownsTarget = fontMetadataSourcesRef.current['font-choice']?.lease === fontMetadataLease;
    bindFontMetadataSource('font-choice')(source);
    if (source || ownsTarget) fontSelectRef.current = source;
  };
  const draftVersion = useRef({ version: 0 });
  const pending = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = () => { if (active.current) { active.current = false; onClose(); } };
  const change = (update: () => void) => { if (!pending.current && active.current) { draftVersion.current.version++; update(); setActionError(undefined); } };
  const [deleteFontArmed, setDeleteFontArmed] = useState(false);
  const [deleteGlyphArmed, setDeleteGlyphArmed] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const resolvedCharacter = font ? resolveBitmapFontCharacter(font, selectedCharacter) : '';
  const glyph = font && resolvedCharacter ? font.glyphs[resolvedCharacter] : undefined;
  const selectionVisit = useMemo(() => ({ font, character: resolvedCharacter }), [font, resolvedCharacter]);
  const selectionOwner = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    selectionOwner.current = selectionVisit;
    return () => { if (selectionOwner.current === selectionVisit) selectionOwner.current = undefined; };
  }, [selectionVisit]);
  const ownsSelection = () => active.current && selectionOwner.current === selectionVisit;
  const changeSelected = (update: () => void) => { if (ownsSelection()) change(update); };
  const prepareGlyphDeletionFocus = useBitmapGlyphDeletionFocus(font, fonts, fontSelectRef, Boolean(busy), active, draftVersion);

  const characters = useMemo(() => font ? orderedBitmapFontCharacters(font) : [], [font]);
  const lineHeightValue = Number(lineHeight);
  const createError = useMemo(() => bitmapFontCreationError(fonts, name, lineHeightValue), [fonts, lineHeightValue, name]);
  const deleteError = conflict ?? (font ? bitmapFontDeletionError(fonts, font.id) : 'The document has no available bitmap font.');
  const renameError = conflict ?? (font ? bitmapFontRenameError(font, renameName) : 'The selected bitmap font no longer exists.');
  const currentFontId = font?.id;
  const currentFontName = font?.name ?? '';
  const currentFontLineHeight = font?.lineHeight;
  const newGlyphError = conflict ?? (!font ? 'Choose a bitmap font.' : bitmapFontCharacterError(newGlyphCharacter) ?? (Object.hasOwn(font.glyphs, newGlyphCharacter) ? 'This character is already mapped. Select its existing glyph to edit it.' : undefined));
  const glyphDraft = glyphEdit?.glyph;
  const glyphWidth = glyphEdit?.width ?? '';
  const glyphHeight = glyphEdit?.height ?? '';

  const glyphCandidate = useMemo(() => prepareGlyphEdit(font, resolvedCharacter, glyphEdit, glyphAdvance, glyphLineHeight, conflict), [conflict, font, glyphAdvance, glyphEdit, glyphLineHeight, resolvedCharacter]);

  useEffect(() => {
    if (resolvedFontId && resolvedFontId !== selectedFontId) onSelectedFontChange(resolvedFontId);
  }, [onSelectedFontChange, resolvedFontId, selectedFontId]);

  useLayoutEffect(() => {
    setDeleteFontArmed(false);
    setDeleteGlyphArmed(false);
    setActionError(undefined);
    setRenameName(currentFontName);
  }, [currentFontId, currentFontName, setRenameName]);
  useLayoutEffect(() => { setNewGlyphCharacter(''); }, [currentFontId, setNewGlyphCharacter]);

  useLayoutEffect(() => {
    setSelectedCharacter(resolvedCharacter);
    setGlyphEdit(glyph ? createBitmapGlyphDimensionDraft(glyph) : undefined);
    setGlyphAdvance(glyph ? String(glyph.advance) : '');
    setGlyphLineHeight(currentFontLineHeight === undefined ? '' : String(currentFontLineHeight));
    setGlyphFocus({ x: 0, y: 0 });
    setDeleteGlyphArmed(false);
    setActionError(undefined);
  }, [glyph, currentFontId, currentFontLineHeight, resolvedCharacter, setGlyphAdvance, setGlyphEdit, setGlyphLineHeight]);

  const reload = () => changeSelected(() => {
    selectionOwner.current = undefined;
    reloadFont();
    const character = currentFont ? resolveBitmapFontCharacter(currentFont, selectedCharacter) : '';
    const currentGlyph = currentFont?.glyphs[character];
    setRenameName(currentFont?.name ?? ''); setSelectedCharacter(character);
    setGlyphEdit(currentGlyph ? createBitmapGlyphDimensionDraft(currentGlyph) : undefined);
    setGlyphAdvance(currentGlyph ? String(currentGlyph.advance) : '');
    setGlyphLineHeight(currentFont ? String(currentFont.lineHeight) : '');
    setGlyphFocus({ x: 0, y: 0 }); setDeleteFontArmed(false); setDeleteGlyphArmed(false);
  });

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ownsFontMetadataSource('create-form', event.currentTarget) || pending.current || !active.current) return;
    const request = { name: nameRef.current.trim(), lineHeight: Number(lineHeightRef.current) };
    const error = bitmapFontCreationError(fonts, request.name, request.lineHeight);
    if (error) { setActionError(error); return; }
    pending.current = true; setBusy('create'); setActionError(undefined);
    try {
      const applied = await onCreate(request);
      if (!active.current) return;
      if (applied) close();
      else setActionError('The empty bitmap font was not created. The document was left unchanged.');
    } catch (error) {
      if (active.current) setActionError(error instanceof Error ? error.message : 'The empty bitmap font could not be created.');
    } finally { pending.current = false; if (active.current) setBusy(undefined); }
  };

  const removeFont = async () => {
    if (!font || deleteError || pending.current || !ownsSelection()) return;
    if (!deleteFontArmed) { setDeleteFontArmed(true); setActionError(undefined); return; }
    pending.current = true; setBusy('delete-font'); setActionError(undefined);
    try {
      const applied = await onDelete({ expectedFont: structuredClone(font) });
      if (!active.current) return;
      if (applied) close();
      else if (ownsSelection()) setActionError('The bitmap font was not deleted. The document was left unchanged.');
    } catch (error) {
      if (ownsSelection()) setActionError(error instanceof Error ? error.message : 'The bitmap font could not be deleted.');
    } finally { pending.current = false; if (active.current) setBusy(undefined); }
  };

  const rename = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ownsFontMetadataSource('rename-form', event.currentTarget) || !font || pending.current || !ownsSelection()) return;
    const nextName = renameNameRef.current.trim();
    const error = conflict ?? bitmapFontRenameError(font, nextName);
    if (error) { setActionError(error); return; }
    pending.current = true; setBusy('rename'); setActionError(undefined);
    try {
      const applied = await onRename({ expectedFont: structuredClone(font), name: nextName });
      if (!ownsSelection()) return;
      if (applied) acceptFont({ ...font, name: nextName });
      else setActionError('The bitmap font was not renamed. Review the current library and try again.');
    } catch (error) {
      if (ownsSelection()) setActionError(error instanceof Error ? error.message : 'The bitmap font could not be renamed.');
    } finally { pending.current = false; if (active.current) setBusy(undefined); }
  };

  const editGlyph = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ownsFontMetadataSource('glyph-form', event.currentTarget) || !font || !resolvedCharacter || pending.current || !ownsSelection()) return;
    const candidate = prepareGlyphEdit(font, resolvedCharacter, glyphEditRef.current, glyphAdvanceRef.current, glyphLineHeightRef.current, conflict);
    if (candidate.error) { setActionError(candidate.error); return; }
    if (!candidate.glyph || candidate.lineHeight === undefined) return;
    pending.current = true; setBusy('edit-glyph'); setActionError(undefined);
    try {
      const applied = await onEditGlyph({ expectedFont: structuredClone(font), character: resolvedCharacter, glyph: candidate.glyph, lineHeight: candidate.lineHeight });
      if (!ownsSelection()) return;
      if (applied) acceptFont(upsertBitmapFontGlyph(font, resolvedCharacter, candidate.glyph, candidate.lineHeight));
      else setActionError('The bitmap glyph was not changed. Review the current mapping and try again.');
    } catch (error) {
      if (ownsSelection()) setActionError(error instanceof Error ? error.message : 'The bitmap glyph could not be changed.');
    } finally { pending.current = false; if (active.current) setBusy(undefined); }
  };

  const createGlyph = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!event.currentTarget.isConnected || newGlyphFormSourceRef.current?.source !== event.currentTarget || newGlyphFormSourceRef.current?.lease !== glyphCreationLease || !font || !onCreateGlyph || pending.current || !ownsSelection()) return;
    const character = newGlyphCharacterRef.current;
    const error = conflict ?? bitmapFontCharacterError(character) ?? (Object.hasOwn(font.glyphs, character) ? 'This character is already mapped. Select its existing glyph to edit it.' : undefined);
    if (error) { setActionError(error); return; }
    pending.current = true; setBusy('create-glyph'); setActionError(undefined);
    try {
      const applied = await onCreateGlyph({ expectedFont: structuredClone(font), character });
      if (!ownsSelection()) return;
      if (applied) {
        acceptFont(upsertBitmapFontGlyph(font, character, { width: 1, advance: 1, rows: ['.'] }, font.lineHeight));
        setSelectedCharacter(character);
        setNewGlyphCharacter('');
        draftVersion.current.version++;
      } else setActionError('The blank glyph was not added. Review the current font and try again.');
    } catch (error) {
      if (ownsSelection()) setActionError(error instanceof Error ? error.message : 'The blank glyph could not be added.');
    } finally { pending.current = false; if (active.current) setBusy(undefined); }
  };

  const removeGlyph = async (button?: HTMLButtonElement) => {
    if (!font || !resolvedCharacter || sourceChanged || pending.current || !ownsSelection()) return;
    if (!deleteGlyphArmed) { setDeleteGlyphArmed(true); setActionError(undefined); return; }
    const focusCompletion = prepareGlyphDeletionFocus(resolvedCharacter, button);
    pending.current = true; setBusy('delete-glyph'); setActionError(undefined);
    try {
      const applied = await onDeleteGlyph({ expectedFont: structuredClone(font), character: resolvedCharacter });
      if (!ownsSelection()) return;
      if (applied) {
        focusCompletion?.();
        acceptFont({ ...font, glyphs: Object.fromEntries(Object.entries(font.glyphs).filter(([character]) => character !== resolvedCharacter)) });
      }
      else setActionError('The bitmap glyph was not deleted. Review the current mapping and try again.');
    } catch (error) {
      if (ownsSelection()) setActionError(error instanceof Error ? error.message : 'The bitmap glyph could not be deleted.');
    } finally { focusCompletion?.dispose(); pending.current = false; if (active.current) setBusy(undefined); }
  };

  const updateDimension = (axis: BitmapGlyphDimensionAxis, value: string) => {
    if (pending.current || !ownsSelection()) return;
    draftVersion.current.version++;
    setGlyphEdit((current) => current ? updateBitmapGlyphDimensionDraft(current, axis, value) : current);
    setActionError(undefined);
  };

  const commitDimension = (axis: BitmapGlyphDimensionAxis) => {
    const edit = glyphEditRef.current;
    if (!edit || pending.current || !ownsSelection()) return;
    draftVersion.current.version++;
    const result = commitBitmapGlyphDimensionDraft(edit, axis);
    setGlyphEdit(result.state);
    setGlyphFocus((current) => ({
      x: Math.min(current.x, result.state.glyph.width - 1),
      y: Math.min(current.y, result.state.glyph.rows.length - 1),
    }));
    setActionError(result.error);
  };

  const handleDimensionKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>, axis: BitmapGlyphDimensionAxis) => {
    if (pending.current || !ownsSelection() || event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      commitDimension(axis);
    } else if (event.key === 'Escape' && glyphEditRef.current) {
      event.preventDefault(); event.stopPropagation();
      draftVersion.current.version++;
      setGlyphEdit(cancelBitmapGlyphDimensionDraft(glyphEditRef.current, axis));
      setActionError(undefined);
    }
  };

  const toggleGlyphCell = (x: number, y: number) => {
    if (pending.current || !ownsSelection()) return;
    const edit = glyphEditRef.current;
    if (!edit || x < 0 || y < 0 || x >= edit.glyph.width || y >= edit.glyph.rows.length) return;
    draftVersion.current.version++;
    setGlyphEdit({ ...edit, glyph: toggleBitmapGlyphCell(edit.glyph, x, y) });
    setActionError(undefined);
  };

  const handleGlyphCellKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, x: number, y: number) => {
    const currentGlyphDraft = glyphEditRef.current?.glyph;
    if (!currentGlyphDraft || pending.current || !ownsSelection() || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.shiftKey || (event.ctrlKey && event.metaKey)) return;
    if ((event.ctrlKey || event.metaKey) && event.key !== 'Home' && event.key !== 'End') return;
    const action = bitmapGlyphGridKeyAction({ x, y, width: currentGlyphDraft.width, height: currentGlyphDraft.rows.length, key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey });
    if (!action) return;
    event.preventDefault(); event.stopPropagation();
    if (action.activate) {
      if (!event.repeat) toggleGlyphCell(x, y);
      return;
    }
    setGlyphFocus({ x: action.x, y: action.y });
    glyphCellFocusRegistry.current.focus(action.x, action.y);
  };

  return (
    <EditorDialog
      title="Bitmap font assets"
      description="Create, rename, inspect, edit, or remove reusable document fonts and mapped Unicode glyphs through undoable library changes."
      className="bitmap-font-library-dialog"
      onClose={close}
    >
      <div className="bitmap-font-library-body" aria-busy={Boolean(busy)}>
        {conflict && !busy && <div className="bitmap-font-library-conflict" role="alert"><p>{conflict}</p><button type="button" onClick={reload}>Reload current font</button></div>}
        <section className="bitmap-font-library-current" aria-labelledby="bitmap-font-library-current-title">
          <div>
            <strong id="bitmap-font-library-current-title">Current font</strong>
            <small>{fonts.length} of 64 document fonts</small>
          </div>
          <label className="dialog-field">
            <span>Selected font asset</span>
            <select ref={bindBitmapFontChoice} aria-label="Selected bitmap font asset" value={resolvedFontId} disabled={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('font-choice', event.currentTarget)) return; changeSelected(() => {
              const next = event.currentTarget.value;
              if (next === resolvedFontId || !fonts.some((entry) => entry.id === next)) return;
              selectionOwner.current = undefined; onSelectedFontChange(next);
            }); }}>
              {fonts.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </label>
          {font && <div className="bitmap-font-library-summary">
            <strong>{font.name}</strong>
            <small>{Object.keys(font.glyphs).length} glyphs · {font.lineHeight}px line height</small>
          </div>}
          {font && <form key={JSON.stringify([font.id, 'rename-font'])} className="bitmap-font-rename-form" ref={bindFontMetadataSource('rename-form')} onSubmit={(event) => void rename(event)}>
            <label className="dialog-field"><span>Font name</span><input ref={bindFontMetadataSource('rename-name')} aria-label="Rename selected bitmap font" maxLength={200} value={renameName} readOnly={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('rename-name', event.currentTarget)) return; changeSelected(() => setRenameName(event.currentTarget.value)); }} /></label>
            <button type="submit" className="secondary-modal-button" aria-disabled={Boolean(renameError) || Boolean(busy)}>{busy === 'rename' ? 'Renaming…' : 'Apply font name'}</button>
          </form>}
          <p>Deleting this asset does not change text already painted into cels; those pixels are rasterized and have no live font reference.</p>
          <button key={JSON.stringify([font?.id, 'delete-font'])} type="button" className="bitmap-font-delete-button" aria-disabled={Boolean(deleteError) || Boolean(busy)} onClick={() => void removeFont()}>
            {busy === 'delete-font' ? 'Deleting…' : deleteFontArmed ? `Confirm delete ${font?.name ?? 'font'}` : 'Delete selected font'}
          </button>
          {deleteFontArmed && !deleteError && <p className="bitmap-font-delete-confirmation" role="alert">Undo restores the exact prior font library. Existing cel pixels remain unchanged.</p>}
          {deleteError && <p className="bitmap-font-library-guidance">{deleteError}</p>}
        </section>

        <form className="bitmap-font-create-form" ref={bindFontMetadataSource('create-form')} onSubmit={(event) => void create(event)}>
          <div className="bitmap-font-create-heading">
            <strong>Create empty font</strong>
            <small>No bundled glyphs are copied. Map characters with Glyph or Glyph sheet afterward.</small>
          </div>
          <div className="bitmap-font-create-fields">
            <label className="dialog-field"><span>Font name</span><input ref={bindFontMetadataSource('new-name')} aria-label="New bitmap font name" maxLength={200} value={name} readOnly={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('new-name', event.currentTarget)) return; change(() => setName(event.currentTarget.value)); }} /></label>
            <label className="dialog-field"><span>Line height</span><input ref={bindFontMetadataSource('new-line-height')} aria-label="New bitmap font line height" type="number" min={1} max={128} value={lineHeight} readOnly={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('new-line-height', event.currentTarget)) return; change(() => setLineHeight(event.currentTarget.value)); }} /></label>
          </div>
          {createError && <p className="entry-dialog-error" role="alert">{createError}</p>}
          <button type="submit" className="primary-modal-button" aria-disabled={Boolean(createError) || Boolean(busy)}>{busy === 'create' ? 'Creating…' : 'Create empty font'}</button>
        </form>

        <section key={font?.id} className="bitmap-font-glyph-editor" aria-labelledby="bitmap-font-glyph-editor-title">
          <div className="bitmap-font-glyph-heading">
            <div><strong id="bitmap-font-glyph-editor-title">Mapped glyph editor</strong><small>Choose one existing Unicode mapping. Ink cells are dark; clear cells are light.</small></div>
            {font && <span>{characters.length} mapped</span>}
          </div>
          {font && onCreateGlyph && <form key={JSON.stringify([font.id, 'create-glyph'])} className="bitmap-font-create-glyph-form" ref={(source) => { if (source) newGlyphFormSourceRef.current = { source, lease: glyphCreationLease }; else if (newGlyphFormSourceRef.current?.lease === glyphCreationLease) newGlyphFormSourceRef.current = undefined; }} onSubmit={(event) => void createGlyph(event)}>
            <div className="bitmap-font-rename-form">
              <label className="dialog-field"><span>New character</span><input ref={(source) => { if (source) newGlyphCharacterSourceRef.current = { source, lease: glyphCreationLease }; else if (newGlyphCharacterSourceRef.current?.lease === glyphCreationLease) newGlyphCharacterSourceRef.current = undefined; }} aria-label="New bitmap glyph character" type="text" maxLength={2} value={newGlyphCharacter} readOnly={Boolean(busy)} onChange={(event) => { if (!event.currentTarget.isConnected || newGlyphCharacterSourceRef.current?.source !== event.currentTarget || newGlyphCharacterSourceRef.current?.lease !== glyphCreationLease) return; changeSelected(() => setNewGlyphCharacter(event.currentTarget.value)); }} /></label>
              <button type="submit" className="secondary-modal-button" aria-disabled={Boolean(busy) || Boolean(newGlyphError)}>{busy === 'create-glyph' ? 'Adding…' : 'Add blank glyph'}</button>
            </div>
            <p className="bitmap-font-library-guidance">Starts with one clear cell and advance 1. Edit its size, metrics and ink below.</p>
            {newGlyphCharacter && newGlyphError && <p className="entry-dialog-error" role="alert">{newGlyphError}</p>}
          </form>}
          {!font || !characters.length || !glyph || !glyphDraft ? <div className="bitmap-font-empty-glyphs"><strong>This font has no mapped glyphs.</strong><span>Use Glyph or Glyph sheet on a sprite selection to add the first mapping.</span></div> : <>
            <label className="dialog-field bitmap-font-character-field"><span>Mapped character</span><select ref={bindFontMetadataSource('glyph-choice')} aria-label="Selected mapped Unicode character" value={resolvedCharacter} disabled={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('glyph-choice', event.currentTarget)) return; changeSelected(() => {
              const next = event.currentTarget.value;
              if (next === resolvedCharacter || !font || !Object.hasOwn(font.glyphs, next)) return;
              selectionOwner.current = undefined; setSelectedCharacter(next);
            }); }}>{characters.map((character) => <option key={character} value={character}>{characterLabel(character)}</option>)}</select></label>
            <form key={resolvedCharacter} className="bitmap-font-glyph-form" ref={bindFontMetadataSource('glyph-form')} onSubmit={(event) => void editGlyph(event)}>
              <div className="bitmap-font-glyph-metrics">
                <label><span>Width</span><input ref={bindFontMetadataSource('glyph-width')} aria-label="Bitmap glyph width" type="number" min={1} max={64} value={glyphWidth} readOnly={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('glyph-width', event.currentTarget)) return; updateDimension('width', event.currentTarget.value); }} onBlur={(event) => { if (!ownsFontMetadataSource('glyph-width', event.currentTarget)) return; commitDimension('width'); }} onKeyDown={(event) => { if (!ownsFontMetadataSource('glyph-width', event.currentTarget)) return; handleDimensionKeyDown(event, 'width'); }} /></label>
                <label><span>Height</span><input ref={bindFontMetadataSource('glyph-height')} aria-label="Bitmap glyph height" type="number" min={1} max={64} value={glyphHeight} readOnly={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('glyph-height', event.currentTarget)) return; updateDimension('height', event.currentTarget.value); }} onBlur={(event) => { if (!ownsFontMetadataSource('glyph-height', event.currentTarget)) return; commitDimension('height'); }} onKeyDown={(event) => { if (!ownsFontMetadataSource('glyph-height', event.currentTarget)) return; handleDimensionKeyDown(event, 'height'); }} /></label>
                <label><span>Advance</span><input ref={bindFontMetadataSource('glyph-advance')} aria-label="Bitmap glyph advance" type="number" min={1} max={128} value={glyphAdvance} readOnly={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('glyph-advance', event.currentTarget)) return; changeSelected(() => setGlyphAdvance(event.currentTarget.value)); }} /></label>
                <label><span>Line height</span><input ref={bindFontMetadataSource('glyph-line-height')} aria-label="Bitmap font line height" type="number" min={1} max={128} value={glyphLineHeight} readOnly={Boolean(busy)} onChange={(event) => { if (!ownsFontMetadataSource('glyph-line-height', event.currentTarget)) return; changeSelected(() => setGlyphLineHeight(event.currentTarget.value)); }} /></label>
              </div>
              <p className="bitmap-font-glyph-resize-note">Press Enter or leave a width or height field to resize from the top-left; Escape cancels that draft. Expansion adds clear cells; shrinking clips right or bottom cells.</p>
              <div className="bitmap-font-glyph-grid-scroll">
                <div className="bitmap-font-glyph-grid" role="grid" aria-label={`Monochrome bitmap for ${characterLabel(resolvedCharacter)}`} aria-describedby="bitmap-font-glyph-grid-help" aria-rowcount={glyphDraft.rows.length} aria-colcount={glyphDraft.width} style={{ gridTemplateColumns: `repeat(${glyphDraft.width}, var(--ui-hit-secondary))` }}>
                  {glyphDraft.rows.map((row, y) => <div key={y} className="bitmap-font-glyph-row" role="row" aria-rowindex={y + 1}>{[...row].map((cell, x) => <button
                    key={`${x}:${y}`}
                    type="button"
                    role="gridcell"
                    aria-colindex={x + 1}
                    className={cell === '#' ? 'is-ink' : ''}
                    aria-label={`Row ${y + 1}, column ${x + 1}: ${cell === '#' ? 'ink' : 'clear'}`}
                    aria-pressed={cell === '#'}
                    aria-disabled={Boolean(busy)}
                    tabIndex={glyphFocus.x === x && glyphFocus.y === y ? 0 : -1}
                    ref={glyphCellFocusRegistry.current.refFor(x, y)}
                    onFocus={() => { if (ownsSelection() && !pending.current) setGlyphFocus({ x, y }); }}
                    onKeyDown={(event) => handleGlyphCellKeyDown(event, x, y)}
                    onClick={() => toggleGlyphCell(x, y)}
                  />)}</div>)}
                </div>
              </div>
              <p id="bitmap-font-glyph-grid-help" className="bitmap-font-glyph-resize-note">Tab enters the grid once. Arrow keys move by cell, Home and End move within a row, Control or Command with Home or End moves to a grid corner, and Space or Enter toggles the focused cell.</p>
              {glyphCandidate.error && <p className="bitmap-font-library-guidance">{glyphCandidate.error}</p>}
              <div className="bitmap-font-glyph-actions">
                <button type="submit" className="primary-modal-button" aria-disabled={Boolean(glyphCandidate.error) || Boolean(busy)}>{busy === 'edit-glyph' ? 'Applying…' : 'Apply glyph changes'}</button>
                <button type="button" className="bitmap-font-delete-button" aria-disabled={Boolean(busy) || sourceChanged} onClick={(event) => void removeGlyph(event.currentTarget)}>{busy === 'delete-glyph' ? 'Deleting…' : deleteGlyphArmed ? `Confirm delete ${characterLabel(resolvedCharacter)}` : 'Delete glyph mapping'}</button>
              </div>
              {deleteGlyphArmed && <p className="bitmap-font-delete-confirmation" role="alert">This font may remain empty. Already-rasterized cel pixels are not changed.</p>}
            </form>
          </>}
        </section>
        {actionError && <p className="entry-dialog-error bitmap-font-library-action-error" role="alert">{actionError}</p>}
      </div>
      <footer className="modal-footer"><button type="button" className="secondary-modal-button" onClick={close}>Close</button></footer>
    </EditorDialog>
  );
}
