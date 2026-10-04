import { useRef } from 'react';
import { useConfirmedFieldDraft, type FieldCommit } from '../use-confirmed-field-draft';

export interface ConfirmedTextInputProps {
  'aria-label': string;
  value: string;
  maxLength: number;
  allowEmpty?: boolean;
  disabled?: boolean;
  pending?: boolean;
  placeholder?: string;
  onCommit: FieldCommit<string>;
}

export function ConfirmedTextInput({ value, maxLength, allowEmpty = false, disabled = false, pending = false, onCommit, ...labels }: ConfirmedTextInputProps) {
  const { input, error } = useConfirmedFieldDraft(value, (raw) => {
    const next = raw.trim();
    if (!allowEmpty && !next) return { error: 'Enter a nonempty name. Your draft is retained; Escape resets it.' };
    if (next.length > maxLength) return { error: `Use at most ${maxLength} characters. Your draft is retained; Escape resets it.` };
    return { value: next };
  }, onCommit, disabled || pending);
  const fieldSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  const bindFieldSource = (source: HTMLInputElement | null) => { if (source) fieldSourceRef.current = { source, lease: fieldLease }; else if (fieldSourceRef.current?.lease === fieldLease) fieldSourceRef.current = undefined; };
  const ownsFieldSource = (source: HTMLInputElement) => source.isConnected && fieldSourceRef.current?.source === source;
  return <><input {...labels} type="text" maxLength={maxLength} disabled={disabled} {...input} ref={bindFieldSource}
    readOnly={pending || input.readOnly} aria-busy={pending || input['aria-busy']}
    onChange={(event) => { if (!ownsFieldSource(event.currentTarget)) return; if (!disabled && !pending) input.onChange(event); }}
    onBlur={(event) => { if (!ownsFieldSource(event.currentTarget)) return; if (!disabled && !pending) input.onBlur(); }}
    onKeyDown={(event) => { if (!ownsFieldSource(event.currentTarget)) return; if (!disabled && !pending) input.onKeyDown(event); }}
  />{error && <small role="alert">{error}</small>}</>;
}
