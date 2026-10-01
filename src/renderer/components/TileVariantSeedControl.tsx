import { useLayoutEffect, useRef, useState } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import { useConfirmedFieldDraft, type FieldCommit } from '../use-confirmed-field-draft';
import { Dices } from 'lucide-react';

import { parseTileVariantSeedDraft } from '../tile-variant-seed';

export function TileVariantSeedControl({ group, candidateCount, seed, onSeedBlur, onNewStroke }: {
  group: string;
  candidateCount: number;
  seed: number;
  onSeedBlur: FieldCommit<number>;
  onNewStroke: () => ReturnType<FieldCommit<number>>;
}) {
  const [busy, setBusy, busyRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const run = async (commit: () => ReturnType<FieldCommit<number>>) => {
    if (!active.current || busyRef.current) return false;
    setBusy(true); setError(undefined);
    try { return Boolean(await commit()); }
    finally { if (active.current) setBusy(false); }
  };
  const field = useConfirmedFieldDraft(seed, (raw) => ({ value: parseTileVariantSeedDraft(raw) }), (value) => run(() => onSeedBlur(value)));
  const newStroke = async () => {
    if (!active.current || busyRef.current || field.hasActiveDraft()) return;
    try {
      const confirmed = await run(onNewStroke);
      if (active.current && !confirmed) setError('The new stroke seed was not applied.');
    } catch {
      if (active.current) setError('The new stroke seed could not be confirmed. Check the current seed before trying again.');
    }
  };
  const feedback = field.error ?? error;
  return <div className="variant-seed-control" role="group" aria-label={`Weighted tile variant stroke controls for group ${group}`} title={`${candidateCount} weighted tiles in “${group}”`} aria-busy={busy}>
    <span className="variant-seed-summary">
      <strong>Variant group</strong>
      <span>“{group}”</span>
      <small>{candidateCount} weighted tile{candidateCount === 1 ? '' : 's'}</small>
    </span>
    <label className="variant-seed-field">
      <span>Signed seed</span>
      <input aria-label={`Signed tile variant seed for group ${group}`} type="number" step={1} {...field.input} readOnly={busy || field.input.readOnly}
        onChange={(event) => { if (active.current && !busyRef.current) { setError(undefined); field.input.onChange(event); } }}
        onBlur={() => { if (active.current && !busyRef.current) field.input.onBlur(); }}
        onKeyDown={(event) => { if (active.current && !busyRef.current) field.input.onKeyDown(event); }} />
    </label>
    <button type="button" aria-disabled={busy || field.hasDraft} onClick={() => void newStroke()} aria-label={`Start a new weighted tile variant stroke for group ${group}`} title="Persist the deterministic next seed for subsequent variant strokes; existing painted tiles do not change">
      <Dices aria-hidden="true" />
      <span><strong>New stroke</strong><small>Advance seed only</small></span>
    </button>
    {(feedback || field.hasDraft) && <small className="variant-seed-feedback" role={feedback ? 'alert' : 'status'}>{feedback ?? 'Enter or leave the field to apply; Escape resets the seed draft.'}</small>}
  </div>;
}
