import { useCallback, useState } from 'react';
import type { SpriteFrameDurationDraft } from '../common/sprite-frame-duration';

interface SpriteTimelineState {
  frameId?: string;
  playing: boolean;
  playDirection: 1 | -1;
  durationDraft?: SpriteFrameDurationDraft;
}

function initialTimeline(scope: string, firstFrameId?: string) {
  return { scope, identity: {}, state: { frameId: firstFrameId, playing: false, playDirection: 1 } as SpriteTimelineState };
}

/** Timeline drafts belong to one visit to an exact document/asset/source sprite. */
export function useSpriteTimeline(scope: string, frameIds: readonly string[]) {
  const [stored, setStored] = useState(() => initialTimeline(scope, frameIds[0]));
  const scoped = stored.scope === scope ? stored : initialTimeline(scope, frameIds[0]);
  const current = scoped.state.durationDraft && !frameIds.includes(scoped.state.durationDraft.frameId)
    ? { ...scoped, state: { ...scoped.state, durationDraft: undefined } }
    : scoped;
  // Reset before committing children, so a reused frame ID cannot display another
  // sprite's duration draft or briefly run its playback. A return is a new visit.
  // Deleting a duration target dismisses it permanently, including across Undo.
  if (current !== stored) setStored(current);
  const update = useCallback((patch: Partial<SpriteTimelineState>) => {
    setStored((latest) => latest.identity === current.identity ? { ...latest, state: { ...latest.state, ...patch } } : latest);
  }, [current.identity]);
  return { ...current.state, update };
}
