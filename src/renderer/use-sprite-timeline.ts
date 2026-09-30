import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { SpriteFramePropertiesDraft } from '../common/sprite-frame-properties';

interface SpriteTimelineState {
  frameId?: string;
  playing: boolean;
  playDirection: 1 | -1;
  propertiesDraft?: SpriteFramePropertiesDraft;
}

function initialTimeline(scope: string, firstFrameId?: string) {
  return { scope, identity: {}, playbackIntent: {}, state: { frameId: firstFrameId, playing: false, playDirection: 1 } as SpriteTimelineState };
}

/** Timeline drafts belong to one visit to an exact document/asset/source sprite. */
export function useSpriteTimeline(scope: string, frameIds: readonly string[]) {
  const [stored, setStored] = useState(() => initialTimeline(scope, frameIds[0]));
  const scoped = stored.scope === scope ? stored : initialTimeline(scope, frameIds[0]);
  const current = scoped.state.propertiesDraft && !frameIds.includes(scoped.state.propertiesDraft.frameId)
    ? { ...scoped, state: { ...scoped.state, propertiesDraft: undefined } }
    : scoped;
  // Reset before committing children, so a reused frame ID cannot display another
  // sprite's properties draft or briefly run its playback. A return is a new visit.
  // Deleting a properties target dismisses it permanently, including across Undo.
  if (current !== stored) setStored(current);
  const playback = useRef<{ identity: object; playing: boolean; frameId?: string; frameIds: readonly string[] } | undefined>(undefined);
  useLayoutEffect(() => {
    playback.current = { identity: current.identity, playing: current.state.playing, frameId: current.state.frameId, frameIds: [...frameIds] };
    return () => { playback.current = undefined; };
  }, [current.identity, current.state.playing, current.state.frameId, frameIds]);
  const readPlaying = useCallback(() => playback.current?.identity === current.identity ? playback.current.playing : undefined, [current.identity]);
  const readFrameId = useCallback(() => {
    const committed = playback.current;
    if (committed?.identity !== current.identity) return undefined;
    return committed.frameIds.includes(committed.frameId ?? '') ? committed.frameId : committed.frameIds[0];
  }, [current.identity]);
  const update = useCallback((patch: Partial<SpriteTimelineState>) => {
    if (playback.current?.identity !== current.identity) return;
    // A pause/play pair may be batched into the same rendered playing value.
    // Keep its latest intent immediate and give the resumed timer a new owner.
    const playbackIntent = patch.playing !== undefined ? {} : undefined;
    playback.current = { ...playback.current,
      ...(patch.playing !== undefined ? { playing: patch.playing } : {}),
      ...('frameId' in patch ? { frameId: patch.frameId } : {}),
    };
    setStored((latest) => latest.identity === current.identity ? { ...latest, playbackIntent: playbackIntent ?? latest.playbackIntent, state: { ...latest.state, ...patch } } : latest);
  }, [current.identity]);
  return { ...current.state, playbackIntent: current.playbackIntent, readPlaying, readFrameId, update };
}
