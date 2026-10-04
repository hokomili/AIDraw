import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import {
  MAX_ORDERED_DITHER_PRESETS,
  MAX_ORDERED_DITHER_PRESET_NAME_LENGTH,
  orderedDitherConfigurationsEqual,
  orderedDitherPresetNameError,
  type OrderedDitherPreferences,
} from '../../common/ordered-dither-preferences';
import { EditorDialog } from './EditorDialog';

interface DitherPresetDialogProps {
  preferences: OrderedDitherPreferences;
  onSave(name: string): boolean;
  onApply(presetId: string): void;
  onDelete(presetId: string): void;
  onClose(): void;
}

interface DitherDeletionFocus {
  button: HTMLButtonElement;
  list: Element;
  index: number;
  after: OrderedDitherPreferences;
  returned: boolean;
  retire(): void;
}

interface OrderedDitherPhaseInputProps {
  axis: 'X' | 'Y';
  draft: string;
  onDraftChange(value: string): void;
  onCommit(): void;
  onCancel(): void;
}

/** A text-backed field so blank/sign-only and unfinished multi-digit drafts survive until commit. */
export function OrderedDitherPhaseInput({ axis, draft, onDraftChange, onCommit, onCancel }: OrderedDitherPhaseInputProps) {
  const phaseSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const phaseLease = {};
  const bindPhaseSource = (source: HTMLInputElement | null) => { if (source) phaseSourceRef.current = { source, lease: phaseLease }; else if (phaseSourceRef.current?.lease === phaseLease) phaseSourceRef.current = undefined; };
  const ownsPhaseSource = (source: HTMLInputElement) => source.isConnected && phaseSourceRef.current?.source === source && phaseSourceRef.current?.lease === phaseLease;
  return (
    <label className="compact-field">
      <span>Phase {axis}</span>
      <input
        ref={bindPhaseSource}
        aria-label={`Ordered dither matrix-local phase ${axis}`}
        type="text"
        inputMode="numeric"
        pattern="[+-]?[0-9]*"
        value={draft}
        title="Enter a signed whole-cell value; press Enter or leave the field to normalize and apply."
        onChange={(event) => { if (!ownsPhaseSource(event.currentTarget)) return; onDraftChange(event.currentTarget.value); }}
        onBlur={(event) => { if (!ownsPhaseSource(event.currentTarget)) return; onCommit(); }}
        onKeyDown={(event) => {
          if (!ownsPhaseSource(event.currentTarget)) return;
          if (event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
          if (event.key === 'Enter') {
            event.preventDefault(); event.stopPropagation();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation();
            onCancel();
          }
        }}
      />
    </label>
  );
}

export function DitherPresetDialog({ preferences, onSave, onApply, onDelete, onClose }: DitherPresetDialogProps) {
  const [name, setName, nameRef] = usePointerState('');
  const alive = useRef(true);
  const currentPreferences = useRef(preferences);
  const nameInput = useRef<HTMLInputElement>(null);
  const presetNameSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const presetNameLease = {};
  const bindPresetNameSource = (source: HTMLInputElement | null) => {
    const ownsDestination = presetNameSourceRef.current?.lease === presetNameLease;
    if (source) presetNameSourceRef.current = { source, lease: presetNameLease }; else if (ownsDestination) presetNameSourceRef.current = undefined;
    if (source || ownsDestination) nameInput.current = source;
  };
  const ownsPresetNameSource = (source: HTMLInputElement) => source.isConnected && presetNameSourceRef.current?.source === source && presetNameSourceRef.current?.lease === presetNameLease;
  const deletionFocus = useRef<DitherDeletionFocus | undefined>(undefined);
  const [deletionVersion, setDeletionVersion] = useState(0);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; deletionFocus.current?.retire(); }; }, []);
  useLayoutEffect(() => { currentPreferences.current = preferences; }, [preferences]);
  useLayoutEffect(() => {
    const pending = deletionFocus.current;
    if (!pending) return;
    pending.retire();
    const dom = pending.button.ownerDocument, after = pending.after;
    if (!alive.current || pending.button.isConnected || !pending.list.isConnected || dom.activeElement !== dom.body
      || preferences.activePresetId !== after.activePresetId || !orderedDitherConfigurationsEqual(preferences.current, after.current)
      || preferences.presets.length !== after.presets.length || !preferences.presets.every((preset, index) => {
        const expected = after.presets[index];
        return preset.id === expected.id && preset.name === expected.name && orderedDitherConfigurationsEqual(preset, expected);
      })) return;
    const buttons = pending.list.querySelectorAll<HTMLButtonElement>('.delete-dither-preset');
    if (buttons.length !== after.presets.length) return;
    const target = buttons.length ? buttons[Math.min(pending.index, buttons.length - 1)] : nameInput.current;
    if (target?.isConnected && !target.disabled) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }, [preferences, deletionVersion]);
  const close = () => { if (alive.current) { alive.current = false; deletionFocus.current?.retire(); onClose(); } };
  const nameError = orderedDitherPresetNameError(name);
  const active = preferences.activePresetId === null
    ? undefined
    : preferences.presets.find((preset) => preset.id === preferences.activePresetId);
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!alive.current || currentPreferences.current.presets.length >= MAX_ORDERED_DITHER_PRESETS) return;
    const currentName = nameRef.current.trim();
    if (!orderedDitherPresetNameError(currentName) && onSave(currentName) && alive.current) setName('');
  };
  const apply = (presetId: string) => {
    const current = currentPreferences.current;
    if (!alive.current || current.activePresetId === presetId || !current.presets.some((preset) => preset.id === presetId)) return;
    onApply(presetId);
  };
  const remove = (presetId: string, button: HTMLButtonElement) => {
    const current = currentPreferences.current, index = current.presets.findIndex((preset) => preset.id === presetId);
    if (!alive.current || index < 0) return;
    deletionFocus.current?.retire();
    const list = button?.closest('.dither-preset-list'), dom = button?.ownerDocument;
    if (button?.isConnected && list?.isConnected && dom?.activeElement === button) {
      const retire = () => {
        if (deletionFocus.current === pending) deletionFocus.current = undefined;
        button.removeEventListener('blur', onBlur); dom.removeEventListener('focusin', onFocus); dom.removeEventListener('pointerdown', onPointer); dom.defaultView?.removeEventListener('blur', retire);
      };
      // React can blur a still-connected button while removing its row after the callback returns.
      const onBlur = (event: FocusEvent) => { if (!pending.returned || event.relatedTarget) retire(); };
      const onFocus = (event: FocusEvent) => { if (event.target !== button && event.target !== dom.body) retire(); };
      const onPointer = (event: PointerEvent) => { if (!button.contains(event.target as Node)) retire(); };
      const pending: DitherDeletionFocus = { button, list, index, returned: false, after: { current: current.current, presets: current.presets.filter((preset) => preset.id !== presetId), activePresetId: current.activePresetId === presetId ? null : current.activePresetId }, retire };
      deletionFocus.current = pending;
      button.addEventListener('blur', onBlur); dom.addEventListener('focusin', onFocus); dom.addEventListener('pointerdown', onPointer); dom.defaultView?.addEventListener('blur', retire);
    }
    try { onDelete(presetId); if (deletionFocus.current) deletionFocus.current.returned = true; }
    finally { if (alive.current && deletionFocus.current) setDeletionVersion((version) => version + 1); }
  };
  return (
    <EditorDialog
      title="Ordered dither presets"
      description="Saved locally across restarts. Reuse matrix, coverage, and matrix-local phase without carrying document palette choices."
      className="dither-preset-dialog"
      onClose={close}
    >
      <div className="dither-preset-body">
        <div className="dither-current-summary">
          <span><strong>{active ? `Current preset: ${active.name}` : 'Current settings: Custom'}</strong><small>{preferences.current.matrixSize}×{preferences.current.matrixSize} · {Math.round(preferences.current.coverage * 100)}% · phase {preferences.current.phaseX},{preferences.current.phaseY}</small></span>
          <em>{preferences.presets.length}/{MAX_ORDERED_DITHER_PRESETS} saved</em>
        </div>
        <p className="dither-palette-boundary">Base and mix palette indices stay with the current document and are never stored in presets.</p>
        <div className="dither-preset-list" aria-label="Saved ordered dither presets">
          {preferences.presets.length === 0 && <p className="dither-preset-empty">No saved dither presets yet.</p>}
          {preferences.presets.map((preset) => {
            const isActive = preset.id === preferences.activePresetId;
            return (
              <div key={preset.id} className={`dither-preset-row ${isActive ? 'is-active' : ''}`}>
                <button type="button" onClick={() => apply(preset.id)} aria-disabled={isActive} aria-label={`${isActive ? 'Current' : 'Apply'} dither preset ${preset.name}`}>
                  <strong>{preset.name}</strong>
                  <small>{preset.matrixSize}×{preset.matrixSize} · {Math.round(preset.coverage * 100)}% · phase {preset.phaseX},{preset.phaseY}</small>
                </button>
                <button type="button" className="delete-dither-preset" onClick={(event) => { if (alive.current) remove(preset.id, event.currentTarget); }} aria-label={`Delete dither preset ${preset.name}`}>Delete</button>
              </div>
            );
          })}
        </div>
        <form className="save-dither-preset" onSubmit={save}>
          <label className="dialog-field"><span>Preset name</span><input ref={bindPresetNameSource} aria-label="New dither preset name" maxLength={MAX_ORDERED_DITHER_PRESET_NAME_LENGTH} value={name} onChange={(event) => { if (!ownsPresetNameSource(event.currentTarget)) return; if (alive.current) setName(event.currentTarget.value); }} placeholder="Crosshatch 50" /></label>
          <button type="submit" aria-disabled={Boolean(nameError) || preferences.presets.length >= MAX_ORDERED_DITHER_PRESETS}>Save current settings</button>
        </form>
        {name && nameError && <p className="entry-dialog-error" role="alert">{nameError}</p>}
      </div>
      <footer className="modal-footer"><button type="button" className="secondary-modal-button" onClick={close}>Close</button></footer>
    </EditorDialog>
  );
}
