import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEventHandler, type KeyboardEvent, type MouseEvent } from "react";
import type { PaletteEntry } from "@aidraw/core";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";

import type { PaletteImportMode } from "../../common/palette-interchange";
import { paletteSelectionIndex } from "../../common/palette-selection-index";
import { paletteNavigationIndex } from "../palette-navigation";
import { paletteAlphaByte } from "../../common/palette-color";
import type { FieldCommit } from "../use-confirmed-field-draft";
import { PaletteAlphaInput } from "./PaletteAlphaInput";

export const PALETTE_USAGE_REVIEW_LIMIT = 10_000;

export interface PaletteControlsProps {
  palette: readonly PaletteEntry[];
  selectedIndex: number;
  importMode: PaletteImportMode;
  filePending?: boolean;
  actionPending?: boolean;
  replacementIndex: number;
  selectedUsage: number;
  hasCustomOverride: boolean;
  onImportModeChange: (mode: PaletteImportMode) => void;
  onImport: () => void;
  onExportJson: () => void;
  onExportGpl: () => void;
  onSelect: (index: number, color: string) => void;
  onColorChange: (color: string) => void;
  onAlphaChange?: FieldCommit<number>;
  onPrevious: () => void;
  onNext: () => void;
  onMoveEarlier: () => void;
  onMoveLater: () => void;
  onAdd: () => void;
  onDeleteUnused: () => void;
  onReplacementChange: (index: number) => void;
  onReplaceAndDelete: () => void;
}

function paletteEntryIdentity(entry: PaletteEntry, index: number): string {
  return `Index ${index} · ${entry.name} · ${entry.color} · ID ${entry.id}`;
}

function directDeleteReason(
  selectedIndex: number,
  paletteLength: number,
  selectedUsage: number,
  hasCustomOverride: boolean,
): string {
  if (selectedIndex === 0) return "Transparent index 0 cannot be deleted";
  if (selectedUsage > 0) return `Replace this color first; it is used ${selectedUsage >= PALETTE_USAGE_REVIEW_LIMIT ? `${PALETTE_USAGE_REVIEW_LIMIT}+` : selectedUsage} times`;
  if (hasCustomOverride) return "Clear this color's frame-specific overrides before deleting it";
  if (paletteLength <= 1) return "The palette must retain one entry";
  return "Delete selected unused palette color";
}

export function PaletteSwatch({
  entry,
  index,
  selected,
  onSelect,
  tabIndex,
  onKeyDown,
}: {
  entry: PaletteEntry;
  index: number;
  selected: boolean;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
  tabIndex?: number;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
}) {
  const transparency = index === 0 ? ", protected transparent" : "";
  const selection = selected ? "selected" : "not selected";
  return (
    <button
      type="button"
      data-palette-index={index}
      tabIndex={tabIndex}
      className={`palette-swatch${index === 0 ? " is-transparent" : ""}${selected ? " is-active" : ""}`}
      style={{ "--swatch": entry.color } as CSSProperties}
      title={`${paletteEntryIdentity(entry, index)} · ${selection}`}
      aria-label={`Palette index ${index}, ${entry.name}, ${entry.color}${transparency}, ${selection}`}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      {selected && <span className="palette-swatch-selection" aria-hidden="true"><Check /></span>}
      <span className="palette-swatch-index" aria-hidden="true">{index}</span>
    </button>
  );
}

