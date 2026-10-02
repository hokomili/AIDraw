import { useState } from 'react';
import { CustomPropertyEditor } from './CustomPropertyEditor';
import type { CustomPropertyAction, CustomPropertyValue } from '../custom-properties';

export function MapPropertyEditor({ properties, pending, onChange }: {
  properties: Record<string, CustomPropertyValue>;
  pending: boolean;
  onChange: (properties: Record<string, CustomPropertyValue>, action: CustomPropertyAction) => Promise<boolean> | boolean | undefined;
}) {
  const [nameDraft, setNameDraft] = useState('');
  const [valueDraft, setValueDraft] = useState('');
  return <CustomPropertyEditor title="Map properties" scopeLabel="Map" properties={properties} pending={pending}
    nameDraft={nameDraft} valueDraft={valueDraft}
    onNameDraftChange={setNameDraft} onValueDraftChange={setValueDraft} onChange={onChange} />;
}
