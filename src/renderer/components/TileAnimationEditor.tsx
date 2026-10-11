import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Pause, Play, Plus, Trash2 } from 'lucide-react';
import type { PixelDocument, PixelTileset, TileDefinition } from '@aidraw/core';

import { moveTileAnimationFrame, resolveTilesetTileSource, type TileAnimationFrame } from '../../common/tile-animation';
import { drawSpriteRegionThumbnail } from '../canvas/pixel-bitmap';
import { usePointerState } from '../canvas/use-pointer-state';
import { ConfirmedNumberInput } from './ConfirmedNumberInput';
import { CollectionTileIdInput } from './CollectionTileIdInput';
import { menuFocusIndex } from '../popover-navigation';

const MAX_VISIBLE_TILE_ANIMATION_FRAMES = 64;
function sameAnimation(left: TileAnimationFrame[], right: TileAnimationFrame[]) {
  return left.length === right.length && left.every((frame, index) => frame.tileId === right[index].tileId && frame.durationMs === right[index].durationMs);
}

interface TileAnimationEditorProps {
  document: PixelDocument;
  tileset: PixelTileset;
  tile: TileDefinition;
  tileCount: number;
  availableTileIds?: number[];
  pending?: boolean;
  onChange: (animation: TileAnimationFrame[], label: string) => Promise<boolean> | boolean | undefined;
}

function TileAnimationPreview({ document, tileset, tile }: Pick<TileAnimationEditorProps, 'document' | 'tileset' | 'tile'>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const frames = tile.animation.length ? tile.animation : [{ tileId: tile.id, durationMs: 100 }];
  const [frameIndex, setFrameIndex] = useState(0);
  const [transport, setTransport] = useState(() => ({ playing: tile.animation.length > 1 && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches }));
  const [transportUsed, setTransportUsed] = useState(false);
  const transportRef = useRef(transport);
  const mounted = useRef(true);
  const playing = transport.playing;
  const stopTimer = useCallback(() => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = undefined;
  }, []);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; stopTimer(); }; }, [stopTimer]);
  useLayoutEffect(() => { transportRef.current = transport; }, [transport]);
  const activeIndex = Math.min(frameIndex, frames.length - 1);
  const displayedFrame = useRef(activeIndex);
  const frameCount = useRef(tile.animation.length);
  useLayoutEffect(() => { displayedFrame.current = activeIndex; frameCount.current = tile.animation.length; }, [activeIndex, tile.animation.length]);
  useLayoutEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!media) return;
    let active = true;
    const pauseForReducedMotion = () => {
      if (!active || !mounted.current || !media.matches || !transportRef.current.playing) return;
      stopTimer(); setFrameIndex(displayedFrame.current);
      const next = { playing: false }; transportRef.current = next; setTransport(next);
    };
    pauseForReducedMotion();
    media.addEventListener?.('change', pauseForReducedMotion);
    return () => { active = false; media.removeEventListener?.('change', pauseForReducedMotion); };
  }, [stopTimer]);
  const frame = frames[activeIndex];
  const source = useMemo(() => {
    try { return resolveTilesetTileSource(document, tileset, frame.tileId); }
    catch { return undefined; }
  }, [document, frame.tileId, tileset]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = source?.rect.width ?? tileset.tileWidth;
    const height = source?.rect.height ?? tileset.tileHeight;
    const scale = Math.min(1, 40 / width, 40 / height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!source) return;
    drawSpriteRegionThumbnail(context, source.sprite, source.sprite.frameIds[0], document.palette, source.rect, canvas.width, canvas.height);
  }, [document.palette, source, tileset.tileHeight, tileset.tileWidth]);

  useLayoutEffect(() => {
    if (!transport.playing || transportRef.current !== transport || tile.animation.length < 2) return undefined;
    let active = true;
    const timeout = window.setTimeout(() => {
      if (!active || !mounted.current || transportRef.current !== transport || timerRef.current !== timeout) return;
      timerRef.current = undefined;
      setFrameIndex((activeIndex + 1) % tile.animation.length);
    }, Math.min(frame.durationMs, 2_147_483_647));
    timerRef.current = timeout;
    return () => { active = false; if (timerRef.current === timeout) stopTimer(); };
  }, [activeIndex, frame.durationMs, transport, tile.animation.length, stopTimer]);

  const togglePlayback = (event?: MouseEvent<HTMLButtonElement>) => {
    if (!mounted.current || frameCount.current < 2 || event?.defaultPrevented) return;
    if (!mounted.current || frameCount.current < 2) return;
    setTransportUsed(true);
    stopTimer();
    // Pause freezes what the user saw, including over a queued timer update.
    if (transportRef.current.playing) setFrameIndex(displayedFrame.current);
    const next = { playing: !transportRef.current.playing };
    transportRef.current = next; setTransport(next);
  };

  return (
    <div className="tile-animation-preview">
      <div className="tile-animation-preview-stage">
        <canvas ref={canvasRef} role="img" aria-label={`Tile animation preview, frame ${activeIndex + 1}, tile ${frame.tileId}`} />
      </div>
      <div className="tile-animation-preview-copy">
        <strong>{tile.animation.length ? `Frame ${activeIndex + 1} of ${tile.animation.length}` : 'Static tile'}</strong>
        <small>{source ? `Tile ${frame.tileId} · ${source.rect.width} × ${source.rect.height}px${tile.animation.length ? ` · ${frame.durationMs} ms` : ''}` : 'Source sprite unavailable'}</small>
      </div>
      {(tile.animation.length > 1 || transportUsed) && <button type="button" title={tile.animation.length < 2 ? 'Animation preview needs at least two frames' : playing ? 'Pause animation preview' : 'Play animation preview'} aria-label={tile.animation.length < 2 ? 'Animation preview needs at least two frames' : playing ? 'Pause animation preview' : 'Play animation preview'} aria-disabled={tile.animation.length < 2 || undefined} onFocus={() => { if (mounted.current) setTransportUsed(true); }} onClick={togglePlayback}>{tile.animation.length > 1 && playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}<span>{tile.animation.length < 2 ? 'Static preview' : playing ? 'Pause preview' : 'Play preview'}</span></button>}
    </div>
  );
}

