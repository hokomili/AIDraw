import { useState } from 'react';
import { CustomPropertyEditor } from './CustomPropertyEditor';

type ScopedCustomPropertyEditorProps = Omit<Parameters<typeof CustomPropertyEditor>[0],
  'nameDraft' | 'valueDraft' | 'onNameDraftChange' | 'onValueDraftChange'>;

export function ScopedCustomPropertyEditor(props: ScopedCustomPropertyEditorProps) {
  const [nameDraft, setNameDraft] = useState('');
  const [valueDraft, setValueDraft] = useState('');
  return <CustomPropertyEditor {...props} nameDraft={nameDraft} valueDraft={valueDraft}
    onNameDraftChange={setNameDraft} onValueDraftChange={setValueDraft} />;
}
