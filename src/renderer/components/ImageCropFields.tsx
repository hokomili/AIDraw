import { useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import type { ImageObject } from '@aidraw/core';
import { imageSourceBounds, setImageSourceCrop, type CropRectangle } from '../../common/image-crop';

type CropField = keyof CropRectangle;

function cropDraft(object: ImageObject): Record<CropField, string> {
  const initial = object.crop ?? imageSourceBounds(object);
  return { x: String(initial.x), y: String(initial.y), width: String(initial.width), height: String(initial.height) };
}

export function ImageCropFields({ object, onApply }: { object: ImageObject; onApply: (object: ImageObject) => Promise<boolean> | boolean | undefined }) {
  type Edit = { values: Record<CropField, string>; object: ImageObject; commit: typeof onApply };
  const [edit, setEdit, editRef] = usePointerState<Edit | undefined>(undefined);
  const draft = edit?.values ?? cropDraft(object);
  const bounds = imageSourceBounds(edit?.object ?? object);
  const [error, setError] = useState<string>();
  const [pending, setPending, pendingRef] = usePointerState(false);
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const reset = () => { if (!mounted.current || pendingRef.current || !editRef.current) return; setEdit(undefined); setError(undefined); };
  const update = (field: CropField, event: ChangeEvent<HTMLInputElement>) => {
    if (!mounted.current || pendingRef.current) return;
    const value = event.target.value;
    setEdit((current) => ({ object: current?.object ?? object, commit: current?.commit ?? onApply, values: { ...(current?.values ?? cropDraft(object)), [field]: value } })); setError(undefined);
  };
  const apply = async (event: FormEvent) => {
    event.preventDefault();
    const submitted = editRef.current;
    if (!mounted.current || pendingRef.current || !submitted) return;
    let dispatched = false;
    try {
      const value = (field: CropField) => submitted.values[field].trim() === '' ? Number.NaN : Number(submitted.values[field]);
      const crop = { x: value('x'), y: value('y'), width: value('width'), height: value('height') };
      const next = setImageSourceCrop(submitted.object, crop);
      const original = submitted.object.crop ?? imageSourceBounds(submitted.object);
      if ((Object.keys(crop) as CropField[]).every((field) => crop[field] === original[field])) { reset(); return; }
      setPending(true); setError(undefined); dispatched = true;
      const confirmed = await submitted.commit(next);
      if (!mounted.current) return;
      if (confirmed) setEdit(undefined);
      else setError('The crop was not applied. Your draft is retained; Reset uses the current image.');
    } catch (reason) {
      if (mounted.current) setError(dispatched ? 'The crop could not be confirmed. Check the current image before trying again.' : reason instanceof Error ? reason.message : String(reason));
    } finally { if (dispatched && mounted.current) setPending(false); }
  };

  return (
    <form className="crop-numeric-form" aria-label="Numeric source image crop" noValidate aria-busy={pending} onSubmit={(event) => void apply(event)}>
      <div className="crop-numeric-grid">
        {([['x', 'Source X'], ['y', 'Source Y'], ['width', 'Source width'], ['height', 'Source height']] as const).map(([field, label]) => (
          <label key={field}>
            <span>{label}</span>
            <input
              aria-label={label}
              type="number"
              inputMode="decimal"
              step="any"
              min={0}
              value={draft[field]}
              readOnly={pending}
              onChange={(event) => update(field, event)}
            />
          </label>
        ))}
      </div>
      <div className="crop-numeric-actions">
        <small>Full source: {bounds.width} × {bounds.height} px · fractional coordinates are preserved.</small>
        <button type="button" aria-disabled={pending || !edit} onClick={reset}>Reset crop draft</button>
        <button type="submit" aria-disabled={pending || !edit}>{pending ? 'Applying crop…' : 'Apply source crop'}</button>
      </div>
      {error && <small className="crop-numeric-error" role="alert">{error}</small>}
    </form>
  );
}
