import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

/** Recover focus lost with an input only to a current control in its scope. */
export function useRetiredInputFocus(scope: string, fallback: RefObject<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | null>) {
  const focused = useRef<{ scope: string; element: HTMLElement } | undefined>(undefined);
  const currentScope = useRef(scope);
  useLayoutEffect(() => () => { focused.current = undefined; }, []);
  useLayoutEffect(() => {
    currentScope.current = scope;
    const previous = focused.current;
    if (!previous) return;
    if (previous.scope !== scope) { focused.current = undefined; return; }
    if (previous.element.isConnected) return;
    focused.current = undefined;
    const dom = previous.element.ownerDocument, target = fallback.current;
    if (!dom.hasFocus() || dom.activeElement !== dom.body || !target?.isConnected || target.disabled || target.ownerDocument !== dom) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  return {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const element = event.currentTarget;
      if (scope === currentScope.current && element.isConnected && element.ownerDocument.activeElement === element) focused.current = { scope, element };
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (focused.current?.element === event.currentTarget && event.currentTarget.isConnected) focused.current = undefined;
    },
  };
}
