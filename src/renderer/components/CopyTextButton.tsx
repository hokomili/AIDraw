import { useState } from 'react';

export function CopyTextButton({ text, label, disabled = false }: { text: string; label: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string>();
  const copy = async () => {
    setBusy(true);
    setCopied(false);
    setError(undefined);
    try {
      await window.aidraw.writeClipboardText(text);
      setCopied(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };
  return <>
    <button type="button" disabled={disabled || busy} onClick={() => void copy()}>{label}</button>
    {copied && <span role="status">Copied to clipboard.</span>}
    {error && <span className="entry-dialog-error" role="alert">{error}</span>}
  </>;
}
