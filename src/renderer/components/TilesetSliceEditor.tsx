import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PixelDocument, PixelSprite, PixelTileset } from '@aidraw/core';

import {
  planTilesetReslice,
  type TilesetMetadataRemap,
  type TilesetResliceImpact,
  type TilesetSliceLayout,
} from '../../common/tileset-reslice';
import { drawSpriteThumbnail } from '../canvas/pixel-bitmap';
import { usePointerState } from '../canvas/use-pointer-state';
import { tilesetSliceReviewIdentity, type SliceDraft } from './tileset-slice-review';

interface TilesetSliceEditorProps {
  palette: PixelDocument['palette'];
  tileset: PixelTileset;
  sourceSprite?: PixelSprite;
  selectedTileId: number;
  onCommit: (tileset: PixelTileset, selectedTileId: number, impact: TilesetResliceImpact) => Promise<boolean>;
}

function draftFor(tileset: PixelTileset): SliceDraft {
  return {
    tileWidth: String(tileset.tileWidth),
    tileHeight: String(tileset.tileHeight),
    margin: String(tileset.margin),
    spacing: String(tileset.spacing),
  };
}

function parsedLayout(draft: SliceDraft): TilesetSliceLayout {
  if (Object.values(draft).some((value) => !value.trim())) throw new Error('Enter all four slice values before reviewing the new grid.');
  return {
    tileWidth: Number(draft.tileWidth),
    tileHeight: Number(draft.tileHeight),
    margin: Number(draft.margin),
    spacing: Number(draft.spacing),
  };
}

function totalLoss(impact: TilesetResliceImpact): number {
  return impact.droppedMetadataTiles + impact.droppedAnimationFrames + impact.droppedCollisionShapes + impact.droppedCustomProperties + impact.droppedWangColors + impact.droppedWangTiles;
}

export type TilesetSliceReviewResult =
  | { kind: 'error'; message: string }
  | { kind: 'plan'; columns: number; rows: number; impact: TilesetResliceImpact };

export interface TilesetSliceReviewProps {
  result: TilesetSliceReviewResult;
  remap: TilesetMetadataRemap;
  layoutChanged: boolean;
  draftChanged: boolean;
  requiresAcknowledgement: boolean;
  acknowledged: boolean;
  pending?: boolean;
  onRemapChange: (remap: TilesetMetadataRemap) => void;
  onAcknowledgedChange: (acknowledged: boolean) => void;
  onReset: () => void;
  onApply: () => void;
  radioName: string;
}

export function TilesetSliceLegend({ id }: { id: string }) {
  return <ul className="slice-legend" id={id} aria-label="Slice preview overlay legend">
    <li><i className="current" aria-hidden="true" /><span><strong>Current grid</strong><small>Existing slice geometry</small></span></li>
    <li><i className="draft" aria-hidden="true" /><span><strong>Draft grid</strong><small>Proposed slice geometry</small></span></li>
    <li><i className="selected" aria-hidden="true" /><span><strong>Selected tile</strong><small>Current source rectangle</small></span></li>
  </ul>;
}

