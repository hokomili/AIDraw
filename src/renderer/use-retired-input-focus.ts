import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';

/** Recover focus lost with a removed or disabled control within its scope. */
export function useRetiredInputFocus(scope: string, fallback: RefObject<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | null>) {
  const focused = useRef<{ scope: string; element: HTMLElement } | undefined>(undefined);
  const currentScope = useRef(scope);
  useLayoutEffect(() => () => { focused.current = undefined; }, []);
  useLayoutEffect(() => {
    currentScope.current = scope;
    const previous = focused.current;
    if (!previous) return;
    if (previous.scope !== scope) { focused.current = undefined; return; }
    const disabled = previous.element.isConnected && previous.element.matches(':disabled');
    if (previous.element.isConnected && !disabled) return;
    focused.current = undefined;
    const dom = previous.element.ownerDocument, target = fallback.current;
    if (!dom.hasFocus() || (dom.activeElement !== dom.body && (!disabled || dom.activeElement !== previous.element)) || !target?.isConnected || target.matches(':disabled') || target.ownerDocument !== dom) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  return {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const element = event.currentTarget;
      if (scope === currentScope.current && element.isConnected && element.ownerDocument.activeElement === element) focused.current = { scope, element };
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (focused.current?.element === event.currentTarget && event.currentTarget.isConnected && (!event.currentTarget.matches(':disabled') || event.relatedTarget !== null)) focused.current = undefined;
    },
  };
}
