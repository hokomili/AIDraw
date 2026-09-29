import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

/** Restore only focus lost with a removed row, without changing selection. */
export function useLayerListFocus(scope: string, orderedIds: readonly string[], selectedId: string | undefined, buttons: RefObject<Map<string, HTMLButtonElement>>) {
  const focused = useRef<{ scope: string; id: string; index: number; element: HTMLElement } | undefined>(undefined);
  useLayoutEffect(() => {
    const previous = focused.current;
    if (!previous) return;
    if (previous.scope !== scope) { focused.current = undefined; return; }
    if (previous.element.isConnected) return;
    focused.current = undefined;
    if (document.activeElement !== document.body) return;
    const id = selectedId && orderedIds.includes(selectedId) ? selectedId
      : orderedIds.includes(previous.id) ? previous.id
        : orderedIds[Math.max(0, Math.min(previous.index, orderedIds.length - 1))];
    const target = buttons.current.get(id);
    if (!target?.isConnected) return;
    target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  return (id: string) => ({
    onFocusCapture: (event: FocusEvent<HTMLDivElement>) => {
      focused.current = { scope, id, index: orderedIds.indexOf(id), element: event.target as HTMLElement };
    },
    onBlurCapture: (event: FocusEvent<HTMLDivElement>) => {
      if (focused.current?.element === event.target && event.target.isConnected) focused.current = undefined;
    },
  });
}
