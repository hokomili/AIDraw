export function focusDisclosureTriggerBeforeCollapse(
  expanded: boolean,
  activeElementInside: boolean,
  focusTrigger: () => void,
): boolean {
  if (!expanded || !activeElementInside) return false;
  focusTrigger();
  return true;
}

export function focusPanelTriggerOnClose(source: HTMLElement | undefined, target: HTMLButtonElement | null): boolean {
  if (!source?.isConnected || !target?.isConnected || target.disabled) return false;
  const dom = source.ownerDocument;
  if (!dom.hasFocus() || !source.contains(dom.activeElement) || target.ownerDocument !== dom) return false;
  target.focus({ preventScroll: true });
  return true;
}
