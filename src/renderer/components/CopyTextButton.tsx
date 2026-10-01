import { useLayoutEffect, useMemo, useRef, useState } from 'react';

export function CopyTextButton({ text, label, disabled = false }: { text: string; label: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const visit = useMemo(() => ({ text }), [text]);
  const [status, setStatus] = useState<{ visit: typeof visit; copied?: boolean; error?: string }>();
  const lifetime = useRef<{ mounted: boolean; visit?: typeof visit; disabled: boolean; pending?: symbol }>({ mounted: false, disabled });
  useLayoutEffect(() => {
    const owner = lifetime.current; owner.mounted = true; owner.visit = visit; owner.disabled = disabled;
    return () => { if (owner.visit === visit) owner.mounted = false; };
  }, [visit, disabled]);
  const copy = async () => {
    const owner = lifetime.current;
    if (owner.disabled || !owner.mounted || owner.visit !== visit || owner.pending) return;
    const request = Symbol('clipboard request'); owner.pending = request;
    const current = () => owner.mounted && owner.visit === visit && owner.pending === request;
    setBusy(true);
    setStatus(undefined);
    try {
      await window.aidraw.writeClipboardText(text);
      if (current()) setStatus({ visit, copied: true });
    } catch (caught) {
      if (current()) setStatus({ visit, error: caught instanceof Error ? caught.message : String(caught) });
    } finally {
      if (owner.pending === request) { owner.pending = undefined; if (owner.mounted) setBusy(false); }
    }
  };
  const visible = status?.visit === visit ? status : undefined;
  return <>
    <button type="button" aria-disabled={disabled || busy} onClick={() => void copy()}>{label}</button>
    {visible?.copied && <span role="status">Copied to clipboard.</span>}
    {visible?.error && <span className="entry-dialog-error" role="alert">{visible.error}</span>}
  </>;
}
