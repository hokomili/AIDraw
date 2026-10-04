import { useRef } from 'react';
import type { animationTagRangeView } from '../animation-tag-range';

export function AnimationTagRangeFields({ value, count, busy, canReset, retainReset = false, onChange, onReset }: {
  value: ReturnType<typeof animationTagRangeView>;
  count: number;
  busy?: boolean;
  canReset: boolean;
  retainReset?: boolean;
  onChange(field: 'from' | 'to', text: string): void;
  onReset(): void;
}) {
  const fromSource = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const toSource = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  return <>
    <label className="dialog-field"><span>Start frame</span><input ref={(source) => { if (source) fromSource.current = { source, lease: fieldLease }; else if (fromSource.current?.lease === fieldLease) fromSource.current = undefined; }} type="text" inputMode="numeric" maxLength={20} readOnly={busy} value={value.from} onChange={(event) => { if (busy || !event.currentTarget.isConnected || fromSource.current?.source !== event.currentTarget || fromSource.current?.lease !== fieldLease) return; onChange('from', event.currentTarget.value); }} aria-invalid={Boolean(value.error)} /><small>1–{count}</small></label>
    <label className="dialog-field"><span>End frame</span><input ref={(source) => { if (source) toSource.current = { source, lease: fieldLease }; else if (toSource.current?.lease === fieldLease) toSource.current = undefined; }} type="text" inputMode="numeric" maxLength={20} readOnly={busy} value={value.to} onChange={(event) => { if (busy || !event.currentTarget.isConnected || toSource.current?.source !== event.currentTarget || toSource.current?.lease !== fieldLease) return; onChange('to', event.currentTarget.value); }} aria-invalid={Boolean(value.error)} /><small>1–{count}</small></label>
    {(canReset || retainReset) && <button type="button" className="tag-range-reset" aria-disabled={busy || !canReset} onClick={() => { if (!busy && canReset) onReset(); }}>Reset frame range</button>}
  </>;
}
