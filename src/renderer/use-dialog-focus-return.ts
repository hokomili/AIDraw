import { useEffect, useState, type RefObject } from 'react';

export function useDialogFocusReturn(surfaceRef: RefObject<HTMLElement | null>, fallbackRef?: RefObject<HTMLElement | null>): void {
  // Capture during the opening render, before React focuses an autofocus child.
  const [opener] = useState(() => typeof document !== 'undefined'
    && document.activeElement instanceof HTMLElement ? document.activeElement : undefined);

  useEffect(() => {
    const surface = surfaceRef.current;
    const fallback = fallbackRef?.current;
    return () => {
      // Strict Mode replays effects while the dialog remains mounted.
      if (!surface || surface.isConnected) return;
      const active = surface.ownerDocument.activeElement;
      // A newer control/dialog owns focus once it has received it.
      if (active && active !== surface.ownerDocument.body && active.isConnected && !surface.contains(active)) return;
      const target = opener?.isConnected ? opener : fallback;
      if (target?.isConnected) target.focus({ preventScroll: true });
    };
  }, [opener, surfaceRef, fallbackRef]);
}
