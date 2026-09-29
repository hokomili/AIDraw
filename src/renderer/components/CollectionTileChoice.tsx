import { useLayoutEffect, useRef, useState } from 'react';

/** Local tool choices forward raw text immediately so invalid IDs disable placement. */
export function CollectionTileChoice({ availableTileIds, value, onChange, label = String, ...labels }: {
  availableTileIds: readonly number[];
  value: string;
  onChange(value: string): void;
  label?(tileId: number): string;
  'aria-label': string;
  'aria-describedby'?: string;
}) {
  const [keepNumeric, setKeepNumeric] = useState(false);
  const owner = useRef({ active: true, availableTileIds, onChange });
  useLayoutEffect(() => {
    const current = { active: true, availableTileIds, onChange }; owner.current = current;
    return () => { current.active = false; };
  }, [availableTileIds, onChange]);
  const isCurrent = () => owner.current.active && owner.current.availableTileIds === availableTileIds && owner.current.onChange === onChange;
  const id = value.trim() ? Number(value) : Number.NaN;
  const valid = Number.isSafeInteger(id) && availableTileIds.includes(id);
  if (availableTileIds.length <= 64 && !keepNumeric && !(value && !valid)) return <select {...labels} value={valid ? String(id) : ''} aria-invalid={!valid} onChange={(event) => { if (isCurrent()) onChange(event.currentTarget.value); }}>
    <option value="" disabled>Exact ID</option>
    {availableTileIds.map((tileId) => <option key={tileId} value={tileId}>{label(tileId)}</option>)}
  </select>;
  return <input {...labels} type="text" inputMode="numeric" maxLength={20} value={value} aria-invalid={!valid}
    title="Exact authored tile ID. Sparse gaps are unavailable."
    onFocus={() => { if (isCurrent()) setKeepNumeric(true); }}
    onChange={(event) => { if (isCurrent()) { setKeepNumeric(true); onChange(event.currentTarget.value); } }}
  />;
}
