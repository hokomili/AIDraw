import { useEffect, useRef, useState } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';

export interface ConfirmedNumberInputProps {
  'aria-label': string;
  title?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  onCommit: (value: number) => Promise<boolean> | boolean | undefined;
}

function numberDraftValue(raw: string, original: number, min: number | undefined, max: number | undefined, integer: boolean): number {
  if (!raw.trim()) return original;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return original;
  return Math.max(min ?? -Infinity, Math.min(max ?? Infinity, integer ? Math.round(parsed) : parsed));
}

export function ConfirmedNumberInput({ value, min, max, integer = false, onCommit, ...labels }: ConfirmedNumberInputProps) {
  const [draft, setDraft] = useState<string>();
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const editRef = useRef<{ draft: string; original: number; commit: ConfirmedNumberInputProps['onCommit'] } | undefined>(undefined);
  const finish = async (cancel = false) => {
    if (pendingRef.current || !mounted.current) return;
    const edit = editRef.current;
    if (!edit) return;
    const next = numberDraftValue(edit.draft, edit.original, min, max, integer);
    if (cancel || next === edit.original) { editRef.current = undefined; setDraft(undefined); setError(undefined); return; }
    setPending(true); setError(undefined);
    try {
      const confirmed = await edit.commit(next);
      if (!mounted.current || editRef.current !== edit) return;
      if (confirmed) { editRef.current = undefined; setDraft(undefined); }
      else setError('The edit was not applied. Your draft is retained; press Escape to reset it.');
    } catch {
      if (mounted.current && editRef.current === edit) setError('The edit could not be confirmed. Check the current values before trying again; Escape resets this draft.');
    } finally { if (mounted.current) setPending(false); }
  };
  return <><input {...labels} type="number" min={min} max={max} value={draft ?? value} readOnly={pending} aria-busy={pending} aria-invalid={Boolean(error)}
    onChange={(event) => {
      if (pendingRef.current) return;
      // Retain the original revision-bound callback until this complete edit is
      // submitted, so a concurrent canonical change still conflicts safely.
      const edit = editRef.current ?? { draft: '', original: value, commit: onCommit };
      edit.draft = event.currentTarget.value;
      editRef.current = edit;
      setDraft(edit.draft);
      setError(undefined);
    }}
    onBlur={() => void finish()}
    onKeyDown={(event) => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); void finish(event.key === 'Escape');
      }
    }}
  />{error && <small role="alert">{error}</small>}</>;
}
