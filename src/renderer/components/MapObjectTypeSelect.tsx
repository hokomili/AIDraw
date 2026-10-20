import type { CollisionShape } from '@aidraw/core';
import { useLayoutEffect, useRef } from 'react';
import { changeMapObjectType, mapObjectTypeError } from '../map-object-editing';

const types = ['rectangle', 'ellipse', 'polygon', 'polyline'] as const;

export function MapObjectTypeSelect({ object, label, disabled, pending = false, creationAction, onChange, onInvalid }: {
  object: CollisionShape;
  label: string;
  disabled: boolean;
  pending?: boolean;
  creationAction?: string;
  onChange: (object: CollisionShape) => void;
  onInvalid: (message: string) => void;
}) {
  const mounted = useRef(true);
  const availability = useRef({ disabled, pending });
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useLayoutEffect(() => { availability.current = { disabled, pending }; }, [disabled, pending]);
  const unavailable = () => !mounted.current || availability.current.disabled || availability.current.pending;
  return <select aria-label={label} value={object.type} disabled={disabled} aria-disabled={disabled || pending} aria-busy={pending}
    onPointerDown={(event) => { if (unavailable()) event.preventDefault(); }}
    onKeyDown={(event) => { if (unavailable() && event.key !== 'Tab') event.preventDefault(); }}
    onChange={(event) => {
      if (event.defaultPrevented || unavailable()) return;
      try { onChange(changeMapObjectType(object, event.target.value as CollisionShape['type'], creationAction)); }
      catch (error) { onInvalid(error instanceof Error ? error.message : 'This shape conversion is unavailable.'); }
    }}>
    {types.map((type) => {
      const error = mapObjectTypeError(object, type, creationAction);
      const name = type[0].toUpperCase() + type.slice(1);
      return <option key={type} value={type} disabled={Boolean(error)} title={error}>
        {name}{error ? (type === 'polygon' || type === 'polyline' ? ' (requires points)' : ' (requires dimensions)') : ''}
      </option>;
    })}
  </select>;
}
