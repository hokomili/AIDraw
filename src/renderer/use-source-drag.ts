import { useLayoutEffect, useMemo, useRef, useState } from 'react';

/** A drag belongs to the exact rendered source that admitted its start. */
export function useSourceDrag<T>(sourceKey: string) {
  const visit = useMemo(() => ({ sourceKey }), [sourceKey]);
  const [display, setDisplay] = useState<{ visit: typeof visit; value: T }>();
  const ownerRef = useRef<{ mounted: boolean; visit: typeof visit; value?: T }>({ mounted: false, visit });
  useLayoutEffect(() => {
    const owner = ownerRef.current;
    owner.mounted = true; owner.visit = visit; owner.value = undefined;
    return () => { owner.mounted = false; owner.value = undefined; };
  }, [visit]);
  const current = () => {
    const owner = ownerRef.current;
    return owner.mounted && owner.visit === visit ? owner.value : undefined;
  };
  const set = (value: T | undefined) => {
    const owner = ownerRef.current;
    if (!owner.mounted || owner.visit !== visit) return;
    owner.value = value;
    setDisplay(value === undefined ? undefined : { visit, value });
  };
  return [display?.visit === visit ? display.value : undefined, set, current] as const;
}