export function TilesetSliceReview({
  result,
  remap,
  layoutChanged,
  draftChanged,
  requiresAcknowledgement,
  acknowledged,
  pending = false,
  onRemapChange,
  onAcknowledgedChange,
  onReset,
  onApply,
  radioName,
}: TilesetSliceReviewProps) {
  const fieldSources = useRef(new Map<string, HTMLInputElement>());
  const fieldRefLeases = useRef(new Map<string, object>());
  const fieldRefLease = {};
  const currentLease = useRef(fieldRefLease);
  useLayoutEffect(() => { currentLease.current = fieldRefLease; });
  const ownsFieldSource = (readSource: () => HTMLInputElement, field: string) => {
    if (pending || currentLease.current !== fieldRefLease) return false;
    const source = readSource();
    return Boolean(source?.isConnected && fieldSources.current.get(field) === source && fieldRefLeases.current.get(field) === fieldRefLease);
  };
  const plan = result.kind === 'plan' ? result : undefined;
  const applyDisabled = !plan || !layoutChanged || (requiresAcknowledgement && !acknowledged);
  const resetDisabled = !layoutChanged && !draftChanged;
  return <>
    <fieldset className="tileset-remap-options">
      <legend>Metadata remap</legend>
      <label><input type="radio" name={radioName} aria-disabled={pending} checked={remap === 'source-position'} ref={(node) => { if (node) { fieldRefLeases.current.set('source-position', fieldRefLease); fieldSources.current.set('source-position', node); } else if (fieldRefLeases.current.get('source-position') === fieldRefLease) { fieldRefLeases.current.delete('source-position'); fieldSources.current.delete('source-position'); } }} onChange={(event) => { if (ownsFieldSource(() => event.currentTarget, 'source-position')) onRemapChange('source-position'); }} /><span><strong>Follow source positions</strong><small>Keep metadata on cells whose top-left source pixel still exists.</small></span></label>
      <label><input type="radio" name={radioName} aria-disabled={pending} checked={remap === 'tile-id'} ref={(node) => { if (node) { fieldRefLeases.current.set('tile-id', fieldRefLease); fieldSources.current.set('tile-id', node); } else if (fieldRefLeases.current.get('tile-id') === fieldRefLease) { fieldRefLeases.current.delete('tile-id'); fieldSources.current.delete('tile-id'); } }} onChange={(event) => { if (ownsFieldSource(() => event.currentTarget, 'tile-id')) onRemapChange('tile-id'); }} /><span><strong>Keep tile IDs</strong><small>Keep metadata on the same numbered tiles when those IDs still exist.</small></span></label>
    </fieldset>
    {result.kind === 'error'
      ? <p className="tileset-reslice-error" role="alert"><strong>Re-slice unavailable</strong><span>{result.message}</span></p>
      : <section className={`tileset-reslice-impact ${totalLoss(result.impact) > 0 ? 'has-loss' : ''}`} aria-label="Re-slice impact" role="status">
        <strong>Planned sheet: {result.columns} × {result.rows} · {result.columns * result.rows} tiles</strong>
        <dl>
          <div><dt>Metadata tiles</dt><dd>{result.impact.preservedMetadataTiles} of {result.impact.metadataTiles} preserved</dd></div>
          <div><dt>Moved metadata</dt><dd>{result.impact.reframedMetadataTiles} reframed · {result.impact.remappedMetadataTileIds} renumbered</dd></div>
          <div><dt>Dropped metadata</dt><dd>{result.impact.droppedMetadataTiles} tiles · {result.impact.droppedAnimationFrames} animation frames · {result.impact.droppedCollisionShapes} collisions · {result.impact.droppedCustomProperties} properties · {result.impact.droppedWangColors} Wang colors · {result.impact.droppedWangTiles} Wang assignments</dd></div>
        </dl>
      </section>}
    {requiresAcknowledgement && <label className="tileset-reslice-ack"><input type="checkbox" aria-disabled={pending} checked={acknowledged} ref={(node) => { if (node) { fieldRefLeases.current.set('acknowledged', fieldRefLease); fieldSources.current.set('acknowledged', node); } else if (fieldRefLeases.current.get('acknowledged') === fieldRefLease) { fieldRefLeases.current.delete('acknowledged'); fieldSources.current.delete('acknowledged'); } }} onChange={(event) => { if (ownsFieldSource(() => event.currentTarget, 'acknowledged')) onAcknowledgedChange(event.currentTarget.checked); }} /><span><strong>Review required</strong><small>I reviewed how this re-slice moves or drops metadata.</small></span></label>}
    <div className="tileset-reslice-actions"><button type="button" aria-disabled={pending || resetDisabled} data-review-unavailable={resetDisabled || undefined} onClick={() => { if (!pending && !resetDisabled) onReset(); }}>Reset</button><button type="button" className="primary" aria-disabled={pending || applyDisabled} data-review-unavailable={applyDisabled || undefined} onClick={() => { if (!pending && !applyDisabled) onApply(); }}>{pending ? 'Applying re-slice…' : 'Apply re-slice'}</button></div>
  </>;
}

