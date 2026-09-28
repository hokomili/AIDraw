import { useConfirmedFieldDraft, type FieldCommit } from '../use-confirmed-field-draft';

export interface ConfirmedTextInputProps {
  'aria-label': string;
  value: string;
  maxLength: number;
  allowEmpty?: boolean;
  placeholder?: string;
  onCommit: FieldCommit<string>;
}

export function ConfirmedTextInput({ value, maxLength, allowEmpty = false, onCommit, ...labels }: ConfirmedTextInputProps) {
  const { input, error } = useConfirmedFieldDraft(value, (raw) => {
    const next = raw.trim();
    if (!allowEmpty && !next) return { error: 'Enter a nonempty name. Your draft is retained; Escape resets it.' };
    if (next.length > maxLength) return { error: `Use at most ${maxLength} characters. Your draft is retained; Escape resets it.` };
    return { value: next };
  }, onCommit);
  return <><input {...labels} type="text" maxLength={maxLength} {...input} />{error && <small role="alert">{error}</small>}</>;
}
