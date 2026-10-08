import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Check, Maximize2 } from 'lucide-react';
import type { PixelSprite } from '@aidraw/core';
import { usePointerState } from '../canvas/use-pointer-state';
import {
  MAX_PIXEL_DIMENSION,
  MIN_PIXEL_DIMENSION,
  reviewPixelCanvasSize,
  type PixelCanvasSizeReview,
} from '../pixel-project-sizing';

function resizeConsequence(review: PixelCanvasSizeReview): { title: string; details: string[] } {
  if (review.change === 'unchanged') {
    return {
      title: 'Unchanged',
      details: ['The draft matches the committed canvas, so Resize is unavailable.'],
    };
  }
  const details = ['The top-left anchor stays fixed; existing pixels are never resampled or moved.'];
  if (review.widthChange === 'shrink') details.push('Width shrinks: pixels beyond the new right edge are cropped.');
  if (review.widthChange === 'expand') details.push('Width expands: transparent space is added at the right edge.');
  if (review.heightChange === 'shrink') details.push('Height shrinks: pixels beyond the new bottom edge are cropped.');
  if (review.heightChange === 'expand') details.push('Height expands: transparent space is added at the bottom edge.');
  details.push('Undo restores the previous complete canvas.');
  return { title: 'Resize ready', details };
}

export function PixelCanvasSizeControls({
  sprite,
  width,
  height,
  onWidthChange,
  onHeightChange,
  onResize,
  pending = false,
  resizeButtonRef,
}: {
  sprite: Pick<PixelSprite, 'id' | 'width' | 'height'>;
  width: string;
  height: string;
  onWidthChange: (value: string) => void;
  onHeightChange: (value: string) => void;
  onResize: (width: number, height: number, button?: HTMLButtonElement) => void;
  resizeButtonRef?: RefObject<HTMLButtonElement | null>;
  pending?: boolean;
}) {
  const review = reviewPixelCanvasSize(sprite, width, height);
  const consequence = resizeConsequence(review);
  return <section className="pixel-size-editor" aria-label="Sprite canvas size decision" aria-busy={pending}>
    <div className="section-heading">
      <span>Sprite canvas</span>
      <small>Top-left anchor</small>
    </div>
    <div className="pixel-size-review" aria-label="Current and drafted sprite dimensions">
      <div>
        <small>Current canvas</small>
        <strong>{review.currentWidth} × {review.currentHeight} px</strong>
        <span>Committed sprite dimensions</span>
      </div>
      <div className={`is-${review.change}`}>
        <small>Draft canvas</small>
        <strong>{review.draftWidth} × {review.draftHeight} px</strong>
        <span>{consequence.title}</span>
      </div>
    </div>
    <div className="pixel-size-fields">
      <label>
        <span>Draft width</span>
        <input
          aria-label="Sprite canvas width"
          type="number"
          min={MIN_PIXEL_DIMENSION}
          max={MAX_PIXEL_DIMENSION}
          value={width}
          readOnly={pending}
          onChange={(event) => { if (event?.defaultPrevented) return; return onWidthChange(event.target.value); }}
        />
      </label>
      <span aria-hidden="true">×</span>
      <label>
        <span>Draft height</span>
        <input
          aria-label="Sprite canvas height"
          type="number"
          min={MIN_PIXEL_DIMENSION}
          max={MAX_PIXEL_DIMENSION}
          value={height}
          readOnly={pending}
          onChange={(event) => { if (event?.defaultPrevented) return; return onHeightChange(event.target.value); }}
        />
      </label>
      <button
        type="button"
        ref={resizeButtonRef}
        aria-disabled={pending || review.change === 'unchanged'}
        onClick={(event) => { if (event?.defaultPrevented) return; if (!pending && review.change !== 'unchanged') onResize(review.draftWidth, review.draftHeight, event.currentTarget); }}
      >
        <Maximize2 aria-hidden="true" />
        <span>{pending ? 'Resizing…' : 'Resize'}</span>
      </button>
    </div>
    <div className={`pixel-size-consequence is-${review.change}`} role="status">
      <strong>{consequence.title}</strong>
      {consequence.details.map((detail) => <span key={detail}>{detail}</span>)}
      {review.normalized && <small>Draft inputs resolve to whole pixels between 1 and 8192 before resize.</small>}
    </div>
  </section>;
}

export function PixelCanvasSizeEditor({
  sprite,
  onResize,
  resizeButtonRef,
  draftVersion,
}: {
  sprite: PixelSprite;
  onResize: (width: number, height: number, button?: HTMLButtonElement) => Promise<boolean> | boolean | undefined;
  resizeButtonRef?: RefObject<HTMLButtonElement | null>;
  draftVersion?: RefObject<{ version: number }>;
}) {
  const [draft, setDraft, draftRef] = usePointerState({ width: String(sprite.width), height: String(sprite.height) });
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const setField = (field: 'width' | 'height', value: string) => {
    if (!mounted.current || pendingRef.current) return;
    if (draftVersion) draftVersion.current.version++;
    setDraft((current) => ({ ...current, [field]: value })); setError(undefined);
  };
  const resize = async (button?: HTMLButtonElement) => {
    if (!mounted.current || pendingRef.current) return;
    const review = reviewPixelCanvasSize(sprite, draftRef.current.width, draftRef.current.height);
    if (review.change === 'unchanged') return;
    setPending(true); setError(undefined);
    let confirmed = false;
    try {
      confirmed = Boolean(await (button ? onResize(review.draftWidth, review.draftHeight, button) : onResize(review.draftWidth, review.draftHeight)));
      if (!mounted.current) return;
      if (confirmed) setDraft({ width: String(review.draftWidth), height: String(review.draftHeight) });
      else setError('The resize was not applied. Your draft is retained.');
    } catch {
      if (mounted.current) setError('The resize could not be confirmed. Check the current canvas before trying again.');
    } finally { if (mounted.current && !confirmed) setPending(false); }
  };
  return <><PixelCanvasSizeControls
    sprite={sprite}
    width={draft.width}
    height={draft.height}
    pending={pending}
    resizeButtonRef={resizeButtonRef}
    onWidthChange={(value) => setField('width', value)}
    onHeightChange={(value) => setField('height', value)}
    onResize={(_width, _height, button) => void resize(button)}
  />{error && <p role="alert">{error}</p>}</>;
}

