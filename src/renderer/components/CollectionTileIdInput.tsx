import { useLayoutEffect, useState } from 'react';
import { useConfirmedFieldDraft, type FieldCommit, type RegisterFieldDraft } from '../use-confirmed-field-draft';

export function CollectionTileIdInput({ value, availableTileIds, disabled = false, onCommit, registerDraft, ...labels }: {
  value: number;
  availableTileIds: readonly number[];
  disabled?: boolean;
  'aria-label': string;
  title?: string;
  onCommit: FieldCommit<number>;
  registerDraft?: RegisterFieldDraft;
}) {
  const [keepNumeric, setKeepNumeric] = useState(false);
  const field = useConfirmedFieldDraft(value, (raw) => {
    const text = raw.trim(); const tileId = Number(text);
    if (!/^\d+$/u.test(text) || !Number.isSafeInteger(tileId)) return { error: 'Enter a whole tile ID.' };
    if (!availableTileIds.includes(tileId)) return { error: 'That tile ID is not in this collection. Choose an existing ID.' };
    return { value: tileId };
  }, onCommit);
  const { hasActiveDraft } = field;
  useLayoutEffect(() => registerDraft?.(hasActiveDraft), [registerDraft, hasActiveDraft]);
  if (availableTileIds.length <= 64 && !keepNumeric && !field.hasDraft) return <select {...labels} disabled={disabled} value={value} onChange={(event) => { if (!disabled) void onCommit(Number(event.currentTarget.value)); }}>
    {availableTileIds.map((tileId) => <option key={tileId} value={tileId}>{tileId}</option>)}
  </select>;
  return <><input {...labels} type="text" inputMode="numeric" maxLength={20} disabled={disabled} {...field.input}
    onFocus={() => { if (!disabled) setKeepNumeric(true); }}
    onChange={(event) => { if (!disabled) { setKeepNumeric(true); field.input.onChange(event); } }}
    onBlur={() => { if (!disabled) field.input.onBlur(); }}
    onKeyDown={(event) => { if (!disabled) field.input.onKeyDown(event); }}
  /><small>Enter an existing tile ID; gaps are unavailable.</small>{field.error && <small role="alert">{field.error}</small>}</>;
}
