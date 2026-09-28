import { Plus, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import {
  deleteCustomProperty,
  setCustomProperty,
  type CustomPropertyAction,
  type CustomPropertyValue,
} from '../custom-properties';

function propertyType(value: CustomPropertyValue): 'string' | 'number' | 'boolean' {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return 'string';
}

function exactText(value: string): string {
  return JSON.stringify(value);
}

function valueText(value: CustomPropertyValue): string {
  return typeof value === 'string' ? exactText(value) : String(value);
}

export function CustomPropertyEditor({
  title,
  scopeLabel,
  className,
  properties,
  nameDraft,
  valueDraft,
  onNameDraftChange,
  onValueDraftChange,
  onChange,
}: {
  title: string;
  scopeLabel: string;
  className?: string;
  properties: Record<string, CustomPropertyValue>;
  nameDraft: string;
  valueDraft: string;
  onNameDraftChange: (value: string) => void;
  onValueDraftChange: (value: string) => void;
  onChange: (properties: Record<string, CustomPropertyValue>, action: CustomPropertyAction) => Promise<boolean> | boolean | undefined;
}) {
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const mounted = useRef(true);
  const draftRef = useRef({ name: nameDraft, value: valueDraft, version: 0 });
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useLayoutEffect(() => {
    const draft = draftRef.current;
    if (draft.name !== nameDraft || draft.value !== valueDraft) {
      draft.name = nameDraft; draft.value = valueDraft; draft.version++;
    }
  }, [nameDraft, valueDraft]);
  const submittedKey = nameDraft.trim();
  const overwriting = Boolean(submittedKey) && Object.hasOwn(properties, submittedKey);
  const scope = scopeLabel.toLowerCase();
  const submit = async (next: Record<string, CustomPropertyValue>, action: CustomPropertyAction) => {
    if (pendingRef.current || !mounted.current) return;
    const version = draftRef.current.version;
    setPending(true); setError(undefined);
    try {
      const confirmed = await onChange(next, action);
      if (!mounted.current) return;
      if (!confirmed) { setError('The property edit was not applied. Your fields are retained.'); return; }
      if (action === 'set' && draftRef.current.version === version) {
        draftRef.current = { name: '', value: '', version: version + 1 };
        onNameDraftChange(''); onValueDraftChange('');
      }
    } catch {
      if (mounted.current) setError('The property edit could not be confirmed. Check the current properties before trying again.');
    } finally { if (mounted.current) setPending(false); }
  };
  const setProperty = () => {
    const draft = draftRef.current;
    if (!draft.name.trim()) return;
    return submit(setCustomProperty(properties, draft.name, draft.value), 'set');
  };
  const changeDraft = (field: 'name' | 'value', value: string) => {
    if (pendingRef.current || !mounted.current) return;
    draftRef.current[field] = value; draftRef.current.version++; setError(undefined);
    if (field === 'name') onNameDraftChange(value); else onValueDraftChange(value);
  };

  return (
    <section className={`custom-property-editor${className ? ` ${className}` : ''}`} aria-label={`${scopeLabel} custom properties`} aria-busy={pending}>
      <div className="section-heading custom-property-heading"><span>{title}</span><small>{Object.keys(properties).length}</small></div>
      <div className="custom-property-fields">
        <label className="custom-property-field">
          <span>Name</span>
          <input aria-label={`${scopeLabel} property name`} placeholder="Property name" value={nameDraft} readOnly={pending} onChange={(event) => changeDraft('name', event.currentTarget.value)} />
        </label>
        <label className="custom-property-field">
          <span>Value</span>
          <input aria-label={`${scopeLabel} property value`} placeholder="Property value" value={valueDraft} readOnly={pending} onChange={(event) => changeDraft('value', event.currentTarget.value)} />
        </label>
        <button type="button" className="custom-property-set" disabled={!submittedKey} aria-disabled={pending} aria-label={`${overwriting ? 'Overwrite' : 'Add'} ${scope} property${submittedKey ? ` ${submittedKey}` : ''}`} onClick={setProperty}><Plus aria-hidden="true" /><span>{pending ? 'Applying…' : overwriting ? 'Overwrite property' : 'Add property'}</span></button>
      </div>
      {error && <small role="alert">{error}</small>}
      <p className="custom-property-inference">Names trim on submit. Only lowercase true/false become boolean; other nonempty finite numbers become number; everything else remains exact text.</p>
      <div className="custom-property-list" role="list" aria-label={`${scopeLabel} retained custom properties`}>
        {Object.entries(properties).map(([key, value], index) => {
          const type = propertyType(value);
          return <article className="custom-property-entry" role="listitem" key={key} aria-label={`${scopeLabel} property ${index + 1}, key ${exactText(key)}, type ${type}, value ${valueText(value)}`}>
            <div className="custom-property-entry-heading"><strong>Property {index + 1}</strong><button type="button" aria-disabled={pending} aria-label={`Delete ${scope} property ${key}`} onClick={() => submit(deleteCustomProperty(properties, key), 'delete')}><Trash2 aria-hidden="true" /><span>Delete property</span></button></div>
            <dl className="custom-property-details">
              <div className="custom-property-key"><dt>Key</dt><dd><code>{exactText(key)}</code></dd></div>
              <div className="custom-property-type"><dt>Type</dt><dd>{type}</dd></div>
              <div className="custom-property-value"><dt>Value</dt><dd><code>{valueText(value)}</code></dd></div>
            </dl>
          </article>;
        })}
        {Object.keys(properties).length === 0 && <p className="custom-property-empty" role="status">No {scope} custom properties.</p>}
      </div>
    </section>
  );
}
