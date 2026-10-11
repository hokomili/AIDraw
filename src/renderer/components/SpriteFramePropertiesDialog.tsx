import { useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { PixelFrame } from '@aidraw/core';
import { spriteFramePropertiesDraftError, spriteFramePropertiesInputError, type SpriteFrameProperties, type SpriteFramePropertiesDraft } from '../../common/sprite-frame-properties';
import { usePointerState } from '../canvas/use-pointer-state';
import { EditorDialog } from './EditorDialog';

export function SpriteFramePropertiesDialog({ frame, initial, frameNumber, onSubmit, onClose, returnFocusRef }: {
  frame: PixelFrame;
  initial: SpriteFramePropertiesDraft;
  frameNumber: number;
  onSubmit(values: SpriteFrameProperties): Promise<boolean>;
  onClose(): void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const [values, setValues, currentValues] = usePointerState({ name: initial.name, duration: String(initial.durationMs) });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submissionError, setSubmissionError] = useState<string>();
  const pending = useRef(false);
  const settled = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const nameSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const durationSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  const close = () => { if (active.current) { active.current = false; onClose(); } };
  const sourceError = spriteFramePropertiesDraftError(frame, initial);
  const validationError = sourceError ?? spriteFramePropertiesInputError({ name: values.name, durationMs: Number(values.duration) });
  const error = validationError ?? submissionError;
  const change = (patch: Partial<typeof values>) => {
    if (!active.current || pending.current || settled.current) return;
    setValues((current) => ({ ...current, ...patch })); setSubmissionError(undefined);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!active.current || pending.current || settled.current) return;
    const input = { name: currentValues.current.name, durationMs: Number(currentValues.current.duration) };
    const invalid = sourceError ?? spriteFramePropertiesInputError(input);
    if (invalid) { setSubmissionError(invalid); return; }
    pending.current = true; setSubmitting(true); setSubmissionError(undefined);
    try {
      const accepted = await onSubmit(input);
      if (!active.current) return;
      if (accepted) { settled.current = true; setSubmitted(true); }
      else setSubmissionError('The frame was not updated. Review the current frame before trying again.');
    } catch {
      if (active.current) setSubmissionError('Could not confirm the update. Check the current document before trying again.');
    } finally { pending.current = false; if (active.current) setSubmitting(false); }
  };
  const duration = Number(values.duration);
  return <EditorDialog title={`Frame ${frameNumber} properties`} description="Name this frame and set its animation timing. Names and durations are preserved in sprite-sheet metadata." className="frame-properties-dialog" onClose={close} returnFocusRef={returnFocusRef}>
    <form aria-busy={submitting} onSubmit={(event) => void submit(event)}>
      <div className="entry-dialog-body">
        <label className="dialog-field"><span>Name</span><input ref={(source) => { if (source) nameSourceRef.current = { source, lease: fieldLease }; else if (nameSourceRef.current?.lease === fieldLease) nameSourceRef.current = undefined; }} maxLength={200} value={values.name} readOnly={submitting || submitted} onChange={(event) => { if (!active.current || pending.current || settled.current) return; if (!event.currentTarget.isConnected || nameSourceRef.current?.source !== event.currentTarget || nameSourceRef.current?.lease !== fieldLease) return; change({ name: event.currentTarget.value }); }} aria-invalid={Boolean(sourceError) || !values.name.trim() || values.name.trim().length > 200} /></label>
        <label className="dialog-field"><span>Duration (milliseconds)</span><input ref={(source) => { if (source) durationSourceRef.current = { source, lease: fieldLease }; else if (durationSourceRef.current?.lease === fieldLease) durationSourceRef.current = undefined; }} autoFocus type="number" min={1} max={60_000} step={1} value={values.duration} readOnly={submitting || submitted} onChange={(event) => { if (!active.current || pending.current || settled.current) return; if (!event.currentTarget.isConnected || durationSourceRef.current?.source !== event.currentTarget || durationSourceRef.current?.lease !== fieldLease) return; change({ duration: event.currentTarget.value }); }} aria-invalid={Boolean(sourceError) || !Number.isInteger(duration) || duration < 1 || duration > 60_000} /></label>
        <div className="entry-dialog-preview"><strong>Playback rate</strong><span>{Number.isFinite(duration) && duration > 0 ? `${(1_000 / duration).toFixed(2)} frames/second` : '—'}</span></div>
        {error && <p className="entry-dialog-error" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button type="button" className="secondary-modal-button" onClick={close}>Cancel</button><button type="submit" className="primary-modal-button" aria-disabled={Boolean(validationError) || submitting || submitted}>{submitting ? 'Applying…' : submitted ? 'Applied' : 'Save frame'}</button></footer>
    </form>
  </EditorDialog>;
}