export function PixelCreationSizeReview({
  kind,
  width,
  height,
}: {
  kind: 'sprite' | 'project';
  width: number;
  height: number;
}) {
  const label = kind === 'project' ? 'Starting sprite canvas' : 'Sprite canvas';
  return <section className="pixel-creation-size-review" aria-label="Pixel canvas creation review">
    <small>{label}</small>
    <strong>{width} × {height} px</strong>
    <span>A new indexed canvas is created at these exact dimensions; no existing artwork is resized.</span>
  </section>;
}

export function TilemapStorageChoice({
  context = 'creation',
  pending = false,
  infinite,
  width,
  height,
  tileWidth,
  tileHeight,
  orientation,
  onChange,
}: {
  context?: 'creation' | 'existing';
  pending?: boolean;
  infinite: boolean;
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  orientation: 'orthogonal' | 'isometric';
  onChange: (infinite: boolean) => void;
}) {
  const existing = context === 'existing';
  const radioName = existing ? 'existing-map-storage' : 'new-tilemap-storage';
  const descriptionPrefix = existing ? 'existing-map-storage' : 'new-tilemap-storage';
  const reviewId = `${descriptionPrefix}-geometry-review`;
  const extentLabel = existing ? 'current' : 'initial';
  return <fieldset className={`tilemap-storage-choice${existing ? ' map-geometry-storage-choice' : ''}`} aria-busy={pending || undefined}>
    <legend>{existing ? 'Map storage and view mode' : 'Map extent and storage'}</legend>
    <div className="tilemap-storage-options">
      <label className={!infinite ? 'is-selected' : undefined}>
        <input
          type="radio"
          name={radioName}
          checked={!infinite}
          aria-disabled={pending || undefined}
          aria-busy={pending || undefined}
          onClick={(event) => { if (pending) event.preventDefault(); }}
          onKeyDown={(event) => { if (pending && event.key !== 'Tab') event.preventDefault(); }}
          aria-label={existing ? 'Use finite map mode' : 'Use finite tilemap storage'}
          aria-describedby={`${descriptionPrefix}-finite-description ${reviewId}`}
          onChange={(event) => { if (event?.defaultPrevented) return; if (!pending) onChange(false); }}
        />
        <span>
          <strong>Finite map</strong>
          <small id={`${descriptionPrefix}-finite-description`}>{existing
            ? `${width} × ${height} current cells form the complete addressed map. Painting stays inside these bounds.`
            : `${width} × ${height} addressed cells. Painting stays inside the configured bounds.`}</small>
        </span>
        <span className="tilemap-storage-state" aria-hidden="true">
          {!infinite && <Check />}
          {!infinite ? 'Selected' : 'Available'}
        </span>
      </label>
      <label className={infinite ? 'is-selected' : undefined}>
        <input
          type="radio"
          name={radioName}
          checked={infinite}
          aria-disabled={pending || undefined}
          aria-busy={pending || undefined}
          onClick={(event) => { if (pending) event.preventDefault(); }}
          onKeyDown={(event) => { if (pending && event.key !== 'Tab') event.preventDefault(); }}
          aria-label={existing ? 'Use sparse infinite map mode' : 'Use sparse infinite tilemap storage'}
          aria-describedby={`${descriptionPrefix}-infinite-description ${reviewId}`}
          onChange={(event) => { if (event?.defaultPrevented) return; if (!pending) onChange(true); }}
        />
        <span>
          <strong>Sparse infinite map</strong>
          <small id={`${descriptionPrefix}-infinite-description`}>{existing
            ? `The ${width} × ${height} current extent remains the initial view; painted regions beyond it use 32 × 32 chunks.`
            : `Starts at ${width} × ${height} cells; painted regions beyond it use 32 × 32 chunks.`}</small>
        </span>
        <span className="tilemap-storage-state" aria-hidden="true">
          {infinite && <Check />}
          {infinite ? 'Selected' : 'Available'}
        </span>
      </label>
    </div>
    <p className="tilemap-storage-review" id={reviewId}>
      <strong>{existing ? 'Current map geometry' : 'Configured map'}</strong>
      <span>{orientation === 'orthogonal' ? 'Orthogonal' : 'Isometric'} · {width} × {height} {extentLabel} cells · {tileWidth} × {tileHeight} px tiles</span>
    </p>
  </fieldset>;
}
