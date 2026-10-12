import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import type { PixelDocument, PixelSprite } from '@aidraw/core';
import { SpriteFrameThumbnail } from './SpriteFrameThumbnail';
import { EntryDialog } from './EditorDialog';
import { AnimationFrameTagMembership } from './AnimationTagTimeline';
import { animationTagMembershipSummary, type AnimationTagFrameMembership } from '../animation-tag-timeline';
import { animationFrameNavigationIndex } from '../frame-navigation';
import { menuTypeahead, type MenuTypeaheadState } from '../popover-navigation';

const MAX_VISIBLE_SPRITE_FRAMES = 64;

interface FrameJumpRequest {
  sequence: number;
  spriteId: string;
  frameIds: string[];
  initialValue: string;
}

interface SpriteFrameStripProps {
  sprite: PixelSprite;
  palette: PixelDocument['palette'];
  activeFrameId?: string;
  memberships: AnimationTagFrameMembership[];
  addButtonRef?: RefObject<HTMLButtonElement | null>;
  editPending?: boolean;
  onSelect(frameId: string): void;
  onEditProperties(frameId: string): void;
  onAdd(linked: boolean, button?: HTMLButtonElement): void;
}

export function SpriteFrameStrip({ sprite, palette, activeFrameId, memberships, addButtonRef, editPending = false, onSelect, onEditProperties, onAdd }: SpriteFrameStripProps) {
  const helpId = useId();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const buttonRefLeases = useRef(new Map<string, object>());
  const buttonRefLease = {};
  const focusedButton = useRef<HTMLButtonElement | null>(null);
  const pendingFocus = useRef<{ id: string; source: HTMLButtonElement; sprite: PixelSprite; pageNavigation?: boolean } | undefined>(undefined);
  const active = useRef(true);
  const currentSprite = useRef(sprite);
  const previousSelection = useRef<{ spriteId: string; frameId: string | undefined } | undefined>(undefined);
  const [pagesUsed, setPagesUsed] = useState(false);
  const search = useRef<MenuTypeaheadState>({ query: '', at: 0 });
  const selectedId = sprite.frameIds.includes(activeFrameId ?? '') ? activeFrameId : sprite.frameIds[0];
  const selectedIndex = Math.max(0, sprite.frameIds.indexOf(selectedId ?? ''));
  const pageStart = Math.floor(selectedIndex / MAX_VISIBLE_SPRITE_FRAMES) * MAX_VISIBLE_SPRITE_FRAMES;
  const visibleFrameIds = sprite.frameIds.slice(pageStart, pageStart + MAX_VISIBLE_SPRITE_FRAMES);
  const jumpButton = useRef<HTMLButtonElement | null>(null);
  const frameJumpRequest = useRef<FrameJumpRequest | undefined>(undefined);
  const frameJumpSequence = useRef(0);
  const [frameJump, setFrameJump] = useState<FrameJumpRequest>();
  const jumpLease = Symbol('frame jump render');
  const currentJumpLease = useRef(jumpLease);
  // Each committed render retires older jump callbacks, without resetting the draft.
  useLayoutEffect(() => { currentJumpLease.current = jumpLease; }, [jumpLease]);

  useLayoutEffect(() => { active.current = true; return () => { active.current = false; pendingFocus.current = undefined; frameJumpRequest.current = undefined; }; }, []);
  useLayoutEffect(() => { currentSprite.current = sprite; }, [sprite]);

  useLayoutEffect(() => {
    const selected = selectedId ? buttons.current.get(selectedId) : undefined;
    let revealSelected = previousSelection.current?.spriteId !== sprite.id || previousSelection.current?.frameId !== selectedId;
    previousSelection.current = { spriteId: sprite.id, frameId: selectedId };
    const request = pendingFocus.current;
    pendingFocus.current = undefined;
    if (request) {
      if (focusedButton.current === request.source) focusedButton.current = null;
      const ownsFocus = document.activeElement === request.source || (!request.source.isConnected && document.activeElement === document.body);
      if (document.hasFocus() && request.sprite === sprite && request.id === selectedId && ownsFocus && selected?.isConnected && (!request.pageNavigation || selected.ownerDocument === document)) { selected.focus({ preventScroll: true }); revealSelected = true; }
    }
    // Removing the focused frame must not strand keyboard users on the body.
    else if (focusedButton.current && !focusedButton.current.isConnected) {
      focusedButton.current = null;
      if (document.hasFocus() && document.activeElement === document.body && selected?.isConnected) { selected.focus({ preventScroll: true }); revealSelected = true; }
    }
    if (revealSelected) selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId, sprite]);

  const isCurrent = () => active.current && currentSprite.current === sprite;
  const isFrameButton = (id: string, source: HTMLButtonElement | undefined) => isCurrent() && Boolean(source?.isConnected) && buttons.current.get(id) === source;
  const select = (id: string) => { if (isCurrent()) { search.current = { query: '', at: 0 }; pendingFocus.current = undefined; onSelect(id); } };
  const edit = (id: string) => { if (isCurrent()) { search.current = { query: '', at: 0 }; pendingFocus.current = undefined; onEditProperties(id); } };
  const selectPage = (id: string | undefined, event?: MouseEvent<HTMLButtonElement>) => { if (id && isCurrent() && !event?.defaultPrevented) { if (!isCurrent()) return; setPagesUsed(true); select(id); } };

  const openFrameJump = (event: MouseEvent<HTMLButtonElement>) => {
    if (!isCurrent() || currentJumpLease.current !== jumpLease || event.defaultPrevented || !sprite.frameIds.length || frameJumpRequest.current) return;
    if (!isCurrent() || currentJumpLease.current !== jumpLease) return;
    const source = event.currentTarget;
    if (!source.isConnected || source.ownerDocument !== document || jumpButton.current !== source) return;
    const request = { sequence: ++frameJumpSequence.current, spriteId: sprite.id, frameIds: [...sprite.frameIds], initialValue: String(selectedIndex + 1) };
    frameJumpRequest.current = request;
    setPagesUsed(true); setFrameJump(request);
  };
  const closeFrameJump = (request: FrameJumpRequest) => {
    if (!active.current || frameJumpRequest.current !== request) return;
    frameJumpRequest.current = undefined; setFrameJump(undefined);
  };
  const validateFrameJump = (request: FrameJumpRequest, value: string) => {
    if (!active.current || frameJumpRequest.current !== request || sprite.id !== request.spriteId || sprite.frameIds.length !== request.frameIds.length || sprite.frameIds.some((id, index) => id !== request.frameIds[index])) return 'The animation frame order changed. Close and reopen Go to frame.';
    const number = Number(value.trim());
    if (!/^\d+$/u.test(value.trim()) || !Number.isSafeInteger(number) || number < 1 || number > request.frameIds.length) return `Enter a whole frame number from 1 through ${request.frameIds.length}.`;
    return undefined;
  };

  const navigate = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (!isCurrent() || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!isCurrent()) return;
    if (!event.currentTarget?.isConnected || buttons.current.get(id) !== event.currentTarget) return;
    if (!event.currentTarget.ownerDocument.hasFocus() || event.currentTarget.ownerDocument.activeElement !== event.currentTarget) return;
    const index = sprite.frameIds.indexOf(id);
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      const source = event.currentTarget;
      if (event.shiftKey || index < 0 || event.target !== source || source.ownerDocument !== document || document.activeElement !== source || !document.hasFocus()) return;
      event.preventDefault(); event.stopPropagation();
      search.current = { query: '', at: 0 };
      if (pendingFocus.current?.pageNavigation && pendingFocus.current.source === source) return;
      const page = Math.floor(index / MAX_VISIBLE_SPRITE_FRAMES);
      const lastPage = Math.floor((sprite.frameIds.length - 1) / MAX_VISIBLE_SPRITE_FRAMES);
      const nextPage = Math.max(0, Math.min(lastPage, page + (event.key === 'PageUp' ? -1 : 1)));
      if (nextPage === page) return;
      const nextId = sprite.frameIds[Math.min(sprite.frameIds.length - 1, nextPage * MAX_VISIBLE_SPRITE_FRAMES + index % MAX_VISIBLE_SPRITE_FRAMES)];
      pendingFocus.current = { id: nextId, source, sprite, pageNavigation: true };
      setPagesUsed(true); onSelect(nextId); return;
    }
    let next = animationFrameNavigationIndex(event.key, index, sprite.frameIds.length);
    if (next !== undefined || event.key === 'F2') {
      if (event.shiftKey) return;
      search.current = { query: '', at: 0 };
    } else {
      const match = menuTypeahead(event.key, index, sprite.frameIds.map((frameId, ordinal) => sprite.frames[frameId]?.name || `Frame ${ordinal + 1}`), search.current, event.timeStamp);
      if (!match) return;
      search.current = match.state;
      next = match.index;
    }
    if (event.key === 'F2') {
      event.preventDefault(); event.stopPropagation(); edit(id); return;
    }
    event.preventDefault(); event.stopPropagation();
    if (next === undefined) return;
    const nextId = sprite.frameIds[next];
    const target = buttons.current.get(nextId);
    pendingFocus.current = target?.isConnected ? undefined : { id: nextId, source: event.currentTarget, sprite };
    onSelect(nextId);
    if (target?.isConnected) {
      target.focus({ preventScroll: true });
      if (nextId === selectedId) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  return <div className="frame-strip-workspace" role="toolbar" aria-label="Animation frames" aria-describedby={helpId} onBlur={(event) => {
    if (isCurrent() && !event.currentTarget.contains(event.relatedTarget)) search.current = { query: '', at: 0 };
  }}>
    <span id={helpId} className="visually-hidden">{`Left and Right Arrow select a frame across pages. Home and End select the first or last frame in the animation. Page Up/Down select a frame on the adjacent page. Type a frame name to select a match, or repeat a letter to cycle matching names. F2 edits the focused frame name and duration. Selecting a frame pauses preview. Page controls select the first frame on the adjacent page.${sprite.frameIds.length > MAX_VISIBLE_SPRITE_FRAMES || pagesUsed ? ' Activate the frame count to go to a frame by number.' : ''}`}</span>
    {(sprite.frameIds.length > MAX_VISIBLE_SPRITE_FRAMES || pagesUsed) && <div className="frame-strip-pages" role="group" aria-label="Animation frame pages" onFocus={() => { if (isCurrent()) setPagesUsed(true); }}>
      <button ref={jumpButton} type="button" className="frame-jump-trigger" aria-label="Go to animation frame" title="Go to a frame by number" aria-haspopup="dialog" aria-expanded={Boolean(frameJump)} aria-disabled={!sprite.frameIds.length || undefined} onClick={openFrameJump}>
<small>Frames {visibleFrameIds.length ? pageStart + 1 : 0}–{pageStart + visibleFrameIds.length}<br />of {sprite.frameIds.length}</small>
      </button>
      <span><button type="button" aria-label="Previous animation frames" aria-disabled={pageStart === 0} onClick={(event) => { if (pageStart > 0) selectPage(sprite.frameIds[pageStart - MAX_VISIBLE_SPRITE_FRAMES], event); }}>‹</button>
      <button type="button" aria-label="Next animation frames" aria-disabled={pageStart + MAX_VISIBLE_SPRITE_FRAMES >= sprite.frameIds.length} onClick={(event) => selectPage(sprite.frameIds[pageStart + MAX_VISIBLE_SPRITE_FRAMES], event)}>›</button></span>
    </div>}
    <div className="frame-strip">
    {visibleFrameIds.map((id, pageIndex) => {
      const index = pageStart + pageIndex;
      const membership = memberships[index] ?? { count: 0, visibleSpans: [] };
      const summary = animationTagMembershipSummary(membership);
      const ordinal = `Frame ${index + 1}`;
      const name = sprite.frames[id]?.name;
      const label = name && name !== ordinal ? `${ordinal}: ${name}` : ordinal;
      return <button
        key={id}
        ref={(node) => { if (node) { buttonRefLeases.current.set(id, buttonRefLease); buttons.current.set(id, node); } else if (buttonRefLeases.current.get(id) === buttonRefLease) { buttonRefLeases.current.delete(id); buttons.current.delete(id); } }}
        type="button"
        aria-label={`${label}, ${sprite.frames[id]?.durationMs ?? 100} milliseconds. ${summary}`}
        aria-current={id === selectedId ? 'true' : undefined}
        aria-keyshortcuts="ArrowLeft ArrowRight Home End PageUp PageDown F2"
        tabIndex={id === selectedId ? 0 : -1}
        className={id === selectedId ? 'is-active' : ''}
        onFocus={(event) => { if (!isCurrent()) return; if (isFrameButton(id, event?.currentTarget) && document.hasFocus()) focusedButton.current = event.currentTarget; }}
        onBlur={(event) => { if (!isCurrent()) return; if (event.currentTarget.isConnected) { if (focusedButton.current === event.currentTarget) focusedButton.current = null; if (pendingFocus.current?.source === event.currentTarget) pendingFocus.current = undefined; } }}
        onKeyDown={(event) => navigate(event, id)}
        onClick={(event) => { if (!isCurrent()) return; if (!event?.defaultPrevented && isFrameButton(id, event?.currentTarget)) select(id); }}
        onDoubleClick={(event) => { if (!isCurrent()) return; if (!event?.defaultPrevented && isFrameButton(id, event?.currentTarget)) edit(id); }}
        title={`${label}. ${summary} Double-click or press F2 to edit name and duration.`}
      ><SpriteFrameThumbnail sprite={sprite} frameId={id} palette={palette} /><AnimationFrameTagMembership membership={membership} /><small>{index + 1}</small><em>{sprite.frames[id]?.durationMs ?? 100}ms</em></button>;
    })}
    <button key={JSON.stringify(['add'])} ref={addButtonRef} type="button" aria-label="Add frame" aria-disabled={editPending || undefined} aria-busy={editPending || undefined} className="add-frame" title={editPending ? 'Waiting for frame edit' : 'Add frame after active (Alt: linked cel)'} onClick={(event) => { if (!isCurrent() || editPending) return; if (!event?.defaultPrevented && isCurrent() && !editPending) { pendingFocus.current = undefined; onAdd(event.altKey, event.currentTarget); } }}>+</button>
    </div>
    {frameJump && <EntryDialog key={frameJump.sequence} title="Go to frame" description={`Choose a frame from 1 through ${frameJump.frameIds.length}. Go pauses preview.`} label="Frame number" initialValue={frameJump.initialValue} submitLabel="Go" validate={(value) => validateFrameJump(frameJump, value)} returnFocusRef={jumpButton} onClose={() => closeFrameJump(frameJump)} onSubmit={(value) => {
      if (!isCurrent() || currentJumpLease.current !== jumpLease || validateFrameJump(frameJump, value)) return;
      select(frameJump.frameIds[Number(value.trim()) - 1]);
      closeFrameJump(frameJump);
    }} />}
  </div>;
}
