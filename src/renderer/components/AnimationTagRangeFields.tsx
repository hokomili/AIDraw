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
  return <>
    <label className="dialog-field"><span>Start frame</span><input type="text" inputMode="numeric" maxLength={20} readOnly={busy} value={value.from} onChange={(event) => onChange('from', event.target.value)} aria-invalid={Boolean(value.error)} /><small>1–{count}</small></label>
    <label className="dialog-field"><span>End frame</span><input type="text" inputMode="numeric" maxLength={20} readOnly={busy} value={value.to} onChange={(event) => onChange('to', event.target.value)} aria-invalid={Boolean(value.error)} /><small>1–{count}</small></label>
    {(canReset || retainReset) && <button type="button" className="tag-range-reset" aria-disabled={busy || !canReset} onClick={() => { if (!busy && canReset) onReset(); }}>Reset frame range</button>}
  </>;
}
