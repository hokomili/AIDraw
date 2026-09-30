import type { CollisionShape } from '@aidraw/core';
import { useState } from 'react';
import { CustomPropertyEditor } from './CustomPropertyEditor';
import type { CustomPropertyAction, CustomPropertyValue } from '../custom-properties';

export function MapObjectPropertyEditor({ shape, disabled, onChange }: {
  shape: CollisionShape;
  disabled: boolean;
  onChange: (properties: Record<string, CustomPropertyValue>, action: CustomPropertyAction) => Promise<boolean> | boolean | undefined;
}) {
  const [nameDraft, setNameDraft] = useState('');
  const [valueDraft, setValueDraft] = useState('');
  return <CustomPropertyEditor title="Object properties" scopeLabel="Map object" className="map-object-properties" properties={shape.properties}
    disabled={disabled} nameDraft={nameDraft} valueDraft={valueDraft}
    onNameDraftChange={setNameDraft} onValueDraftChange={setValueDraft} onChange={onChange} />;
}
