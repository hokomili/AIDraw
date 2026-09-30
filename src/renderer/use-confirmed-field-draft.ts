import { useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { usePointerState } from './canvas/use-pointer-state';

export type FieldCommit<T> = (value: T) => Promise<boolean> | boolean | undefined;
export type RegisterFieldDraft = (hasActiveDraft: () => boolean) => () => void;
type Normalized<T> = { value: T } | { error: string };

/** Keep the initiating value, normalization and canonical callback for one edit. */
export function useConfirmedFieldDraft<T extends string | number>(value: T, normalize: (raw: string, original: T) => Normalized<T>, onCommit: FieldCommit<T>, blocked = false) {
  const [draft, setDraft] = useState<string>();
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  const blockedRef = useRef(blocked);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // Availability follows committed props without retargeting an existing edit.
  useLayoutEffect(() => { blockedRef.current = blocked; }, [blocked]);
  const canEdit = () => mounted.current && !blockedRef.current && !pendingRef.current;
  const editRef = useRef<{ draft: string; original: T; normalize: typeof normalize; commit: FieldCommit<T> } | undefined>(undefined);
  const finish = async (cancel = false) => {
    if (!canEdit()) return;
    const edit = editRef.current;
    if (!edit) return;
    const clear = () => { editRef.current = undefined; setDraft(undefined); setError(undefined); };
    if (cancel) { clear(); return; }
    const next = edit.normalize(edit.draft, edit.original);
    if ('error' in next) { setError(next.error); return; }
    if (next.value === edit.original) { clear(); return; }
    setPending(true); setError(undefined);
    try {
      const confirmed = await edit.commit(next.value);
      if (!mounted.current || editRef.current !== edit) return;
      if (confirmed) clear();
      else setError('The edit was not applied. Your draft is retained; press Escape to reset it.');
    } catch {
      if (mounted.current && editRef.current === edit) setError('The edit could not be confirmed. Check the current values before trying again; Escape resets this draft.');
    } finally { if (mounted.current) setPending(false); }
  };
  return {
    error,
    canEdit,
    hasDraft: draft !== undefined,
    hasActiveDraft: () => editRef.current !== undefined,
    input: {
      value: draft ?? value,
      readOnly: pending,
      'aria-busy': pending,
      'aria-invalid': Boolean(error),
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        if (!canEdit()) return;
        const edit = editRef.current ?? { draft: '', original: value, normalize, commit: onCommit };
        edit.draft = event.currentTarget.value;
        editRef.current = edit;
        setDraft(edit.draft); setError(undefined);
      },
      onBlur: () => void finish(),
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (!mounted.current || blockedRef.current) return;
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation(); void finish(event.key === 'Escape');
        }
      },
    },
  };
}
