import { useEffect, useLayoutEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { usePointerState } from '../canvas/use-pointer-state';
import { useDialogFocusReturn } from '../use-dialog-focus-return';

export function EditorDialog({
  title,
  description,
  className = '',
  onClose,
  returnFocusRef,
  children,
}: {
  title: string;
  description?: string;
  className?: string;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const titleId = useId();
  const surfaceRef = useRef<HTMLElement>(null);
  useDialogFocusReturn(surfaceRef, returnFocusRef);

  useEffect(() => {
    const surface = surfaceRef.current;
    const initial = surface?.querySelector<HTMLElement>('[autofocus], input, select, textarea, button');
    if (!surface?.contains(document.activeElement)) initial?.focus({ preventScroll: true });
  }, [surfaceRef]);

  useEffect(() => {
    const surface = surfaceRef.current;
    let active = true;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!active || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape' && !event.shiftKey) {
        event.preventDefault(); event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...(surface?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])') ?? [])]
        .filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1)!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); event.stopPropagation(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); event.stopPropagation(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); onClose(); } }}>
      <section ref={surfaceRef} className={`modal-surface editor-entry-dialog ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="modal-header">
          <div><strong id={titleId}>{title}</strong>{description && <p>{description}</p>}</div>
          <button type="button" className="modal-close" title="Close" aria-label="Close dialog" onClick={onClose}><X size={17} /></button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function EntryDialog({
  title,
  description,
  label,
  initialValue,
  submitLabel = 'Apply',
  type = 'text',
  min,
  max,
  maxLength = 500,
  validate,
  preview,
  onSubmit,
  onClose,
  returnFocusRef,
}: {
  title: string;
  description?: string;
  label: string;
  initialValue: string;
  submitLabel?: string;
  type?: 'text' | 'number';
  min?: number;
  max?: number;
  maxLength?: number;
  validate?: (value: string) => string | undefined;
  preview?: (value: string) => ReactNode;
  onSubmit: (value: string) => void | Promise<void>;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const [value, setValue, valueRef] = usePointerState(initialValue);
  const [submitting, setSubmitting] = useState(false);
  const pendingSubmit = useRef(false);
  const active = useRef(true);
  const inputSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = () => { if (active.current) { active.current = false; onClose(); } };
  const [submissionError, setSubmissionError] = useState<string>();
  const validationError = validate?.(value);
  const error = validationError ?? submissionError;
  const submit = async (event: FormEvent) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (!active.current || pendingSubmit.current) return;
    const submittedValue = valueRef.current;
    const invalid = validate?.(submittedValue);
    if (invalid) { setSubmissionError(invalid); return; }
    pendingSubmit.current = true;
    setSubmissionError(undefined);
    setSubmitting(true);
    try { await onSubmit(submittedValue); }
    catch { if (active.current) setSubmissionError('Could not confirm the update. Check the current document before trying again.'); }
    finally { pendingSubmit.current = false; if (active.current) setSubmitting(false); }
  };
  return (
    <EditorDialog title={title} description={description} onClose={close} returnFocusRef={returnFocusRef} className="entry-dialog">
      <form aria-busy={submitting} onSubmit={(event) => void submit(event)}>
        <div className="entry-dialog-body">
          <label className="dialog-field">
            <span>{label}</span>
            <input ref={(source) => { if (source) inputSourceRef.current = { source, lease: fieldLease }; else if (inputSourceRef.current?.lease === fieldLease) inputSourceRef.current = undefined; }} autoFocus type={type} min={min} max={max} maxLength={type === 'text' ? maxLength : undefined} value={value} readOnly={submitting} onChange={(event) => { if (!active.current || pendingSubmit.current) return; if (!event.currentTarget.isConnected || inputSourceRef.current?.source !== event.currentTarget || inputSourceRef.current?.lease !== fieldLease) return; if (active.current && !pendingSubmit.current) { setValue(event.currentTarget.value); setSubmissionError(undefined); } }} aria-invalid={Boolean(validationError)} />
          </label>
          {preview && <div className="entry-dialog-preview">{preview(value)}</div>}
          {error && <p className="entry-dialog-error" role="alert">{error}</p>}
        </div>
        <footer className="modal-footer">
          <button type="button" className="secondary-modal-button" onClick={close}>Cancel</button>
          <button type="submit" className="primary-modal-button" aria-disabled={Boolean(validationError) || submitting}>{submitting ? 'Applying…' : submitLabel}</button>
        </footer>
      </form>
    </EditorDialog>
  );
}
