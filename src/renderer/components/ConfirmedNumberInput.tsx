import { useLayoutEffect, useRef, useState } from 'react';
import { useConfirmedFieldDraft, type FieldCommit, type RegisterFieldDraft } from '../use-confirmed-field-draft';

export interface ConfirmedNumberInputProps {
  'aria-label': string;
  title?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number | 'any';
  integer?: boolean;
  disabled?: boolean;
  pending?: boolean;
  onCommit: FieldCommit<number>;
  registerDraft?: RegisterFieldDraft;
}

function numberDraftValue(raw: string, original: number, min: number | undefined, max: number | undefined, integer: boolean): number {
  if (!raw.trim()) return original;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return original;
  return Math.max(min ?? -Infinity, Math.min(max ?? Infinity, integer ? Math.round(parsed) : parsed));
}

export function ConfirmedNumberInput({ value, min, max, integer = false, disabled = false, pending = false, onCommit, registerDraft, ...labels }: ConfirmedNumberInputProps) {
  const { input, error, hasActiveDraft, hasDraft } = useConfirmedFieldDraft(value, (raw, original) => ({ value: numberDraftValue(raw, original, min, max, integer) }), onCommit, disabled || pending);
  const [focused, setFocused] = useState(false);
  const fieldSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  const bindFieldSource = (source: HTMLInputElement | null) => { if (source) fieldSourceRef.current = { source, lease: fieldLease }; else if (fieldSourceRef.current?.lease === fieldLease) fieldSourceRef.current = undefined; };
  const ownsFieldSource = (source: HTMLInputElement) => source.isConnected && fieldSourceRef.current?.source === source;
  useLayoutEffect(() => registerDraft?.(hasActiveDraft), [registerDraft, hasActiveDraft]);
  return <><input {...labels} type="number" min={min} max={max} disabled={disabled} {...input} ref={bindFieldSource}
    value={labels.step === 'any' && !focused && !hasDraft ? Number(value.toFixed(3)) : input.value}
    onFocus={(event) => { if (labels.step === 'any' && ownsFieldSource(event.currentTarget)) setFocused(true); }}
    readOnly={pending || input.readOnly} aria-busy={pending || input['aria-busy']}
    onChange={(event) => { if (!ownsFieldSource(event.currentTarget)) return; if (!disabled && !pending) input.onChange(event); }}
    onBlur={(event) => { if (!ownsFieldSource(event.currentTarget)) return; if (focused) setFocused(false); if (!disabled && !pending) input.onBlur(); }}
    onKeyDown={(event) => { if (!ownsFieldSource(event.currentTarget)) return; if (!disabled && !pending) input.onKeyDown(event); }}
  />{error && <small role="alert">{error}</small>}</>;
}
