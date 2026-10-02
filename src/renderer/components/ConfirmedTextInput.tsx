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
  return <><input {...labels} type="text" maxLength={maxLength} disabled={disabled} {...input}
    readOnly={pending || input.readOnly} aria-busy={pending || input['aria-busy']}
    onChange={(event) => { if (!disabled && !pending) input.onChange(event); }}
    onBlur={() => { if (!disabled && !pending) input.onBlur(); }}
    onKeyDown={(event) => { if (!disabled && !pending) input.onKeyDown(event); }}
  />{error && <small role="alert">{error}</small>}</>;
}
