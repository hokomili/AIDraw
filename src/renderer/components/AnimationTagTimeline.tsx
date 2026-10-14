import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { animationTagDirectionLabel, animationTagFocusIndex, animationTagMembershipSummary, animationTagRangeLabel, type AnimationTagFrameMembership } from '../animation-tag-timeline';
import { menuTypeahead, type MenuTypeaheadState } from '../popover-navigation';

const MAX_VISIBLE_ANIMATION_TAGS = 64;

export function AnimationFrameTagMembership({ membership }: { membership: AnimationTagFrameMembership }) {
  if (!membership.count) return null;
  return <span className="frame-tag-membership" aria-hidden="true" title={animationTagMembershipSummary(membership)}>
    {membership.visibleSpans.map((span) => <span key={span.tag.id} className="frame-tag-marker" style={{ '--tag-color': span.tag.color } as CSSProperties} />)}
    {membership.count > membership.visibleSpans.length && <span className="frame-tag-more">+{membership.count - membership.visibleSpans.length}</span>}
  </span>;
}

export function AnimationTagStrip({
  spans,
  activeFrameIndex,
  selectedTagId,
  onSelect,
  onEdit,
  emptyFocusRef,
}: {
  spans: PixelAnimationTagSpan[];
  activeFrameIndex: number;
  selectedTagId?: string;
  onSelect: (tagId?: string) => void;
  onEdit: (tagId: string) => void;
  emptyFocusRef?: RefObject<HTMLButtonElement | null>;
}) {
  const helpId = useId();
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const buttonRefLeases = useRef(new Map<string, object>());
  const buttonRefLease = {};
  const focusedButton = useRef<HTMLButtonElement | null>(null);
  const pendingFocus = useRef<{ id: string; source: HTMLButtonElement; spans: PixelAnimationTagSpan[]; pageNavigation?: boolean } | undefined>(undefined);
  const active = useRef(true);
  const currentSpans = useRef(spans);
  const currentSelectedTagId = useRef(selectedTagId);
  const [rovingTagId, setRovingTagId] = useState(() => spans.some((span) => span.tag.id === selectedTagId) ? selectedTagId : spans[0]?.tag.id);
  const [pagesUsed, setPagesUsed] = useState(false);
  const search = useRef<MenuTypeaheadState>({ query: '', at: 0 });

  const resolvedRovingTagId = spans.some((span) => span.tag.id === rovingTagId)
    ? rovingTagId
    : spans.some((span) => span.tag.id === selectedTagId) ? selectedTagId : spans[0]?.tag.id;
  const rovingIndex = Math.max(0, spans.findIndex((span) => span.tag.id === resolvedRovingTagId));
  const pageStart = Math.floor(rovingIndex / MAX_VISIBLE_ANIMATION_TAGS) * MAX_VISIBLE_ANIMATION_TAGS;
  const visibleSpans = spans.slice(pageStart, pageStart + MAX_VISIBLE_ANIMATION_TAGS);

  useLayoutEffect(() => { active.current = true; return () => { active.current = false; pendingFocus.current = undefined; }; }, []);
  useLayoutEffect(() => { currentSpans.current = spans; currentSelectedTagId.current = selectedTagId; }, [spans, selectedTagId]);

  useLayoutEffect(() => {
    const request = pendingFocus.current;
    pendingFocus.current = undefined;
    if (request) {
      if (focusedButton.current === request.source) focusedButton.current = null;
      const ownsFocus = document.activeElement === request.source || (!request.source.isConnected && document.activeElement === document.body);
      const target = buttonRefs.current.get(request.id);
      if (document.hasFocus() && request.spans === spans && request.id === resolvedRovingTagId && ownsFocus && target?.isConnected && (!request.pageNavigation || target.ownerDocument === document)) {
        target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    } else if (focusedButton.current && !focusedButton.current.isConnected) {
      focusedButton.current = null;
      if (!document.hasFocus() || document.activeElement !== document.body) return;
      const target = resolvedRovingTagId ? buttonRefs.current.get(resolvedRovingTagId) : emptyFocusRef?.current;
      if (target?.isConnected) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }, [resolvedRovingTagId, spans, emptyFocusRef]);

  const isCurrent = () => active.current && currentSpans.current === spans;
  const isTagButton = (id: string, source: HTMLButtonElement | undefined) => isCurrent() && Boolean(source?.isConnected) && isCurrent() && buttonRefs.current.get(id) === source && isCurrent();
  const edit = (tagId: string) => { if (isCurrent()) { search.current = { query: '', at: 0 }; if (!isCurrent()) return; pendingFocus.current = undefined; if (!isCurrent()) return; onEdit(tagId); } };
  const page = (start: number, event?: MouseEvent<HTMLButtonElement>) => {
    if (!isCurrent() || event?.defaultPrevented || !isCurrent() || start < 0 || start >= spans.length) return;
    search.current = { query: '', at: 0 }; pendingFocus.current = undefined; setPagesUsed(true); setRovingTagId(spans[start].tag.id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, tagId: string) => {
    if (!isCurrent() || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!isCurrent()) return;
    if (!event.currentTarget?.isConnected || !isCurrent() || buttonRefs.current.get(tagId) !== event.currentTarget) return;
    if (!isCurrent()) return;
    if (!event.currentTarget.ownerDocument.hasFocus() || !isCurrent() || event.currentTarget.ownerDocument.activeElement !== event.currentTarget) return;
    if (!isCurrent()) return;
    const currentIndex = spans.findIndex((span) => span.tag.id === tagId);
    if (!isCurrent()) return;
    const pageKey = event.key === 'PageUp' || event.key === 'PageDown';
    if (!isCurrent()) return;
    if (pageKey) {
      const source = event.currentTarget;
      if (!isCurrent()) return;
      if (event.shiftKey || currentIndex < 0 || event.target !== source || source.ownerDocument !== document || document.activeElement !== source || !document.hasFocus()) return;
      if (!isCurrent()) return;
      event.preventDefault(); event.stopPropagation();
      if (!isCurrent()) return;
      search.current = { query: '', at: 0 };
      if (!isCurrent()) return;
      if (pendingFocus.current?.pageNavigation && pendingFocus.current.source === source) return;
      if (!isCurrent()) return;
      const pageIndex = Math.floor(currentIndex / MAX_VISIBLE_ANIMATION_TAGS);
      const lastPage = Math.floor((spans.length - 1) / MAX_VISIBLE_ANIMATION_TAGS);
      const nextPage = Math.max(0, Math.min(lastPage, pageIndex + (event.key === 'PageUp' ? -1 : 1)));
      if (!isCurrent()) return;
      if (nextPage === pageIndex) return;
      const nextId = spans[Math.min(spans.length - 1, nextPage * MAX_VISIBLE_ANIMATION_TAGS + currentIndex % MAX_VISIBLE_ANIMATION_TAGS)].tag.id;
      if (!isCurrent()) return;
      pendingFocus.current = { id: nextId, source, spans, pageNavigation: true };
      if (!isCurrent()) return;
      setPagesUsed(true); setRovingTagId(nextId); return;
    }
    let nextIndex = animationTagFocusIndex(event.key, currentIndex, spans.length);
    if (!isCurrent()) return;
    if (nextIndex !== undefined || event.key === 'F2') {
      if (!isCurrent()) return;
      if (event.shiftKey) return;
      if (!isCurrent()) return;
      search.current = { query: '', at: 0 };
    } else {
      const match = menuTypeahead(event.key, currentIndex, spans.map((span) => span.tag.name), search.current, event.timeStamp);
      if (!match) return;
      search.current = match.state;
      nextIndex = match.index;
    }
    if (!isCurrent()) return;
    if (event.key === 'F2') {
      if (!isCurrent()) return;
      event.preventDefault(); event.stopPropagation();
      edit(tagId);
      return;
    }
    event.preventDefault(); event.stopPropagation();
    if (!isCurrent()) return;
    if (nextIndex === undefined) return;
    const nextId = spans[nextIndex].tag.id;
    if (!isCurrent()) return;
    const target = buttonRefs.current.get(nextId);
    pendingFocus.current = target?.isConnected ? undefined : { id: nextId, source: event.currentTarget, spans };
    setRovingTagId(nextId);
    if (target?.isConnected) {
      target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  if (!spans.length && !pagesUsed) return null;
  return <div className="timeline-tags-workspace" role="toolbar" aria-label="Independent animation tags" aria-describedby={helpId} onBlur={(event) => {
    if (isCurrent() && !event.currentTarget.contains(event.relatedTarget) && isCurrent()) search.current = { query: '', at: 0 };
  }}>
    <span id={helpId} className="timeline-tags-help">Each tag is an independent inclusive frame range. Left/Right or typing a name moves focus across pages; repeat a letter to cycle matching names. Home/End goes to the first/last tag. Page Up/Down moves focus to the adjacent page. Enter/Space selects that tag for preview; F2 edits it. Page buttons only browse tags.</span>
    {(spans.length > MAX_VISIBLE_ANIMATION_TAGS || pagesUsed) && <div className="timeline-tag-pages" role="group" aria-label="Animation tag pages" onFocus={() => { if (isCurrent()) setPagesUsed(true); }}>
      <button type="button" aria-label="Previous animation tags" aria-disabled={pageStart === 0} onClick={(event) => page(pageStart - MAX_VISIBLE_ANIMATION_TAGS, event)}>‹</button>
      <small>{visibleSpans.length ? pageStart + 1 : 0}–{pageStart + visibleSpans.length} / {spans.length}</small>
      <button type="button" aria-label="Next animation tags" aria-disabled={pageStart + MAX_VISIBLE_ANIMATION_TAGS >= spans.length} onClick={(event) => page(pageStart + MAX_VISIBLE_ANIMATION_TAGS, event)}>›</button>
    </div>}
    <div className="timeline-tags">
    {visibleSpans.map((span) => {
      const selected = selectedTagId === span.tag.id;
      const containsActiveFrame = activeFrameIndex >= span.fromIndex && activeFrameIndex <= span.toIndex;
      const direction = animationTagDirectionLabel(span.tag.direction);
      const range = animationTagRangeLabel(span);
      const accessibleName = `${span.tag.name}, tag ${span.order + 1} of ${spans.length}, ${range}, ${direction}${containsActiveFrame ? ', includes the active frame' : ''}`;
      return <button
        key={span.tag.id}
        ref={(node) => { if (node) { buttonRefLeases.current.set(span.tag.id, buttonRefLease); buttonRefs.current.set(span.tag.id, node); } else if (buttonRefLeases.current.get(span.tag.id) === buttonRefLease) { buttonRefLeases.current.delete(span.tag.id); buttonRefs.current.delete(span.tag.id); } }}
        type="button"
        aria-label={accessibleName}
        aria-pressed={selected}
        aria-keyshortcuts="ArrowLeft ArrowRight Home End PageUp PageDown F2"
        tabIndex={resolvedRovingTagId === span.tag.id ? 0 : -1}
        className={[selected ? 'is-active' : '', containsActiveFrame ? 'contains-active-frame' : ''].filter(Boolean).join(' ')}
        style={{ '--tag-color': span.tag.color } as CSSProperties}
        onFocus={(event) => { if (isTagButton(span.tag.id, event?.currentTarget) && document.hasFocus() && isCurrent()) { focusedButton.current = event.currentTarget; setRovingTagId(span.tag.id); } }}
        onBlur={(event) => { if (isCurrent() && event.currentTarget.isConnected && isCurrent()) { if (focusedButton.current === event.currentTarget && isCurrent()) focusedButton.current = null; if (pendingFocus.current?.source === event.currentTarget && isCurrent()) pendingFocus.current = undefined; } }}
        onKeyDown={(event) => handleKeyDown(event, span.tag.id)}
        onClick={(event) => { if (!event?.defaultPrevented && isTagButton(span.tag.id, event?.currentTarget)) { search.current = { query: '', at: 0 }; pendingFocus.current = undefined; onSelect(currentSelectedTagId.current === span.tag.id ? undefined : span.tag.id); } }}
        onDoubleClick={(event) => { if (!event?.defaultPrevented && isTagButton(span.tag.id, event?.currentTarget)) edit(span.tag.id); }}
        title={`Select ${accessibleName}. Double-click or press F2 to edit this exact tag.`}
      >
        <span className="timeline-tag-name">{span.tag.name}</span>
        <span className="timeline-tag-range">{range} · {direction}</span>
      </button>;
    })}
    </div>
  </div>;
}
