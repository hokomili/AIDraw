import { useLayoutEffect, useRef, useState } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';

export function InlineObjectNameEditor({ name, onCommit, onClose }: {
  name: string;
  onCommit: (name: string) => Promise<boolean>;
  onClose: (restoreFocus: boolean) => void;
}) {
  const [source] = useState(() => ({ name, onCommit }));
  const [draft, setDraft, draftRef] = usePointerState(name);
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const active = useRef(true);
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = (restoreFocus: boolean) => {
    if (!active.current) return;
    active.current = false;
    const input = inputRef.current;
    onClose(Boolean(restoreFocus && input && input.ownerDocument.activeElement === input));
  };
  const finish = async (restoreFocus: boolean) => {
    if (!active.current || pendingRef.current) return;
    const next = draftRef.current.trim();
    if (!next || next.length > 200) {
      setError('Use a name of 1–200 characters. Your draft is retained; Escape cancels.');
      return;
    }
    if (next === source.name) { close(restoreFocus); return; }
    setPending(true); setError(undefined);
    try {
      const confirmed = await source.onCommit(next);
      if (!active.current) return;
      if (confirmed) close(restoreFocus);
      else setError('The name was not changed. Your draft is retained; Escape cancels.');
    } catch {
      if (active.current) setError('The rename could not be confirmed. Check the current object before trying again; Escape cancels.');
    } finally { if (active.current) setPending(false); }
  };
  return <span className="object-inline-editor">
    <input ref={inputRef} className="object-inline-name" aria-label={`Rename ${source.name}`} autoFocus maxLength={200}
      value={draft} readOnly={pending} aria-busy={pending} aria-invalid={Boolean(error)}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => { if (active.current && !pendingRef.current) { setDraft(event.currentTarget.value); setError(undefined); } }}
      onBlur={() => { void finish(false); }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault(); event.stopPropagation();
        if (event.key === 'Escape') { if (!pendingRef.current) close(true); }
        else void finish(true);
      }}
    />
    {error && <small role="alert">{error}</small>}
  </span>;
}
