import type { CollisionShape } from '@aidraw/core';
import { changeMapObjectType, mapObjectTypeError } from '../map-object-editing';

const types = ['rectangle', 'ellipse', 'polygon', 'polyline'] as const;

export function MapObjectTypeSelect({ object, label, disabled, creationAction, onChange, onInvalid }: {
  object: CollisionShape;
  label: string;
  disabled: boolean;
  creationAction?: string;
  onChange: (object: CollisionShape) => void;
  onInvalid: (message: string) => void;
}) {
  return <select aria-label={label} value={object.type} disabled={disabled}
    onChange={(event) => {
      if (disabled) return;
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
