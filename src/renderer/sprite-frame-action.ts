/** Owns timeline scope and post-commit selection; canonical transactions retain their own guards. */
export function createSpriteFrameActionGuard(isCurrentScope: () => boolean) {
  let epoch = 0;
  let attached = false;
  return {
    attach() { attached = true; epoch += 1; },
    detach() { attached = false; epoch += 1; },
    isCurrent() { return attached && isCurrentScope(); },
    supersede() { epoch += 1; },
    begin() {
      const captured = ++epoch;
      let consumed = false;
      return () => {
        if (consumed) return false;
        consumed = true;
        return attached && captured === epoch && isCurrentScope();
      };
    },
  };
}
