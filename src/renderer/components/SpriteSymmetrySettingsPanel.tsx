import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { isHalfPixelAxis, type SpriteSymmetryMode } from '../../common/sprite-symmetry';
import { usePointerState } from '../canvas/use-pointer-state';

interface AxesSource { horizontalAxis: number; verticalAxis: number; width: number; height: number }
interface AxesDraft extends AxesSource { horizontal: string; vertical: string; commit(horizontal: number, vertical: number): boolean }
function axesDraftError(draft: AxesDraft, source: AxesSource): string | undefined {
  if (draft.horizontalAxis !== source.horizontalAxis || draft.verticalAxis !== source.verticalAxis || draft.width !== source.width || draft.height !== source.height) return 'The axes or sprite size changed. Reset the draft to use the current settings.';
  if (!draft.horizontal.trim() || !isHalfPixelAxis(Number(draft.horizontal), draft.width)) return `Horizontal axis must be a half-pixel value from 0 to ${draft.width - 1}.`;
  if (!draft.vertical.trim() || !isHalfPixelAxis(Number(draft.vertical), draft.height)) return `Vertical axis must be a half-pixel value from 0 to ${draft.height - 1}.`;
  return undefined;
}

interface SpriteSymmetrySettingsPanelProps {
  mode: SpriteSymmetryMode;
  horizontalAxis: number;
  verticalAxis: number;
  width: number;
  height: number;
  source: 'saved' | 'centered-default';
  onModeChange(mode: SpriteSymmetryMode): void;
  onAxesChange(horizontalAxis: number, verticalAxis: number): boolean;
  onClose(source?: HTMLElement): void;
}