export function PaletteControls({
  palette,
  selectedIndex: storedIndex,
  importMode,
  filePending = false,
  actionPending = false,
  replacementIndex,
  selectedUsage,
  hasCustomOverride,
  onImportModeChange,
  onImport,
  onExportJson,
  onExportGpl,
  onSelect,
  onColorChange,
  onAlphaChange,
  onPrevious,
  onNext,
  onMoveEarlier,
  onMoveLater,
  onAdd,
  onDeleteUnused,
  onReplacementChange,
  onReplaceAndDelete,
}: PaletteControlsProps) {
  const selectedIndex = paletteSelectionIndex(storedIndex, palette.length);
  const active = useRef(true);
  const navigation = useRef({ palette, onSelect, selectedIndex, length: palette.length, onPrevious, onNext, onMoveEarlier, onMoveLater, onAdd, onDeleteUnused, onReplaceAndDelete, onReplacementChange, onColorChange, onImport, filePending, selectedUsage, hasCustomOverride, actionPending });
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useLayoutEffect(() => { navigation.current = { palette, onSelect, selectedIndex, length: palette.length, onPrevious, onNext, onMoveEarlier, onMoveLater, onAdd, onDeleteUnused, onReplaceAndDelete, onReplacementChange, onColorChange, onImport, filePending, selectedUsage, hasCustomOverride, actionPending }; }, [palette, onSelect, selectedIndex, palette.length, onPrevious, onNext, onMoveEarlier, onMoveLater, onAdd, onDeleteUnused, onReplaceAndDelete, onReplacementChange, onColorChange, onImport, filePending, selectedUsage, hasCustomOverride, actionPending]);
  const navigate = (direction: -1 | 1) => {
    const current = navigation.current;
    if (!active.current || (direction === -1 ? current.selectedIndex <= 1 : current.selectedIndex >= current.length - 1)) return;
    if (direction === -1) current.onPrevious(); else current.onNext();
  };
  const move = (direction: -1 | 1) => {
    const current = navigation.current;
    if (!active.current || current.actionPending || current.selectedIndex <= 0 || (direction === -1 ? current.selectedIndex <= 1 : current.selectedIndex >= current.length - 1)) return;
    if (direction === -1) current.onMoveEarlier(); else current.onMoveLater();
  };
  const add = (event?: MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    const current = navigation.current;
    if (!active.current || current.actionPending || current.length === 0 || current.length >= 256) return;
    current.onAdd();
  };
  const removeUnused = (event?: MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    const current = navigation.current;
    if (!active.current || current.actionPending || current.selectedIndex === 0 || current.length <= 1 || current.selectedUsage > 0 || current.hasCustomOverride) return;
    current.onDeleteUnused();
  };
  const replaceAndDelete = (event?: MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    const current = navigation.current;
    if (!active.current || current.actionPending || current.selectedIndex <= 0 || current.length <= 1) return;
    current.onReplaceAndDelete();
  };
  const chooseReplacement = (value: number) => {
    const current = navigation.current;
    if (!active.current || current.actionPending || current.selectedIndex <= 0 || current.length <= 1 || !Number.isInteger(value) || value < 0 || value >= current.length || value === current.selectedIndex) return;
    current.onReplacementChange(value);
  };
  const importCurrentPalette = (event?: MouseEvent<HTMLButtonElement>) => {
    if (event?.defaultPrevented) return;
    const current = navigation.current;
    if (!active.current || current.actionPending || current.filePending) return;
    current.onImport();
  };
  const changeColor = (source: HTMLInputElement, color: string) => {
    const current = navigation.current;
    if (!active.current || !source?.isConnected || colorRef.current !== source || current.actionPending || current.length === 0 || current.selectedIndex < 0 || current.selectedIndex >= current.length) return;
    current.onColorChange(color);
  };
  const gridRef = useRef<HTMLDivElement>(null);
  const focusedPaletteControl = useRef<HTMLElement | null>(null);
  const colorRef = useRef<HTMLInputElement>(null);
  const remapRef = useRef<HTMLButtonElement>(null);
  const isCurrentBlurSource = () => active.current && navigation.current.palette === palette
    && navigation.current.selectedIndex === selectedIndex && navigation.current.onSelect === onSelect;
  const rememberFocus = (source: HTMLElement, registered: boolean) => {
    if (active.current && registered && source?.isConnected && source.ownerDocument.hasFocus() && document.activeElement === source) focusedPaletteControl.current = source;
  };
  useLayoutEffect(() => {
    if (!focusedPaletteControl.current || focusedPaletteControl.current.isConnected) return;
    focusedPaletteControl.current = null;
    if (!active.current || !document.hasFocus() || document.activeElement !== document.body) return;
    const target = gridRef.current?.querySelector<HTMLButtonElement>('.palette-swatch[tabindex="0"]');
    if (target?.isConnected) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [palette, selectedIndex]);
  const selected = palette[selectedIndex] ?? palette[0];
  if (!selected) return null;
  const effectiveReplacementIndex = replacementIndex === selectedIndex || replacementIndex >= palette.length
    ? 0
    : replacementIndex;
  const replacement = palette[effectiveReplacementIndex] ?? palette[0];
  const deleteReason = directDeleteReason(selectedIndex, palette.length, selectedUsage, hasCustomOverride);
  const deleteDisabled = selectedIndex === 0 || selectedUsage > 0 || hasCustomOverride || palette.length <= 1;
  const usageMeaning = selectedUsage >= PALETTE_USAGE_REVIEW_LIMIT
    ? `${PALETTE_USAGE_REVIEW_LIMIT.toLocaleString("en-US")}+ indexed cel or reusable-stamp cells (bounded scan stopped at the limit).`
    : selectedUsage === 0
      ? "No indexed cel or reusable-stamp cell uses this source slot."
      : `${selectedUsage.toLocaleString("en-US")} indexed cel or reusable-stamp ${selectedUsage === 1 ? "cell uses" : "cells use"} this source slot.`;
  const overrideMeaning = hasCustomOverride
    ? "A frame-specific palette override has a custom value in this source slot; replacement normalizes it before removal."
    : "No frame-specific palette override has a custom value in this source slot.";

  const paletteSourceButtons = (source: HTMLButtonElement, index: number, entryId: string | undefined) => {
    const grid = source.closest(".palette-grid");
    const buttons = Array.from(grid?.querySelectorAll<HTMLButtonElement>("button[data-palette-index]") ?? []);
    const current = navigation.current;
    if (!active.current || !source.isConnected || grid !== gridRef.current || buttons[index] !== source || current.palette[index]?.id !== entryId) return;
    return buttons;
  };
  const choosePaletteColor = (source: HTMLButtonElement, index: number, entryId: string) => {
    if (!paletteSourceButtons(source, index, entryId)) return;
    const current = navigation.current;
    current.onSelect(index, current.palette[index].color);
  };
  const onPaletteKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!active.current || navigation.current.palette[index]?.id !== palette[index]?.id) return;
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const buttons = paletteSourceButtons(event.currentTarget, index, palette[index]?.id);
    if (!buttons) return;
    if (!event.currentTarget.ownerDocument.hasFocus() || event.currentTarget.ownerDocument.activeElement !== event.currentTarget) return;
    const current = navigation.current;
    const nextRow = buttons.findIndex((button) => button.offsetTop !== buttons[0].offsetTop);
    const columns = nextRow > 0 ? nextRow : buttons.length;
    const next = paletteNavigationIndex(event.key, index, current.palette.length, columns);
    if (next === undefined || !buttons[next]) return;
    event.preventDefault();
    event.stopPropagation();
    if (next === index) return;
    current.onSelect(next, current.palette[next].color);
    buttons[next].focus({ preventScroll: true });
    buttons[next].scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  return (
    <>
      <div ref={gridRef} className="palette-grid" role="group" aria-label="Indexed palette colors" aria-description="Use arrow keys to choose a color. Home and End choose the first and last colors."
        onFocus={(event) => { if (!isCurrentBlurSource()) return; rememberFocus(event.target, Array.from(gridRef.current?.querySelectorAll<HTMLElement>('button[data-palette-index]') ?? []).includes(event.target)); }}
        onBlur={(event) => { if (!isCurrentBlurSource()) return; if (focusedPaletteControl.current === event.target && (event.target as HTMLElement).isConnected) focusedPaletteControl.current = null; }}>
        {palette.map((entry, entryIndex) => (
          <PaletteSwatch
            key={entry.id}
            entry={entry}
            index={entryIndex}
            selected={entryIndex === selectedIndex}
            tabIndex={entryIndex === selectedIndex ? 0 : -1}
            onSelect={(event) => { if (!active.current || navigation.current.palette[entryIndex]?.id !== entry.id) return; if (!event.defaultPrevented) choosePaletteColor(event.currentTarget, entryIndex, entry.id); }}
            onKeyDown={(event) => onPaletteKeyDown(event, entryIndex)}
          />
        ))}
      </div>

      <div className="palette-editor-row">
        <label className="palette-color-field">
          <span>Selected color</span>
          <input
            key={JSON.stringify([selected.id, selectedIndex])}
            ref={colorRef}
            onFocus={(event) => { if (!isCurrentBlurSource()) return; rememberFocus(event.currentTarget, colorRef.current === event.currentTarget); }}
            onBlur={(event) => { if (!isCurrentBlurSource()) return; if (focusedPaletteControl.current === event.currentTarget && event.currentTarget.isConnected) focusedPaletteControl.current = null; }}
            aria-label={`Edit selected palette color for index ${selectedIndex}, ${selected.name}`}
            type="color"
            title="Change RGB; existing opacity is preserved"
            value={selected.color.slice(0, 7)}
            aria-disabled={actionPending}
            onChange={(event) => changeColor(event.currentTarget, event.target.value)}
          />
        </label>
        {onAlphaChange && <label className="palette-alpha-field">
          <span>Alpha (0–255)</span>
          <PaletteAlphaInput
            key={JSON.stringify([selected.id, selectedIndex])}
            label={`Edit selected palette alpha for index ${selectedIndex}, ${selected.name}`}
            title={selectedIndex === 0 ? "Transparent index 0 always has alpha 0" : "Alpha from 0 (transparent) to 255 (opaque)"}
            value={paletteAlphaByte(selected.color, selectedIndex)}
            disabled={selectedIndex === 0}
            pending={actionPending}
            onCommit={(alpha) => {
              const current = navigation.current;
              if (!active.current || current.actionPending || selectedIndex === 0 || current.selectedIndex !== selectedIndex || current.palette[selectedIndex]?.id !== selected.id) return false;
              return onAlphaChange(alpha);
            }}
            onFocusSource={(source) => { if (!isCurrentBlurSource()) return; rememberFocus(source, true); }}
            onBlurSource={(source) => { if (!isCurrentBlurSource()) return; if (focusedPaletteControl.current === source && source.isConnected) focusedPaletteControl.current = null; }}
          />
        </label>}
        <div className="palette-selected-identity" aria-label={`Selected palette entry: ${paletteEntryIdentity(selected, selectedIndex)}`}>
          <strong>{selected.name}</strong>
          <small>{paletteEntryIdentity(selected, selectedIndex)}</small>
        </div>
        <div className="palette-selected-actions" role="group" aria-label={`Actions for palette index ${selectedIndex}`} aria-busy={actionPending}>
          <button type="button" aria-label="Select previous palette color" title="Select previous palette color" aria-disabled={selectedIndex <= 1} onClick={(event?: MouseEvent<HTMLButtonElement>) => { if (!event?.defaultPrevented) navigate(-1); }}><ChevronLeft /><span>Previous</span></button>
          <button type="button" aria-label="Select next palette color" title="Select next palette color" aria-disabled={selectedIndex >= palette.length - 1} onClick={(event?: MouseEvent<HTMLButtonElement>) => { if (!event?.defaultPrevented) navigate(1); }}><ChevronRight /><span>Next</span></button>
          <button type="button" aria-label="Move selected palette color one slot earlier" title="Move selected palette color one slot earlier" aria-disabled={actionPending || selectedIndex <= 1} onClick={(event?: MouseEvent<HTMLButtonElement>) => { if (!event?.defaultPrevented) move(-1); }}><ArrowUp /><span>Earlier</span></button>
          <button type="button" aria-label="Move selected palette color one slot later" title="Move selected palette color one slot later" aria-disabled={actionPending || selectedIndex <= 0 || selectedIndex >= palette.length - 1} onClick={(event?: MouseEvent<HTMLButtonElement>) => { if (!event?.defaultPrevented) move(1); }}><ArrowDown /><span>Later</span></button>
          <button type="button" aria-label={palette.length >= 256 ? "Add palette color unavailable; palette has reached the 256-entry limit" : "Add palette color"} title={palette.length >= 256 ? "Palette has reached the 256-entry limit" : "Add palette color"} aria-disabled={actionPending || palette.length >= 256} onClick={add}><Plus /><span>Add</span></button>
          <button type="button" aria-label={deleteReason} title={deleteReason} aria-disabled={actionPending || deleteDisabled} onClick={removeUnused}><Trash2 /><span>Delete</span></button>
        </div>
      </div>

      <details className="studio-section">
        <summary>Import or export palette</summary>
      <div className="palette-file-actions" role="group" aria-label="Palette file actions" aria-busy={filePending}>
        <label className="palette-import-mode">
          <span>Import behavior</span>
          <select
            aria-label="Palette import behavior"
            value={importMode}
            disabled={filePending}
            onChange={(event) => onImportModeChange(event.target.value as PaletteImportMode)}
            title="How imported palette colors affect existing indexed artwork"
          >
            <option value="replace-slots">Replace colors by index</option>
            <option value="append-unique">Append unique colors</option>
          </select>
        </label>
        <button type="button" aria-disabled={filePending || actionPending} onClick={importCurrentPalette} title="Import AIDraw JSON or GIMP GPL palette" aria-label="Import AIDraw JSON or GIMP GPL palette"><Upload /><span>Import</span></button>
        <button type="button" aria-disabled={filePending} onClick={(event?: MouseEvent<HTMLButtonElement>) => { if (!event?.defaultPrevented) onExportJson(); }} title="Export portable AIDraw palette JSON; preserves RGB and alpha" aria-label="Export portable AIDraw palette JSON" aria-description="Preserves RGB and alpha for every palette entry."><Download /><span>JSON</span></button>
        <button type="button" aria-disabled={filePending} onClick={(event?: MouseEvent<HTMLButtonElement>) => { if (!event?.defaultPrevented) onExportGpl(); }} title="Export GIMP palette; RGB only, transparent index 0 is omitted" aria-label="Export GIMP GPL palette; transparent index 0 is omitted" aria-description="Exports RGB only; nonzero slots become opaque. Transparent index 0 is omitted."><Download /><span>GPL</span></button>
        <small className="palette-export-note">JSON keeps RGB and alpha. GPL stores RGB only and omits transparent index 0.</small>
      </div>

      </details>
      {selectedIndex > 0 && palette.length > 1 && replacement && (
        <details className="studio-section"><summary>Replace and delete a color</summary>
        <section className="palette-remap-row" aria-label={`Replace and delete palette index ${selectedIndex}`}>
          <div className="palette-remap-heading">
            <strong>Replace &amp; delete</strong>
            <small>One atomic indexed-palette change</small>
          </div>
          <dl className="palette-remap-facts">
            <div><dt>Selected source</dt><dd>{paletteEntryIdentity(selected, selectedIndex)}</dd></div>
            <div><dt>Indexed usage</dt><dd>{usageMeaning}</dd></div>
            <div><dt>Frame overrides</dt><dd>{overrideMeaning}</dd></div>
          </dl>
          <p className="palette-remap-explanation">This remaps the selected source across every indexed cel and reusable stamp, normalizes frame-specific overrides, repairs named cycles, and then removes only that palette slot.</p>
          <label className="palette-remap-target">
            <span>Replacement target</span>
            <select
              aria-label={`Replacement palette color for source index ${selectedIndex}`}
              value={effectiveReplacementIndex}
              aria-disabled={actionPending}
              onChange={(event) => chooseReplacement(Number(event.target.value))}
            >
              {palette.map((entry, entryIndex) => entryIndex === selectedIndex ? null : (
                <option key={entry.id} value={entryIndex}>{paletteEntryIdentity(entry, entryIndex)}</option>
              ))}
            </select>
          </label>
          <div className="palette-remap-selected-target" aria-live="polite">
            <span>Will replace with</span>
            <strong>{paletteEntryIdentity(replacement, effectiveReplacementIndex)}</strong>
          </div>
          <button
            type="button"
            className="palette-remap-apply"
            ref={remapRef}
            aria-label={`Replace palette index ${selectedIndex} with index ${effectiveReplacementIndex} and delete the source`}
            aria-disabled={actionPending}
            onFocus={(event) => { if (!isCurrentBlurSource()) return; rememberFocus(event.currentTarget, remapRef.current === event.currentTarget); }}
            onBlur={(event) => { if (!isCurrentBlurSource()) return; if (focusedPaletteControl.current === event.currentTarget && event.currentTarget.isConnected) focusedPaletteControl.current = null; }}
            onClick={replaceAndDelete}
          >
            <Trash2 />
            <span>Replace &amp; delete</span>
          </button>
        </section></details>
      )}
    </>
  );
}
