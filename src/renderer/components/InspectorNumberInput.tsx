import { useRef, useState } from 'react';

interface InspectorNumberInputProps {
  value: number;
  min?: number;
  max?: number;
  onCommit: (value: number) => void;
}

export function InspectorNumberInput({ value, min, max, onCommit }: InspectorNumberInputProps) {
  const [draft, setDraft] = useState<string>();
  const editRef = useRef<{ draft: string; original: number; commit: (value: number) => void } | undefined>(undefined);
  const finish = (cancel = false) => {
    const edit = editRef.current;
    editRef.current = undefined;
    setDraft(undefined);
    if (!edit || cancel || !edit.draft.trim()) return;
    const parsed = Number(edit.draft);
    if (!Number.isFinite(parsed)) return;
    const next = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, parsed));
    if (next !== edit.original) edit.commit(next);
  };
  return <input type="number" step="any" min={min} max={max} value={draft ?? value}
    onChange={(event) => {
      // Keep the object snapshot and revision captured by the first edit's
      // callback. A later canonical update must not rebase an unfinished draft.
      const edit = editRef.current ?? { draft: '', original: value, commit: onCommit };
      edit.draft = event.currentTarget.value;
      editRef.current = edit;
      setDraft(edit.draft);
    }}
    onBlur={() => finish()}
    onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(event.key === 'Escape');
      }
    }}
  />;
}