export function SpriteSymmetrySettingsPanel({
  mode,
  horizontalAxis,
  verticalAxis,
  width,
  height,
  source,
  onModeChange,
  onAxesChange,
  onClose,
}: SpriteSymmetrySettingsPanelProps) {
  const centeredHorizontal = (width - 1) / 2;
  const centeredVertical = (height - 1) / 2;
  const [draft, setDraft, draftRef] = usePointerState<AxesDraft | undefined>(undefined);
  const [error, setError] = useState<string>();
  const active = useRef(true);
  const currentSource = useRef<AxesSource & { commit: typeof onAxesChange }>({ horizontalAxis, verticalAxis, width, height, commit: onAxesChange });
  const fieldSources = useRef(new Map<'mode' | 'horizontal' | 'vertical', { source: HTMLInputElement | HTMLSelectElement; lease: object }>());
  const fieldLease = {};
  const registerField = (key: 'mode' | 'horizontal' | 'vertical', source: HTMLInputElement | HTMLSelectElement | null) => { if (source) fieldSources.current.set(key, { source, lease: fieldLease }); else if (fieldSources.current.get(key)?.lease === fieldLease) fieldSources.current.delete(key); };
  const ownsField = (key: 'mode' | 'horizontal' | 'vertical', source: HTMLInputElement | HTMLSelectElement) => { const entry = fieldSources.current.get(key); return source.isConnected && entry?.source === source && entry.lease === fieldLease; };
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useLayoutEffect(() => { currentSource.current = { horizontalAxis, verticalAxis, width, height, commit: onAxesChange }; }, [horizontalAxis, verticalAxis, width, height, onAxesChange]);
  const close = (source?: HTMLElement) => { if (active.current) { active.current = false; onClose(source); } };
  const reset = (event?: MouseEvent<HTMLButtonElement>) => { if (event?.defaultPrevented) return; if (active.current && draftRef.current) { setDraft(undefined); setError(undefined); } };
  const updateAxis = (axis: 'horizontal' | 'vertical', value: string, source: HTMLInputElement) => {
    if (!active.current || !ownsField(axis, source)) return;
    setDraft((current) => ({ ...(current ?? { horizontalAxis, verticalAxis, width, height, horizontal: String(horizontalAxis), vertical: String(verticalAxis), commit: onAxesChange }), [axis]: value }));
    setError(undefined);
  };
  const apply = (event?: MouseEvent<HTMLButtonElement>) => { if (event?.defaultPrevented) return;
    const pending = draftRef.current;
    if (!active.current || !pending) return;
    const invalid = axesDraftError(pending, currentSource.current);
    if (invalid) { setError(invalid); return; }
    const horizontal = Number(pending.horizontal); const vertical = Number(pending.vertical);
    if (horizontal === pending.horizontalAxis && vertical === pending.verticalAxis) { reset(); return; }
    try {
      const confirmed = pending.commit(horizontal, vertical);
      if (!active.current || draftRef.current !== pending) return;
      if (confirmed) reset(); else setError('The axes were not applied. Reset the draft to review the current settings.');
    } catch { if (active.current) setError('The axis change could not be confirmed. Check the current settings before trying again.'); }
  };
  const handleDraftKey = (axis: 'horizontal' | 'vertical', event: KeyboardEvent<HTMLInputElement>) => {
    if (!active.current || !ownsField(axis, event.currentTarget) || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    if (event.key === 'Escape' && !draftRef.current) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') reset(); else apply();
  };
  const center = (event?: MouseEvent<HTMLButtonElement>) => { if (event?.defaultPrevented) return;
    if (!active.current || draftRef.current) return;
    const current = currentSource.current, horizontal = (current.width - 1) / 2, vertical = (current.height - 1) / 2;
    if (current.horizontalAxis === horizontal && current.verticalAxis === vertical) return;
    try { if (!current.commit(horizontal, vertical)) setError('The axes were not centered. Check the current settings before trying again.'); else setError(undefined); }
    catch { if (active.current) setError('Centering could not be confirmed. Check the current settings before trying again.'); }
  };
  const validationError = draft ? axesDraftError(draft, { horizontalAxis, verticalAxis, width, height }) : undefined;
  return (
    <section id="sprite-symmetry-settings" className="sprite-symmetry-settings" aria-label="Sprite symmetry settings" onKeyDown={(event) => {
      if (!active.current || event.defaultPrevented || event.nativeEvent.isComposing || event.key !== 'Escape' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault(); event.stopPropagation(); close(event.currentTarget);
    }}>
      <header><span><strong>Symmetry axes</strong><small>Human-local · half-pixel grid</small></span><button type="button" onClick={(event) => { if (event?.defaultPrevented) return; return close(event?.currentTarget); }} aria-label="Close symmetry settings">×</button></header>
      <label><span>Mode</span><select ref={(source) => registerField('mode', source)} autoFocus aria-label="Sprite symmetry mode" value={mode} onChange={(event) => { if (event?.defaultPrevented) return; if (active.current && ownsField('mode', event.currentTarget)) onModeChange(event.currentTarget.value as SpriteSymmetryMode); }}><option value="none">None</option><option value="horizontal">Horizontal</option><option value="vertical">Vertical</option><option value="both">Both</option></select></label>
      <label><span>Horizontal axis X</span><input ref={(source) => registerField('horizontal', source)} aria-label="Horizontal symmetry axis X" type="number" min={0} max={width - 1} step={0.5} value={draft?.horizontal ?? horizontalAxis} aria-invalid={Boolean(validationError)} onChange={(event) => { if (event?.defaultPrevented) return; return updateAxis('horizontal', event.currentTarget.value, event.currentTarget); }} onKeyDown={(event) => { if (event?.defaultPrevented) return; return handleDraftKey('horizontal', event); }} /></label>
      <label><span>Vertical axis Y</span><input ref={(source) => registerField('vertical', source)} aria-label="Vertical symmetry axis Y" type="number" min={0} max={height - 1} step={0.5} value={draft?.vertical ?? verticalAxis} aria-invalid={Boolean(validationError)} onChange={(event) => { if (event?.defaultPrevented) return; return updateAxis('vertical', event.currentTarget.value, event.currentTarget); }} onKeyDown={(event) => { if (event?.defaultPrevented) return; return handleDraftKey('vertical', event); }} /></label>
      <div className="symmetry-axis-actions"><button type="button" onClick={apply} aria-disabled={!draft || Boolean(validationError)}>Apply axes</button><button type="button" onClick={reset} aria-disabled={!draft}>Reset draft</button></div>
      {(validationError || error || draft) && <p role={validationError || error ? 'alert' : 'status'}>{validationError ?? error ?? 'Apply axes or press Enter to confirm both values. Escape resets the draft.'}</p>}
      <button type="button" onClick={center} aria-disabled={Boolean(draft) || (horizontalAxis === centeredHorizontal && verticalAxis === centeredVertical)}>Center both axes</button>
      <p>{source === 'saved' ? `Custom axes for this ${width} × ${height} sprite.` : `Centered defaults for this ${width} × ${height} sprite.`} Axes use pixel-center coordinates and do not change artwork; a warning reports any save failure.</p>
    </section>
  );
}
