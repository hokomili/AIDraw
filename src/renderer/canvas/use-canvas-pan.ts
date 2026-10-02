import { useCallback, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';

interface CanvasPan { x: number; y: number }

function initialPan(scope: string) {
  return { scope, identity: {}, pan: { x: 0, y: 0 } as CanvasPan };
}

/** Pan belongs to one visit to an exact canvas surface. */
export function useCanvasPan(scope: string) {
  const [stored, setStored] = useState(() => initialPan(scope));
  const current = stored.scope === scope ? stored : initialPan(scope);
  // Commit the new surface centered, without painting or publishing the old pan.
  if (current !== stored) setStored(current);
  const committed = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    committed.current = current.identity;
    return () => { committed.current = undefined; };
  }, [current.identity]);
  const setPan = useCallback((next: SetStateAction<CanvasPan>) => {
    if (committed.current !== current.identity) return;
    setStored((latest) => latest.identity === current.identity
      ? { ...latest, pan: typeof next === 'function' ? next(latest.pan) : next }
      : latest);
  }, [current.identity]);
  return [current.pan, setPan] as const;
}