interface TileAnimationFrameManagerProps {
  tileId: number;
  animation: TileAnimationFrame[];
  tileCount: number;
  availableTileIds?: number[];
  preview: ReactNode;
  pending?: boolean;
  error?: string;
  dropFrameIndex?: number;
  canDropFrame: () => boolean;
  canNavigate?: () => boolean;
  onDropFrame: (index: number) => void;
  onDraggedFrameIndexChange: (index: number | undefined) => void;
  onDropFrameIndexChange: (index: number | undefined, expectedIndex?: number) => void;
  onChange: TileAnimationEditorProps['onChange'];
}

export function TileAnimationFrameManager({
  tileId,
  animation,
  tileCount,
  availableTileIds,
  preview,
  pending = false,
  error,
  dropFrameIndex,
  canDropFrame,
  canNavigate = () => true,
  onDropFrame,
  onDraggedFrameIndexChange,
  onDropFrameIndexChange,
  onChange,
}: TileAnimationFrameManagerProps) {
  const mounted = useRef(true);
  const currentAnimation = useRef(animation);
  const addFrameButton = useRef<HTMLButtonElement>(null);
  const frameList = useRef<HTMLDivElement>(null);
  const browseFramesButton = useRef<HTMLButtonElement>(null);
  const draftReaders = useRef(new Map<string, () => boolean>());
  const [requestedPageStart, setPageStart] = useState(0);
  const [pagesUsed, setPagesUsed] = useState(false);
  const [pageWarning, setPageWarning] = useState<string>();
  const lastPageStart = Math.max(0, Math.floor((animation.length - 1) / MAX_VISIBLE_TILE_ANIMATION_FRAMES) * MAX_VISIBLE_TILE_ANIMATION_FRAMES);
  const pageStart = Math.min(requestedPageStart, lastPageStart);
  const visibleFrames = animation.slice(pageStart, pageStart + MAX_VISIBLE_TILE_ANIMATION_FRAMES);
  const moveFocus = useRef<{ button: HTMLElement; list: Element; toIndex: number; direction: 'up' | 'down' | 'card'; confirmed?: boolean; before: TileAnimationFrame[]; after: TileAnimationFrame[]; pageNavigation?: boolean } | undefined>(undefined);
  const pageNavigationOwner = useRef<{ animation: TileAnimationFrame[]; pending: boolean; canNavigate: () => boolean } | undefined>(undefined);
  const [focusVersion, setFocusVersion] = useState(0);
  useLayoutEffect(() => { const readers = draftReaders.current; mounted.current = true; return () => { mounted.current = false; moveFocus.current = undefined; readers.clear(); }; }, []);
  useLayoutEffect(() => { currentAnimation.current = animation; }, [animation]);
  useLayoutEffect(() => {
    const owner = { animation, pending, canNavigate };
    pageNavigationOwner.current = owner;
    if (moveFocus.current?.pageNavigation && (moveFocus.current.before !== animation || pending || !canNavigate())) moveFocus.current = undefined;
    return () => { if (pageNavigationOwner.current === owner) pageNavigationOwner.current = undefined; };
  }, [animation, pending, canNavigate]);
  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    const { button, list, toIndex, direction, before, after, pageNavigation } = moveFocus.current;
    const ownsFocus = button.ownerDocument.activeElement === button || (!button.isConnected && button.ownerDocument.activeElement === button.ownerDocument.body);
    if (!button.ownerDocument.hasFocus() || !list.isConnected || !ownsFocus) { moveFocus.current = undefined; return; }
    if (!sameAnimation(animation, after)) {
      if (!sameAnimation(animation, before)) moveFocus.current = undefined;
      return;
    }
    if (pending || moveFocus.current.confirmed === false) return;
    moveFocus.current = undefined;
    const card = list.querySelectorAll<HTMLElement>('.tile-animation-frame-card')[toIndex - pageStart];
    const pageOwner = pageNavigationOwner.current;
    if (pageNavigation && (!pageOwner || pageOwner.animation !== before || currentAnimation.current !== before || pageOwner.pending || !pageOwner.canNavigate() || !card || card.dataset.frameIndex !== String(toIndex) || card.ownerDocument !== button.ownerDocument)) return;
    const action = direction === 'card' ? undefined : card?.querySelector<HTMLButtonElement>(`button[data-frame-move="${direction}"]`);
    const target = toIndex < 0 ? addFrameButton.current : action && !action.disabled ? action : card;
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [animation, focusVersion, pageStart, pending]);
  const isCurrent = () => mounted.current && currentAnimation.current === animation;
  const browseFrames = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isCurrent()) return;
    const source = event.currentTarget, list = frameList.current, dom = source.ownerDocument;
    if (event.defaultPrevented || !source.isConnected || source !== browseFramesButton.current || !dom.hasFocus() || dom.activeElement !== source || !list?.isConnected || list.ownerDocument !== dom || visibleFrames.length === 0) return;
    const target = list.querySelectorAll<HTMLElement>('.tile-animation-frame-card')[0];
    if (!target?.isConnected || target.ownerDocument !== dom || target.dataset.frameIndex !== String(pageStart)) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const navigateFrame = (event: KeyboardEvent<HTMLElement>, pageIndex: number) => {
    if (!isCurrent()) return;
    const source = event.currentTarget, list = frameList.current, dom = source.ownerDocument;
    if (!source.isConnected || event.target !== source || !dom.hasFocus() || dom.activeElement !== source || !list?.isConnected || list.ownerDocument !== dom || source.dataset.frameIndex !== String(pageStart + pageIndex) || list.querySelectorAll<HTMLElement>('.tile-animation-frame-card')[pageIndex] !== source || event.defaultPrevented || event.nativeEvent.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      const owner = pageNavigationOwner.current;
      if (!owner || owner.animation !== animation || owner.pending || !owner.canNavigate()) return;
      const consume = () => { event.preventDefault(); event.stopPropagation(); };
      if (moveFocus.current?.pageNavigation && moveFocus.current.button === source) { consume(); return; }
      const nextPage = Math.max(0, Math.min(lastPageStart, pageStart + (event.key === 'PageUp' ? -MAX_VISIBLE_TILE_ANIMATION_FRAMES : MAX_VISIBLE_TILE_ANIMATION_FRAMES)));
      if (nextPage === pageStart) { consume(); return; }
      if (!fieldsAreClear()) return;
      const toIndex = Math.min(nextPage + pageIndex, animation.length - 1);
      moveFocus.current = { button: source, list, toIndex, direction: 'card', confirmed: true, before: animation, after: animation, pageNavigation: true };
      setPagesUsed(true); setPageStart(nextPage);
      consume(); return;
    }
    const next = menuFocusIndex(event.key, pageIndex, visibleFrames.length);
    if (next === undefined) return;
    const target = list.querySelectorAll<HTMLElement>('.tile-animation-frame-card')[next];
    if (!target?.isConnected || target.ownerDocument !== dom || target.dataset.frameIndex !== String(pageStart + next)) return;
    event.preventDefault(); event.stopPropagation();
    if (target !== source) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  };
  const hasActiveDraft = () => [...draftReaders.current.values()].some((read) => read());
  const fieldsAreClear = () => {
    if (!hasActiveDraft()) { setPageWarning(undefined); return true; }
    setPageWarning('Finish or reset the edited value before changing pages, adding, reordering or deleting frames.'); return false;
  };
  const registerDraft = (key: string, read: () => boolean) => {
    draftReaders.current.set(key, read);
    return () => { if (draftReaders.current.get(key) === read) draftReaders.current.delete(key); };
  };
  const changePage = (next: number, event?: MouseEvent<HTMLButtonElement>) => {
    if (!isCurrent() || event?.defaultPrevented || pending || !canNavigate() || next < 0 || next > lastPageStart || next === pageStart || !fieldsAreClear()) return;
    moveFocus.current = undefined; setPagesUsed(true); setPageStart(next);
  };
  const addFrame = () => {
    if (!isCurrent() || pending || !canNavigate() || !fieldsAreClear()) return;
    void confirmStructuralEdit([...animation, { tileId, durationMs: 100 }], 'Add animated tile frame', animation.length, addFrameButton.current, frameList.current);
  };
  const moveFrame = async (fromIndex: number, toIndex: number, button: HTMLButtonElement) => {
    if (!isCurrent() || pending || !canNavigate() || fromIndex === toIndex || !fieldsAreClear()) return;
    const after = moveTileAnimationFrame(animation, fromIndex, toIndex);
    return confirmStructuralEdit(after, 'Reorder animated tile frames', toIndex, button, button.closest('.tile-animation-frame-list'), toIndex < fromIndex ? 'up' : 'down');
  };
  const endDrag = () => {
    if (!isCurrent()) return;
    onDraggedFrameIndexChange(undefined);
    onDropFrameIndexChange(undefined);
  };
  const startDrag = (event: DragEvent<HTMLElement>, index: number) => {
    if (event.defaultPrevented) return;
    if (!isCurrent() || pending || !canNavigate() || !fieldsAreClear()) { event.preventDefault(); return; }
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
    onDraggedFrameIndexChange(index);
  };
  const dropFrame = (event: DragEvent<HTMLElement>, toIndex: number) => {
    if (!isCurrent() || event.defaultPrevented || pending || !canDropFrame() || !fieldsAreClear()) { endDrag(); return; }
    event.preventDefault();
    onDropFrame(toIndex);
    endDrag();
  };
  const confirmStructuralEdit = async (after: TileAnimationFrame[], label: string, toIndex: number, button: HTMLButtonElement | null, list: Element | null, direction: 'up' | 'down' | 'card' = 'card') => {
    const request = button && button.ownerDocument.activeElement === button && list?.isConnected
      ? { button, list, toIndex, direction, confirmed: false, before: animation, after }
      : undefined;
    moveFocus.current = request;
    const applied = await onChange(after, label);
    if (!request || !button || moveFocus.current !== request) return;
    const ownsFocus = button.ownerDocument.activeElement === button || (!button.isConnected && button.ownerDocument.activeElement === button.ownerDocument.body);
    if (!applied || !button.ownerDocument.hasFocus() || !mounted.current || !list?.isConnected || !ownsFocus
      || (!sameAnimation(currentAnimation.current, animation) && !sameAnimation(currentAnimation.current, after))) { moveFocus.current = undefined; return; }
    request.confirmed = true;
    setPageStart(Math.floor(Math.max(0, request.toIndex) / MAX_VISIBLE_TILE_ANIMATION_FRAMES) * MAX_VISIBLE_TILE_ANIMATION_FRAMES);
    setFocusVersion((version) => version + 1);
  };
  const deleteFrame = (index: number, button: HTMLButtonElement) => {
    if (!isCurrent() || pending || !canNavigate() || !fieldsAreClear()) return;
    const after = animation.filter((_, frameIndex) => frameIndex !== index);
    return confirmStructuralEdit(after, 'Delete animated tile frame', Math.min(index, after.length - 1), button, button.closest('.tile-animation-frame-list'));
  };

  return (
    <div className="tile-animation-editor" aria-busy={pending}>
      <div className="section-heading tile-animation-heading">
        <span>Animation</span>
        <button ref={addFrameButton} type="button" className="tile-animation-add" aria-label={`Add animation frame for tile ${tileId}`} aria-disabled={pending} onBlur={(event) => { if (!moveFocus.current) return; if (event.currentTarget.isConnected && moveFocus.current?.button === event.currentTarget) moveFocus.current = undefined; }} onClick={addFrame}><Plus aria-hidden="true" /><span>Add frame</span></button>
        <button ref={browseFramesButton} type="button" className="tile-animation-add" aria-label={`Browse animation frames for tile ${tileId}`} aria-disabled={visibleFrames.length === 0 || undefined} onClick={browseFrames}>Browse frames</button>
      </div>
      {preview}
      {error && <p className="entry-dialog-error" role="alert">{error}</p>}
      {(animation.length > MAX_VISIBLE_TILE_ANIMATION_FRAMES || pagesUsed) && <div className="tile-animation-pages" role="group" aria-label="Tile animation pages" onFocus={() => { if (isCurrent()) setPagesUsed(true); }}>
        <small>Frames {visibleFrames.length ? pageStart + 1 : 0}–{pageStart + visibleFrames.length} of {animation.length}</small>
        <span><button type="button" aria-label="First tile animation page" aria-disabled={pending || pageStart === 0} onClick={(event) => changePage(0, event)}>First</button>
        <button type="button" aria-label="Previous tile animation page" aria-disabled={pending || pageStart === 0} onClick={(event) => changePage(pageStart - MAX_VISIBLE_TILE_ANIMATION_FRAMES, event)}>Previous</button>
        <button type="button" aria-label="Next tile animation page" aria-disabled={pending || pageStart === lastPageStart} onClick={(event) => changePage(pageStart + MAX_VISIBLE_TILE_ANIMATION_FRAMES, event)}>Next</button>
        <button type="button" aria-label="Last tile animation page" aria-disabled={pending || pageStart === lastPageStart} onClick={(event) => changePage(lastPageStart, event)}>Last</button></span>
      </div>}
      {pageWarning && <p className="entry-dialog-error" role="alert">{pageWarning}</p>}
      <p className="tile-animation-keyboard-note">Browse frames focuses the first frame on this page. Up/Down and Home/End browse frames; Page Up/Down change pages. Tab reaches their controls.</p>
      <div ref={frameList} className="tile-animation-frame-list" role="list" aria-label={`Animation frames for tile ${tileId}`} aria-description="Browse frames focuses the first frame on this page. Up/Down and Home/End browse frames; Page Up/Down change pages. Tab reaches their controls.">
        {visibleFrames.map((frame, pageIndex) => { const frameIndex = pageStart + pageIndex; return (
          <article
            className={`tile-animation-frame-card${dropFrameIndex === frameIndex ? ' is-drop-target' : ''}`}
            key={frameIndex}
            role="listitem"
            tabIndex={-1}
            aria-label={`Animation frame ${frameIndex + 1}, tile ${frame.tileId}, ${frame.durationMs} milliseconds`}
            onDragOver={(event) => {
              if (!isCurrent() || pending || !canDropFrame() || hasActiveDraft()) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              onDropFrameIndexChange(frameIndex);
            }}
            onDragLeave={(event) => {
              if (!isCurrent() || (event?.relatedTarget && event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) return;
              onDropFrameIndexChange(undefined, frameIndex);
            }}
            onDrop={(event) => dropFrame(event, frameIndex)}
            data-frame-index={frameIndex}
            onKeyDown={(event) => navigateFrame(event, pageIndex)}
            onBlur={(event) => { if (!moveFocus.current) return; if (event.currentTarget.isConnected && event.target === event.currentTarget && moveFocus.current?.pageNavigation && moveFocus.current.button === event.currentTarget) moveFocus.current = undefined; }}
          >
            <header className="tile-animation-frame-header">
              <span className="tile-animation-frame-identity"><strong>Frame {frameIndex + 1}</strong><small>Tile ID {frame.tileId} · {frame.durationMs} ms</small></span>
              <button type="button" className="tile-animation-drag-handle" draggable={!pending} aria-disabled={pending} aria-label={`Drag animation frame ${frameIndex + 1}`} title={`Drag animation frame ${frameIndex + 1} to reorder`} onDragStart={(event) => startDrag(event, frameIndex)} onDragEnd={endDrag}><GripVertical aria-hidden="true" /><span>Drag frame</span></button>
            </header>
            <div className="tile-animation-frame-fields">
              <label className="tile-animation-field">
                <span>Tile ID</span>
                {availableTileIds
                  ? <CollectionTileIdInput pending={pending} aria-label={`Animation frame ${frameIndex + 1} tile ID`} title="Existing collection tile ID" availableTileIds={availableTileIds} value={frame.tileId} registerDraft={(read) => registerDraft(`${frameIndex}:tile`, read)} onCommit={(tileId) => onChange(animation.map((entry, index) => index === frameIndex ? { ...entry, tileId } : entry), 'Edit animated tile frame')} />
                  : <ConfirmedNumberInput integer pending={pending} aria-label={`Animation frame ${frameIndex + 1} tile ID`} title="Tile ID" min={0} max={tileCount - 1} value={frame.tileId} registerDraft={(read) => registerDraft(`${frameIndex}:tile`, read)} onCommit={(tileId) => onChange(animation.map((entry, index) => index === frameIndex ? { ...entry, tileId } : entry), 'Edit animated tile frame')} />}
              </label>
              <label className="tile-animation-field">
                <span>Duration (ms)</span>
                <ConfirmedNumberInput key={frame.tileId} integer pending={pending} aria-label={`Animation frame ${frameIndex + 1} duration in milliseconds`} title="Duration (ms)" min={1} max={60_000} value={frame.durationMs} registerDraft={(read) => registerDraft(`${frameIndex}:duration`, read)} onCommit={(durationMs) => onChange(animation.map((entry, index) => index === frameIndex ? { ...entry, durationMs } : entry), 'Edit animated tile timing')} />
              </label>
            </div>
            <div className="tile-animation-frame-actions" role="group" aria-label={`Animation frame ${frameIndex + 1} actions`}>
              <button type="button" data-frame-move="up" aria-label={`Move animation frame ${frameIndex + 1} up`} disabled={frameIndex === 0} aria-disabled={pending} onBlur={(event) => { if (!moveFocus.current) return; if (event.currentTarget.isConnected && moveFocus.current?.button === event.currentTarget) moveFocus.current = undefined; }} onClick={(event) => { if (!isCurrent()) return; void moveFrame(frameIndex, frameIndex - 1, event.currentTarget); }}><ArrowUp aria-hidden="true" /><span>Move up</span></button>
              <button type="button" data-frame-move="down" aria-label={`Move animation frame ${frameIndex + 1} down`} disabled={frameIndex === animation.length - 1} aria-disabled={pending} onBlur={(event) => { if (!moveFocus.current) return; if (event.currentTarget.isConnected && moveFocus.current?.button === event.currentTarget) moveFocus.current = undefined; }} onClick={(event) => { if (!isCurrent()) return; void moveFrame(frameIndex, frameIndex + 1, event.currentTarget); }}><ArrowDown aria-hidden="true" /><span>Move down</span></button>
              <button type="button" className="tile-animation-delete" aria-disabled={pending} aria-label={`Delete animation frame ${frameIndex + 1}, tile ${frame.tileId}`} onBlur={(event) => { if (!moveFocus.current) return; if (event.currentTarget.isConnected && moveFocus.current?.button === event.currentTarget) moveFocus.current = undefined; }} onClick={(event) => { if (!isCurrent()) return; void deleteFrame(frameIndex, event.currentTarget); }}><Trash2 aria-hidden="true" /><span>Delete frame</span></button>
            </div>
          </article>
        ); })}
        {animation.length === 0 && <p className="tile-animation-empty" role="status">No animation frames. This tile remains static until a frame is added.</p>}
      </div>
    </div>
  );
}

