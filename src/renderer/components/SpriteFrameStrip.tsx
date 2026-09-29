import { useId, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import type { PixelDocument, PixelSprite } from '@aidraw/core';
import { SpriteFrameThumbnail } from './SpriteFrameThumbnail';
import { AnimationFrameTagMembership } from './AnimationTagTimeline';
import { animationTagMembershipSummary, type AnimationTagFrameMembership } from '../animation-tag-timeline';
import { animationFrameNavigationIndex } from '../frame-navigation';

interface SpriteFrameStripProps {
  sprite: PixelSprite;
  palette: PixelDocument['palette'];
  activeFrameId?: string;
  memberships: AnimationTagFrameMembership[];
  addButtonRef?: RefObject<HTMLButtonElement | null>;
  onSelect(frameId: string): void;
  onEditProperties(frameId: string): void;
  onAdd(linked: boolean): void;
}

export function SpriteFrameStrip({ sprite, palette, activeFrameId, memberships, addButtonRef, onSelect, onEditProperties, onAdd }: SpriteFrameStripProps) {
  const helpId = useId();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const focusedButton = useRef<HTMLButtonElement | null>(null);
  const selectedId = sprite.frameIds.includes(activeFrameId ?? '') ? activeFrameId : sprite.frameIds[0];

  useLayoutEffect(() => {
    const selected = selectedId ? buttons.current.get(selectedId) : undefined;
    // Removing the focused frame must not strand keyboard users on the body.
    if (focusedButton.current && !focusedButton.current.isConnected) {
      focusedButton.current = null;
      if (document.activeElement === document.body && selected?.isConnected) selected.focus({ preventScroll: true });
    }
    selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId, sprite.frameIds]);

  const navigate = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'F2') {
      event.preventDefault(); event.stopPropagation(); onEditProperties(id); return;
    }
    const next = animationFrameNavigationIndex(event.key, sprite.frameIds.indexOf(id), sprite.frameIds.length);
    if (next === undefined) return;
    event.preventDefault(); event.stopPropagation();
    const nextId = sprite.frameIds[next];
    onSelect(nextId);
    buttons.current.get(nextId)?.focus({ preventScroll: true });
  };

  return <div className="frame-strip" role="toolbar" aria-label="Animation frames" aria-describedby={helpId}>
    <span id={helpId} className="visually-hidden">Left and Right Arrow select a frame. Home and End select the first or last frame. F2 edits the focused frame name and duration. Selecting a frame pauses preview.</span>
    {sprite.frameIds.map((id, index) => {
      const membership = memberships[index] ?? { count: 0, visibleSpans: [] };
      const summary = animationTagMembershipSummary(membership);
      const ordinal = `Frame ${index + 1}`;
      const name = sprite.frames[id]?.name;
      const label = name && name !== ordinal ? `${ordinal}: ${name}` : ordinal;
      return <button
        key={id}
        ref={(node) => { if (node) buttons.current.set(id, node); else buttons.current.delete(id); }}
        type="button"
        aria-label={`${label}, ${sprite.frames[id]?.durationMs ?? 100} milliseconds. ${summary}`}
        aria-current={id === selectedId ? 'true' : undefined}
        aria-keyshortcuts="ArrowLeft ArrowRight Home End F2"
        tabIndex={id === selectedId ? 0 : -1}
        className={id === selectedId ? 'is-active' : ''}
        onFocus={(event) => { focusedButton.current = event.currentTarget; }}
        onBlur={(event) => { if (event.currentTarget.isConnected) focusedButton.current = null; }}
        onKeyDown={(event) => navigate(event, id)}
        onClick={() => onSelect(id)}
        onDoubleClick={() => onEditProperties(id)}
        title={`${label}. ${summary} Double-click or press F2 to edit name and duration.`}
      ><SpriteFrameThumbnail sprite={sprite} frameId={id} palette={palette} /><AnimationFrameTagMembership membership={membership} /><small>{index + 1}</small><em>{sprite.frames[id]?.durationMs ?? 100}ms</em></button>;
    })}
    <button ref={addButtonRef} type="button" aria-label="Add frame" className="add-frame" title="Add frame (Alt: linked cel)" onClick={(event) => onAdd(event.altKey)}>+</button>
  </div>;
}
