import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useConfirmedFieldDraft, type FieldCommit, type RegisterFieldDraft } from '../use-confirmed-field-draft';

export function CollectionTileIdInput({ value, availableTileIds, disabled = false, pending = false, onCommit, registerDraft, ...labels }: {
  value: number;
  availableTileIds: readonly number[];
  disabled?: boolean;
  pending?: boolean;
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
  }, onCommit, disabled || pending);
  const { hasActiveDraft } = field;
  useLayoutEffect(() => registerDraft?.(hasActiveDraft), [registerDraft, hasActiveDraft]);
  const select = availableTileIds.length <= 64 && !keepNumeric && !field.hasDraft;
  const identity = useMemo(() => ({ select }), [select]);
  const liveControl = useRef<{ identity: typeof identity; pending: boolean } | undefined>(undefined);
  // Retire a replaced control permanently; same-control activation follows committed pending state.
  useLayoutEffect(() => {
    liveControl.current = { identity, pending };
    return () => { if (liveControl.current?.identity === identity) liveControl.current = undefined; };
  }, [identity, pending]);
  const ownsControl = () => liveControl.current?.identity === identity;
  const blocksActivation = () => ownsControl() && liveControl.current?.pending;
  const controlSourceRef = useRef<{ source: HTMLInputElement | HTMLSelectElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  const ownsInputSource = (source: HTMLInputElement) => source.isConnected && controlSourceRef.current?.source === source;
  const ownsSelectSource = (source: HTMLSelectElement) => source.isConnected && controlSourceRef.current?.source === source;
  if (select) return <select {...labels} ref={(source) => { if (source) controlSourceRef.current = { source, lease: fieldLease }; else if (controlSourceRef.current?.lease === fieldLease) controlSourceRef.current = undefined; }} disabled={disabled} aria-disabled={pending || disabled} aria-busy={pending} value={value}
    onPointerDown={(event) => { if (!ownsSelectSource(event.currentTarget)) return; if (blocksActivation()) event.preventDefault(); }}
    onKeyDown={(event) => { if (!ownsSelectSource(event.currentTarget)) return; if (blocksActivation() && event.key !== 'Tab') event.preventDefault(); }}
    onChange={(event) => { if (!event.currentTarget.isConnected || controlSourceRef.current?.source !== event.currentTarget || controlSourceRef.current?.lease !== fieldLease) return; if (ownsControl() && field.canEdit()) void onCommit(Number(event.currentTarget.value)); }}>
    {availableTileIds.map((tileId) => <option key={tileId} value={tileId}>{tileId}</option>)}
  </select>;
  return <><input {...labels} type="text" inputMode="numeric" maxLength={20} disabled={disabled} {...field.input} ref={(source) => { if (source) controlSourceRef.current = { source, lease: fieldLease }; else if (controlSourceRef.current?.lease === fieldLease) controlSourceRef.current = undefined; }}
    readOnly={pending || field.input.readOnly} aria-busy={pending || field.input['aria-busy']}
    onFocus={(event) => { if (!ownsInputSource(event.currentTarget)) return; if (ownsControl() && field.canEdit()) setKeepNumeric(true); }}
    onChange={(event) => { if (!event.currentTarget.isConnected || controlSourceRef.current?.source !== event.currentTarget || controlSourceRef.current?.lease !== fieldLease) return; if (ownsControl() && field.canEdit()) { setKeepNumeric(true); field.input.onChange(event); } }}
    onBlur={(event) => { if (!ownsInputSource(event.currentTarget)) return; if (ownsControl()) field.input.onBlur(); }}
    onKeyDown={(event) => { if (!ownsInputSource(event.currentTarget)) return; if (ownsControl()) field.input.onKeyDown(event); }}
  /><small>Enter an existing tile ID; gaps are unavailable.</small>{field.error && <small role="alert">{field.error}</small>}</>;
}