export function TileAnimationEditor({ document, tileset, tile, tileCount, availableTileIds, pending: externalPending = false, onChange }: TileAnimationEditorProps) {
  const [dropTarget, setDropTarget] = useState<{ sourceKey: string; index: number }>();
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [failure, setFailure] = useState<{ sourceKey: string; message: string }>();
  const sourceKey = JSON.stringify([document.id, document.revision, tileset.id, tileset.revision, tile.id]);
  const ownerRef = useRef<{ mounted: boolean; sourceKey: string; drag?: { index: number; animation: TileAnimationFrame[]; commit: TileAnimationEditorProps['onChange'] } }>({ mounted: true, sourceKey });
  const externalPendingRef = useRef(externalPending);
  useLayoutEffect(() => {
    externalPendingRef.current = externalPending;
    if (externalPending) { ownerRef.current.drag = undefined; setDropTarget(undefined); }
  }, [externalPending]);
  useLayoutEffect(() => {
    const owner = ownerRef.current;
    owner.mounted = true; owner.sourceKey = sourceKey; owner.drag = undefined;
    return () => { owner.mounted = false; owner.drag = undefined; };
  }, [sourceKey]);
  const sourceIsCurrent = () => ownerRef.current.mounted && ownerRef.current.sourceKey === sourceKey;
  const confirm = async (animation: TileAnimationFrame[], label: string, commit = onChange): Promise<boolean> => {
    if (!sourceIsCurrent() || pendingRef.current || externalPendingRef.current) return false;
    setPending(true); setFailure(undefined);
    ownerRef.current.drag = undefined; setDropTarget(undefined);
    try {
      const applied = Boolean(await commit(animation, label));
      if (!applied && sourceIsCurrent()) setFailure({ sourceKey, message: 'The animation edit was not applied. Review the current frames before trying again.' });
      return applied;
    } catch {
      if (sourceIsCurrent()) setFailure({ sourceKey, message: 'The animation edit could not be confirmed. Check the current frames before trying again.' });
      return false;
    } finally { if (ownerRef.current.mounted) setPending(false); }
  };
  const currentDrag = () => {
    const owner = ownerRef.current;
    return owner.mounted && owner.sourceKey === sourceKey && !pendingRef.current && !externalPendingRef.current ? owner.drag : undefined;
  };
  const setDraggedFrameIndex = (index: number | undefined) => {
    const owner = ownerRef.current;
    if (!owner.mounted || owner.sourceKey !== sourceKey || pendingRef.current || externalPendingRef.current) return;
    owner.drag = index !== undefined && Number.isInteger(index) && index >= 0 && index < tile.animation.length
      ? { index, animation: tile.animation.map((frame) => ({ ...frame })), commit: onChange }
      : undefined;
  };
  const dropFrame = (index: number) => {
    const drag = currentDrag(); if (!drag) return;
    ownerRef.current.drag = undefined;
    if (!Number.isInteger(index) || index < 0 || index >= drag.animation.length || index === drag.index) return;
    void confirm(moveTileAnimationFrame(drag.animation, drag.index, index), 'Reorder animated tile frames', drag.commit);
  };
  return (
    <TileAnimationFrameManager
      key={JSON.stringify([document.id, tileset.id, tile.id])}
      tileId={tile.id}
      animation={tile.animation}
      tileCount={tileCount}
      availableTileIds={availableTileIds}
      preview={<TileAnimationPreview key={tile.id} document={document} tileset={tileset} tile={tile} />}
      dropFrameIndex={dropTarget?.sourceKey === sourceKey ? dropTarget.index : undefined}
      canDropFrame={() => Boolean(currentDrag())}
      canNavigate={() => sourceIsCurrent() && !pendingRef.current && !externalPendingRef.current && !ownerRef.current.drag}
      onDropFrame={dropFrame}
      onDraggedFrameIndexChange={setDraggedFrameIndex}
      onDropFrameIndexChange={(index, expectedIndex) => {
        const owner = ownerRef.current;
        if (!owner.mounted || owner.sourceKey !== sourceKey) return;
        setDropTarget((current) => {
          const live = ownerRef.current;
          if (!live.mounted || live.sourceKey !== sourceKey || (expectedIndex !== undefined && (current?.sourceKey !== sourceKey || current?.index !== expectedIndex))) return current;
          return currentDrag() && index !== undefined ? { sourceKey, index } : undefined;
        });
      }}
      pending={pending || externalPending}
      error={failure?.sourceKey === sourceKey ? failure.message : undefined}
      onChange={(animation, label) => confirm(animation, label)}
    />
  );
}
