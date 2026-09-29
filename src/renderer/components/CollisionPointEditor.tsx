import { useLayoutEffect, useRef, useState } from 'react';
import { MAX_COLLISION_POINT_COORDINATE, MAX_COLLISION_POINTS, type CollisionShape } from '@aidraw/core';
import { deleteMapObjectPoint, insertMapObjectPoint } from '../../common/map-objects';
import { usePointerState } from '../canvas/use-pointer-state';
import { ConfirmedNumberInput } from './ConfirmedNumberInput';

interface CollisionPointEditorProps {
  shape: CollisionShape;
  sourceKey: string;
  kind?: 'collision' | 'map object';
  disabled?: boolean;
  onChange(shape: CollisionShape, label: string): Promise<boolean> | boolean | undefined;
}
interface PointDraft {
  sourceKey: string;
  shape: CollisionShape;
  index: number;
  x: string;
  y: string;
  commit: CollisionPointEditorProps['onChange'];
}

/** One point at a time keeps the full 65,536-point contract keyboard-accessible. */
export function CollisionPointEditor({ shape, sourceKey, kind = 'collision', disabled = false, onChange }: CollisionPointEditorProps) {
  const [choice, setChoice] = useState(0);
  const [draft, setDraft, draftRef] = usePointerState<PointDraft | undefined>(undefined);
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const owner = useRef({ mounted: true, sourceKey, shape, disabled });
  useLayoutEffect(() => { owner.current = { mounted: true, sourceKey, shape, disabled }; });
  useLayoutEffect(() => () => { owner.current.mounted = false; }, []);
  const points = shape.points ?? [];
  const index = Math.max(0, Math.min(choice, points.length - 1));
  const point = points[index];
  const stale = Boolean(draft && draft.sourceKey !== sourceKey);
  const navigate = (target: number) => {
    if (!owner.current.mounted || pendingRef.current || draftRef.current || owner.current.sourceKey !== sourceKey) return false;
    setChoice(Math.max(0, Math.min(points.length - 1, target))); setError(undefined); return true;
  };
  const changeDraft = (axis: 'x' | 'y', value: string) => {
    if (!owner.current.mounted || owner.current.disabled || pendingRef.current || owner.current.sourceKey !== sourceKey || !point) return;
    const original = draftRef.current ?? { sourceKey, shape: structuredClone(shape), index, x: String(point.x), y: String(point.y), commit: onChange };
    setDraft({ ...original, [axis]: value }); setError(undefined);
  };
  const reset = () => { if (owner.current.mounted && !pendingRef.current) { setDraft(undefined); setError(undefined); } };
  const run = async (next: CollisionShape, label: string, source: string, commit: CollisionPointEditorProps['onChange'], after?: number, submitted?: PointDraft) => {
    if (!owner.current.mounted || owner.current.disabled || pendingRef.current || owner.current.sourceKey !== source) return false;
    setPending(true); setError(undefined);
    try {
      const confirmed = Boolean(await commit(next, label));
      if (!owner.current.mounted) return confirmed;
      if (!confirmed) { setError(`The point edit was not applied.${submitted ? ' Your coordinates are retained.' : ''}`); return false; }
      if (submitted && draftRef.current === submitted) setDraft(undefined);
      if (after !== undefined && (owner.current.sourceKey === source || JSON.stringify(owner.current.shape.points) === JSON.stringify(next.points))) setChoice(after);
      return true;
    } catch {
      if (owner.current.mounted) setError('The point edit could not be confirmed. Check the shape before trying again.');
      return false;
    } finally { if (owner.current.mounted) setPending(false); }
  };
  const applyCoordinates = async () => {
    const submitted = draftRef.current;
    if (!owner.current.mounted || owner.current.disabled || !submitted || pendingRef.current) return;
    if (owner.current.sourceKey !== submitted.sourceKey) { setError(`The ${kind} changed. Reset to its current coordinates before editing.`); return; }
    const x = Number(submitted.x); const y = Number(submitted.y);
    if (![submitted.x, submitted.y].every((value) => value.trim()) || ![x, y].every((value) => Number.isFinite(value) && Math.abs(value) <= MAX_COLLISION_POINT_COORDINATE)) {
      setError(`Enter coordinates from −${MAX_COLLISION_POINT_COORDINATE.toLocaleString('en-US')} to ${MAX_COLLISION_POINT_COORDINATE.toLocaleString('en-US')}.`); return;
    }
    const original = submitted.shape.points?.[submitted.index]; if (!original) return;
    if (x === original.x && y === original.y) { reset(); return; }
    const next = { ...submitted.shape, points: submitted.shape.points!.map((point, at) => at === submitted.index ? { x, y } : point) };
    await run(next, `Edit ${kind} point coordinates`, submitted.sourceKey, submitted.commit, undefined, submitted);
  };
  const insert = () => {
    if (owner.current.disabled || draftRef.current || pendingRef.current || !point || points.length >= MAX_COLLISION_POINTS) return;
    const nextPoint = points[index + 1] ?? (shape.type === 'polygon' ? points[0] : undefined); if (!nextPoint) return;
    const next = insertMapObjectPoint(shape, index, { x: shape.x + (point.x + nextPoint.x) / 2, y: shape.y + (point.y + nextPoint.y) / 2 });
    void run(next, `Insert ${kind} point`, sourceKey, onChange, index + 1);
  };
  const remove = () => {
    if (owner.current.disabled || draftRef.current || pendingRef.current || points.length <= (shape.type === 'polygon' ? 3 : 2)) return;
    void run(deleteMapObjectPoint(shape, index), `Delete ${kind} point`, sourceKey, onChange, Math.min(index, points.length - 2));
  };
  if ((shape.type !== 'polygon' && shape.type !== 'polyline') || !point) return null;
  const controlsBusy = pending || Boolean(draft);
  const displayedShape = draft?.shape ?? shape;
  const displayedIndex = draft?.index ?? index;
  const displayedCount = displayedShape.points!.length;
  const title = kind === 'collision' ? 'Collision' : 'Map object';
  return <section className="collision-point-editor" aria-label={`Points for ${kind} ${shape.id}`} aria-busy={pending}>
    <div className="section-heading"><span>{title} points</span><small>{displayedIndex + 1} of {displayedCount}</small></div>
    <div className="collision-point-navigation">
      <button type="button" aria-label={`Previous ${kind} point`} aria-disabled={controlsBusy || index === 0} onClick={() => navigate(index - 1)}>Previous</button>
      <label className="tile-collision-field"><span>Point number</span><ConfirmedNumberInput aria-label={`${title} point number`} integer min={1} max={displayedCount} value={displayedIndex + 1} disabled={controlsBusy} onCommit={(value) => navigate(value - 1)} /></label>
      <button type="button" aria-label={`Next ${kind} point`} aria-disabled={controlsBusy || index === points.length - 1} onClick={() => navigate(index + 1)}>Next</button>
    </div>
    <p>Coordinates are relative to the shape origin ({displayedShape.x}, {displayedShape.y}). Apply or reset edits before choosing another point.</p>
    <div className="collision-point-coordinates" onKeyDown={(event) => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void applyCoordinates(); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); reset(); }
    }}>
      {(['x', 'y'] as const).map((axis) => <label className="tile-collision-field" key={axis}><span>{axis.toUpperCase()}</span><input aria-label={`${title} point ${displayedIndex + 1} ${axis.toUpperCase()}`} type="number" step="any" min={-MAX_COLLISION_POINT_COORDINATE} max={MAX_COLLISION_POINT_COORDINATE} readOnly={pending || disabled} value={draft?.[axis] ?? point[axis]} onChange={(event) => changeDraft(axis, event.currentTarget.value)} /></label>)}
    </div>
    {stale && <p role="status">The {kind} changed. Reset to its current coordinates before editing.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="collision-point-actions">
      <button type="button" aria-disabled={disabled || pending || !draft || stale} onClick={() => void applyCoordinates()}>Apply coordinates</button>
      <button type="button" aria-disabled={pending || !draft} onClick={reset}>Reset coordinates</button>
      <button type="button" aria-disabled={disabled || controlsBusy || points.length >= MAX_COLLISION_POINTS || (shape.type === 'polyline' && index === points.length - 1)} onClick={insert} title="Insert at the next edge's midpoint, rounded to whole pixels">Insert point after</button>
      <button type="button" aria-disabled={disabled || controlsBusy || points.length <= (shape.type === 'polygon' ? 3 : 2)} onClick={remove}>Delete point</button>
    </div>
  </section>;
}
