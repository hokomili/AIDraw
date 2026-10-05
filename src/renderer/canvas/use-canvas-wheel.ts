import { useLayoutEffect, useRef, type RefObject } from 'react';

/** Canvas navigation owns accepted wheel input, including browser zoom/scroll cancellation. */
export function useCanvasWheel(canvasRef: RefObject<HTMLCanvasElement | null>, onWheel: (event: WheelEvent) => boolean, canvasAvailable = true) {
  const handler = useRef(onWheel);
  useLayoutEffect(() => { handler.current = onWheel; }, [onWheel]);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvasAvailable || !canvas) return;
    let active = true;
    const navigate = (event: WheelEvent) => {
      if (!active || !handler.current(event)) return;
      event.preventDefault(); event.stopPropagation();
    };
    // React's delegated wheel listener is passive; this canvas-owned listener
    // must cancel the browser default after accepting a navigation action.
    canvas.addEventListener('wheel', navigate, { passive: false });
    return () => { active = false; canvas.removeEventListener('wheel', navigate); };
  }, [canvasRef, canvasAvailable]);
}