export function TilesetSliceEditor({ palette, tileset, sourceSprite, selectedTileId, onCommit }: TilesetSliceEditorProps) {
  const committedDraft = useMemo(() => draftFor(tileset), [tileset]);
  const sourceKey = tilesetSliceReviewIdentity(tileset, sourceSprite, committedDraft, 'source-position');
  const [editedDraft, setDraft, draftRef] = usePointerState<{ sourceKey: string; fields: SliceDraft } | undefined>(undefined);
  const draft = editedDraft?.fields ?? committedDraft;
  const draftIsStale = Boolean(editedDraft && editedDraft.sourceKey !== sourceKey);
  const [remap, setRemap, remapRef] = usePointerState<TilesetMetadataRemap>('source-position');
  const [acknowledgedReview, setAcknowledgedReview, acknowledgedReviewRef] = usePointerState<string | undefined>(undefined);
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [commitError, setCommitError] = useState<string>();
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const sourceRef = useRef(sourceKey);
  useLayoutEffect(() => { sourceRef.current = sourceKey; }, [sourceKey]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fieldSources = useRef(new Map<keyof SliceDraft, HTMLInputElement>());
  const fieldRefLeases = useRef(new Map<keyof SliceDraft, object>());
  const fieldRefLease = {};
  const ownsFieldSource = (source: HTMLInputElement, field: keyof SliceDraft) => Boolean(source?.isConnected && fieldSources.current.get(field) === source);
  const patternId = useId().replaceAll(':', '');
  const legendId = `${patternId}-legend`;

  const previewSize = useMemo(() => {
    if (!sourceSprite) return undefined;
    const scale = Math.min(1, 384 / sourceSprite.width, 220 / sourceSprite.height);
    return { width: Math.max(1, Math.round(sourceSprite.width * scale)), height: Math.max(1, Math.round(sourceSprite.height * scale)) };
  }, [sourceSprite]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceSprite || !previewSize) return;
    canvas.width = previewSize.width;
    canvas.height = previewSize.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    drawSpriteThumbnail(context, sourceSprite, sourceSprite.frameIds[0], palette, previewSize.width, previewSize.height);
  }, [palette, previewSize, sourceSprite]);

  const planned = useMemo(() => {
    if (draftIsStale) return { error: 'The tileset or source sprite changed. Your slice values are retained; Reset loads the current geometry before reviewing again.' } as const;
    if (!sourceSprite) return { error: 'The source sprite is missing, so this tileset cannot be re-sliced safely.' } as const;
    try {
      return { plan: planTilesetReslice(tileset, { width: sourceSprite.width, height: sourceSprite.height }, parsedLayout(draft), remap) } as const;
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'The requested slice is invalid.' } as const;
    }
  }, [draft, draftIsStale, remap, sourceSprite, tileset]);
  const plan = 'plan' in planned ? planned.plan : undefined;
  const draftChanged = Boolean(editedDraft);
  const layoutChanged = Boolean(plan && (plan.tileset.tileWidth !== tileset.tileWidth || plan.tileset.tileHeight !== tileset.tileHeight || plan.tileset.margin !== tileset.margin || plan.tileset.spacing !== tileset.spacing || plan.tileset.columns !== tileset.columns || plan.tileset.rows !== tileset.rows));
  const requiresAcknowledgement = Boolean(plan && (plan.impact.reframedMetadataTiles > 0 || plan.impact.remappedMetadataTileIds > 0 || totalLoss(plan.impact) > 0));
  // Bind the acknowledgement to the reviewed inputs in the same render. An
  // external source/metadata change must disable Apply before any effect runs.
  const reviewIdentity = tilesetSliceReviewIdentity(tileset, sourceSprite, draft, remap);
  const renderedReview = useRef(reviewIdentity);
  useLayoutEffect(() => { renderedReview.current = reviewIdentity; }, [reviewIdentity]);
  const currentReview = () => mounted.current && !draftIsStale && sourceRef.current === sourceKey && renderedReview.current === reviewIdentity
    && tilesetSliceReviewIdentity(tileset, sourceSprite, draftRef.current?.fields ?? committedDraft, remapRef.current) === reviewIdentity;
  const acknowledged = acknowledgedReview === reviewIdentity;
  const setAcknowledged = (value: boolean) => { if (!pendingRef.current && currentReview()) setAcknowledgedReview(value ? reviewIdentity : undefined); };

  const selectedTile = tileset.tiles[selectedTileId] ?? {
    sourceX: tileset.margin + selectedTileId % tileset.columns * (tileset.tileWidth + tileset.spacing),
    sourceY: tileset.margin + Math.floor(selectedTileId / tileset.columns) * (tileset.tileHeight + tileset.spacing),
  };
  const draftTileset = plan?.tileset ?? tileset;
  const currentGridWidth = tileset.columns * (tileset.tileWidth + tileset.spacing) - tileset.spacing;
  const currentGridHeight = tileset.rows * (tileset.tileHeight + tileset.spacing) - tileset.spacing;
  const draftGridWidth = draftTileset.columns * (draftTileset.tileWidth + draftTileset.spacing) - draftTileset.spacing;
  const draftGridHeight = draftTileset.rows * (draftTileset.tileHeight + draftTileset.spacing) - draftTileset.spacing;
  const setField = (field: keyof SliceDraft, readValue: () => string) => { if (!mounted.current || sourceRef.current !== sourceKey || pendingRef.current) return; const value = readValue(); setDraft((current) => ({ sourceKey: current?.sourceKey ?? sourceKey, fields: { ...(current?.fields ?? committedDraft), [field]: value } })); setAcknowledgedReview(undefined); setCommitError(undefined); };
  const apply = async () => {
    if (pendingRef.current || !currentReview() || !plan || !layoutChanged || (requiresAcknowledgement && acknowledgedReviewRef.current !== reviewIdentity)) return;
    const nextSelected = plan.mapTileId(selectedTileId) ?? Math.min(selectedTileId, plan.tileset.columns * plan.tileset.rows - 1);
    setPending(true); setCommitError(undefined);
    try {
      const confirmed = await onCommit(plan.tileset, nextSelected, plan.impact);
      if (mounted.current) {
        if (confirmed) { setDraft(undefined); setAcknowledgedReview(undefined); }
        else setCommitError('The re-slice was not applied. Your draft and review are retained.');
      }
    }
    catch { if (mounted.current) setCommitError('The re-slice could not be confirmed. Check the tileset before trying again.'); }
    finally { if (mounted.current) setPending(false); }
  };

  return <div className="tileset-slice-editor" aria-busy={pending}>
    <div className="section-heading"><span>Source-sheet slicing</span><small>Preview before apply</small></div>
    {sourceSprite && previewSize && <>
      <div className="tileset-sheet-preview" role="img" aria-label={`Source sprite with current and draft ${tileset.name} crop grids`} aria-describedby={legendId} style={{ aspectRatio: `${sourceSprite.width} / ${sourceSprite.height}` }}>
        <canvas ref={canvasRef} />
        <svg viewBox={`0 0 ${sourceSprite.width} ${sourceSprite.height}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <pattern id={`${patternId}-current`} x={tileset.margin} y={tileset.margin} width={tileset.tileWidth + tileset.spacing} height={tileset.tileHeight + tileset.spacing} patternUnits="userSpaceOnUse"><rect width={tileset.tileWidth} height={tileset.tileHeight} className="current-slice-cell" /></pattern>
            <pattern id={`${patternId}-draft`} x={draftTileset.margin} y={draftTileset.margin} width={draftTileset.tileWidth + draftTileset.spacing} height={draftTileset.tileHeight + draftTileset.spacing} patternUnits="userSpaceOnUse"><rect width={draftTileset.tileWidth} height={draftTileset.tileHeight} className="draft-slice-cell" /></pattern>
          </defs>
          <rect x={tileset.margin} y={tileset.margin} width={currentGridWidth} height={currentGridHeight} fill={`url(#${patternId}-current)`} />
          {plan && <rect x={draftTileset.margin} y={draftTileset.margin} width={draftGridWidth} height={draftGridHeight} fill={`url(#${patternId}-draft)`} />}
          {selectedTile && <rect x={selectedTile.sourceX} y={selectedTile.sourceY} width={tileset.tileWidth} height={tileset.tileHeight} className="selected-slice-cell" />}
        </svg>
      </div>
      <TilesetSliceLegend id={legendId} />
    </>}
    <div className="tileset-slice-grid">
      <label className="field"><span>Tile width</span><input type="number" min="1" step="1" readOnly={pending} value={draft.tileWidth} ref={(node) => { if (node) { fieldRefLeases.current.set('tileWidth', fieldRefLease); fieldSources.current.set('tileWidth', node); } else if (fieldRefLeases.current.get('tileWidth') === fieldRefLease) { fieldRefLeases.current.delete('tileWidth'); fieldSources.current.delete('tileWidth'); } }} onChange={(event) => { if (!ownsFieldSource(event.currentTarget, 'tileWidth')) return; setField('tileWidth', () => event.currentTarget.value); }} /></label>
      <label className="field"><span>Tile height</span><input type="number" min="1" step="1" readOnly={pending} value={draft.tileHeight} ref={(node) => { if (node) { fieldRefLeases.current.set('tileHeight', fieldRefLease); fieldSources.current.set('tileHeight', node); } else if (fieldRefLeases.current.get('tileHeight') === fieldRefLease) { fieldRefLeases.current.delete('tileHeight'); fieldSources.current.delete('tileHeight'); } }} onChange={(event) => { if (!ownsFieldSource(event.currentTarget, 'tileHeight')) return; setField('tileHeight', () => event.currentTarget.value); }} /></label>
      <label className="field"><span>Margin</span><input type="number" min="0" step="1" readOnly={pending} value={draft.margin} ref={(node) => { if (node) { fieldRefLeases.current.set('margin', fieldRefLease); fieldSources.current.set('margin', node); } else if (fieldRefLeases.current.get('margin') === fieldRefLease) { fieldRefLeases.current.delete('margin'); fieldSources.current.delete('margin'); } }} onChange={(event) => { if (!ownsFieldSource(event.currentTarget, 'margin')) return; setField('margin', () => event.currentTarget.value); }} /></label>
      <label className="field"><span>Spacing</span><input type="number" min="0" step="1" readOnly={pending} value={draft.spacing} ref={(node) => { if (node) { fieldRefLeases.current.set('spacing', fieldRefLease); fieldSources.current.set('spacing', node); } else if (fieldRefLeases.current.get('spacing') === fieldRefLease) { fieldRefLeases.current.delete('spacing'); fieldSources.current.delete('spacing'); } }} onChange={(event) => { if (!ownsFieldSource(event.currentTarget, 'spacing')) return; setField('spacing', () => event.currentTarget.value); }} /></label>
    </div>
    <TilesetSliceReview
      result={'error' in planned
        ? { kind: 'error', message: planned.error ?? 'The requested slice is invalid.' }
        : { kind: 'plan', columns: planned.plan.tileset.columns, rows: planned.plan.tileset.rows, impact: planned.plan.impact }}
      remap={remap}
      layoutChanged={layoutChanged}
      draftChanged={draftChanged}
      requiresAcknowledgement={requiresAcknowledgement}
      acknowledged={acknowledged}
      pending={pending}
      onRemapChange={(nextRemap) => { if (!mounted.current || sourceRef.current !== sourceKey || pendingRef.current) return; setRemap(nextRemap); setAcknowledgedReview(undefined); setCommitError(undefined); }}
      onAcknowledgedChange={setAcknowledged}
      onReset={() => { if (!mounted.current || sourceRef.current !== sourceKey || pendingRef.current) return; setDraft(undefined); setAcknowledgedReview(undefined); setCommitError(undefined); }}
      onApply={apply}
      radioName={`${patternId}-remap`}
    />
    {commitError && <p className="tileset-reslice-error" role="alert">{commitError}</p>}
  </div>;
}
