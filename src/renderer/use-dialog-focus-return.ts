import { useEffect, useState, type RefObject } from 'react';

export function useDialogFocusReturn(surfaceRef: RefObject<HTMLElement | null>): void {
  // Capture during the opening render, before React focuses an autofocus child.
  const [opener] = useState(() => typeof document !== 'undefined'
    && document.activeElement instanceof HTMLElement ? document.activeElement : undefined);

  useEffect(() => {
    const surface = surfaceRef.current;
    return () => {
      // Strict Mode replays effects while the dialog remains mounted.
      if (!surface?.isConnected && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener, surfaceRef]);
}
