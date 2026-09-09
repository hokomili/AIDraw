import { useCallback, useRef, useState, type SetStateAction } from 'react';

/** Keeps the transient pointer draft current even before React paints a preview. */
export function usePointerState<T>(initial: T) {
  const [value, setValue] = useState(initial);
  const current = useRef(initial);
  const update = useCallback((next: SetStateAction<T>) => {
    const resolved = typeof next === 'function' ? (next as (value: T) => T)(current.current) : next;
    current.current = resolved;
    setValue(() => resolved);
  }, []);
  return [value, update, current] as const;
}
