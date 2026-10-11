import { useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import type { PixelSprite } from '@aidraw/core';
import { spriteFrameRangeTimingDraftError, type SpriteFrameRangeTiming, type SpriteFrameRangeTimingDraft } from '../../common/sprite-frame-range-timing';
import { usePointerState } from '../canvas/use-pointer-state';
import { EditorDialog } from './EditorDialog';

export function SpriteFrameRangeTimingDialog({ sprite, draft, initial, onSubmit, onClose, returnFocusRef }: {
  sprite: PixelSprite;
  draft: SpriteFrameRangeTimingDraft;
  initial: SpriteFrameRangeTiming;
  onSubmit(values: SpriteFrameRangeTiming): Promise<boolean>;
  onClose(): void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const [values, setValues, currentValues] = usePointerState({ from: String(initial.fromIndex + 1), to: String(initial.toIndex + 1), duration: String(initial.durationMs) });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submissionError, setSubmissionError] = useState<string>();
  const pending = useRef(false);
  const settled = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const fromSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const toSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const durationSourceRef = useRef<{ source: HTMLInputElement; lease: object } | undefined>(undefined);
  const fieldLease = {};
  const numeric = (text: typeof values): SpriteFrameRangeTiming => ({ fromIndex: Number(text.from) - 1, toIndex: Number(text.to) - 1, durationMs: Number(text.duration) });
  const input = numeric(values);
  const validationError = spriteFrameRangeTimingDraftError(sprite, draft, input);
  const error = validationError ?? submissionError;
  const close = () => { if (active.current) { active.current = false; onClose(); } };
  const change = (patch: Partial<typeof values>) => {
    if (!active.current || pending.current || settled.current) return;
    setValues((current) => ({ ...current, ...patch })); setSubmissionError(undefined);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!active.current || pending.current || settled.current) return;
    const latest = numeric(currentValues.current);
    const invalid = spriteFrameRangeTimingDraftError(sprite, draft, latest);
    if (invalid) { setSubmissionError(invalid); return; }
    pending.current = true; setSubmitting(true); setSubmissionError(undefined);
    try {
      const accepted = await onSubmit(latest);
      if (!active.current) return;
      if (accepted) { settled.current = true; setSubmitted(true); }
      else setSubmissionError('Timing was not updated. Review the current range before trying again.');
    } catch {
      if (active.current) setSubmissionError('Could not confirm the timing update. Check the current animation before trying again.');
    } finally { pending.current = false; if (active.current) setSubmitting(false); }
  };
  const count = input.toIndex - input.fromIndex + 1;
  const originalDuration = validationError ? undefined : draft.durationsMs.slice(input.fromIndex, input.toIndex + 1).reduce((sum, duration) => sum + duration, 0);
  return <EditorDialog title="Frame range timing" description="Set one duration for an inclusive frame range. Frame names, artwork, links and palettes are preserved. The change can be undone together." className="animation-tag-dialog frame-range-timing-dialog" onClose={close} returnFocusRef={returnFocusRef}>
    <form aria-busy={submitting} onSubmit={(event) => void submit(event)}>
      <div className="entry-dialog-body tag-dialog-grid">
        <label className="dialog-field"><span>First frame</span><input ref={(source) => { if (source) fromSourceRef.current = { source, lease: fieldLease }; else if (fromSourceRef.current?.lease === fieldLease) fromSourceRef.current = undefined; }} type="number" min={1} max={draft.frameIds.length} step={1} value={values.from} readOnly={submitting || submitted} onChange={(event) => { if (!active.current || pending.current || settled.current) return; if (!event.currentTarget.isConnected || fromSourceRef.current?.source !== event.currentTarget || fromSourceRef.current?.lease !== fieldLease) return; change({ from: event.currentTarget.value }); }} aria-invalid={!Number.isInteger(input.fromIndex) || input.fromIndex < 0 || input.fromIndex > input.toIndex} /></label>
        <label className="dialog-field"><span>Last frame (inclusive)</span><input ref={(source) => { if (source) toSourceRef.current = { source, lease: fieldLease }; else if (toSourceRef.current?.lease === fieldLease) toSourceRef.current = undefined; }} type="number" min={1} max={draft.frameIds.length} step={1} value={values.to} readOnly={submitting || submitted} onChange={(event) => { if (!active.current || pending.current || settled.current) return; if (!event.currentTarget.isConnected || toSourceRef.current?.source !== event.currentTarget || toSourceRef.current?.lease !== fieldLease) return; change({ to: event.currentTarget.value }); }} aria-invalid={!Number.isInteger(input.toIndex) || input.toIndex < input.fromIndex || input.toIndex >= draft.frameIds.length} /></label>
        <button type="button" className="tag-range-reset" aria-disabled={submitting || submitted || undefined} onClick={() => change({ from: '1', to: String(draft.frameIds.length) })}>All {draft.frameIds.length} frames</button>
        <label className="dialog-field tag-name-field"><span>Duration per frame (milliseconds)</span><input ref={(source) => { if (source) durationSourceRef.current = { source, lease: fieldLease }; else if (durationSourceRef.current?.lease === fieldLease) durationSourceRef.current = undefined; }} autoFocus type="number" min={1} max={60_000} step={1} value={values.duration} readOnly={submitting || submitted} onChange={(event) => { if (!active.current || pending.current || settled.current) return; if (!event.currentTarget.isConnected || durationSourceRef.current?.source !== event.currentTarget || durationSourceRef.current?.lease !== fieldLease) return; change({ duration: event.currentTarget.value }); }} aria-invalid={!Number.isInteger(input.durationMs) || input.durationMs < 1 || input.durationMs > 60_000} /></label>
        <div className="entry-dialog-preview tag-range-preview"><strong>{validationError ? 'Choose a valid range and timing' : `Frames ${input.fromIndex + 1}–${input.toIndex + 1} · ${count} frame${count === 1 ? '' : 's'}`}</strong><span>{originalDuration === undefined ? '—' : `${originalDuration.toLocaleString()} ms → ${(count * input.durationMs).toLocaleString()} ms per forward pass · ${(1_000 / input.durationMs).toFixed(2)} frames/second`}</span></div>
        {error && <p className="entry-dialog-error tag-range-preview" role="alert">{error}</p>}
      </div>
      <footer className="modal-footer"><button type="button" className="secondary-modal-button" onClick={close}>Cancel</button><button type="submit" className="primary-modal-button" aria-disabled={Boolean(validationError) || submitting || submitted}>{submitting ? 'Applying…' : submitted ? 'Applied' : 'Apply timing'}</button></footer>
    </form>
  </EditorDialog>;
}
