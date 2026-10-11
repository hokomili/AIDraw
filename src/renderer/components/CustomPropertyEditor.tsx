import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import { usePropertyDeletionFocus, type PropertyDeletionFocusCompletion } from '../use-property-deletion-focus';
import {
  deleteCustomProperty,
  replaceCustomProperty,
  setCustomProperty,
  type CustomPropertyAction,
  type CustomPropertyDraftType,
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
  disabled = false,
  pending: externalPending = false,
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
  disabled?: boolean;
  pending?: boolean;
  properties: Record<string, CustomPropertyValue>;
  nameDraft: string;
  valueDraft: string;
  onNameDraftChange: (value: string) => void;
  onValueDraftChange: (value: string) => void;
  onChange: (properties: Record<string, CustomPropertyValue>, action: CustomPropertyAction) => Promise<boolean> | boolean | undefined;
}) {
  const [pending, setPending, pendingRef] = usePointerState(false);
  const [error, setError] = useState<string>();
  const [valueType, setValueType] = useState<CustomPropertyDraftType>('auto');
  const mounted = useRef(true);
  const disabledRef = useRef(disabled);
  const externalPendingRef = useRef(externalPending);
  const nameInput = useRef<HTMLInputElement>(null);
  const currentSource = useRef({ properties, onChange });
  const draftRef = useRef({ name: nameDraft, value: valueDraft, type: 'auto' as CustomPropertyDraftType, version: 0 });
  const [, setEditing, editing] = usePointerState<{ key: string; originalValue: CustomPropertyValue } | undefined>(undefined);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useLayoutEffect(() => { disabledRef.current = disabled; }, [disabled]);
  useLayoutEffect(() => { externalPendingRef.current = externalPending; }, [externalPending]);
  useLayoutEffect(() => { currentSource.current = { properties, onChange }; }, [properties, onChange]);
  useLayoutEffect(() => {
    const draft = draftRef.current;
    if (draft.name !== nameDraft || draft.value !== valueDraft) {
      draft.name = nameDraft; draft.value = valueDraft; draft.version++;
      if (editing.current && draft.name !== editing.current.key) setEditing(undefined);
    }
  }, [nameDraft, valueDraft, setEditing, editing]);
  const prepareDeletionFocus = usePropertyDeletionFocus(properties, scopeLabel, nameInput, disabled, disabledRef, draftRef);
  const submittedKey = editing.current?.key === nameDraft ? nameDraft : nameDraft.trim();
  const overwriting = Boolean(editing.current) || Boolean(submittedKey) && Object.hasOwn(properties, submittedKey);
  const draftUnavailable = !submittedKey && !editing.current;
  const scope = scopeLabel.toLowerCase();
  const busy = pending || externalPending;
  const unavailable = () => disabledRef.current || pendingRef.current || externalPendingRef.current || !mounted.current;
  const submit = async (next: Record<string, CustomPropertyValue>, action: CustomPropertyAction, focus?: PropertyDeletionFocusCompletion) => {
    if (unavailable()) return;
    const version = draftRef.current.version;
    setPending(true); setError(undefined);
    try {
      const confirmed = await currentSource.current.onChange(next, action);
      if (!mounted.current) return;
      if (!confirmed) { setError('The property edit was not applied. Your fields are retained.'); return; }
      focus?.();
      if (action === 'set' && draftRef.current.version === version) {
        draftRef.current = { name: '', value: '', type: draftRef.current.type, version: version + 1 };
        setEditing(undefined);
        onNameDraftChange(''); onValueDraftChange('');
      }
    } catch {
      if (mounted.current) setError('The property edit could not be confirmed. Check the current properties before trying again.');
    } finally { focus?.dispose(); if (mounted.current) setPending(false); }
  };
  const setProperty = () => {
    const draft = draftRef.current;
    if (unavailable()) return;
    const selected = editing.current; const current = currentSource.current.properties;
    if (!selected && !draft.name.trim()) return;
    try {
      if (selected) {
        if (!Object.hasOwn(current, selected.key) || !Object.is(current[selected.key], selected.originalValue)) {
          setError('That property changed or was removed while its draft was open. Choose Edit again to review the current value.'); return;
        }
        return submit(replaceCustomProperty(current, selected.key, draft.value, draft.type), 'set');
      }
      return submit(setCustomProperty(current, draft.name, draft.value, draft.type), 'set');
    }
    catch (error) { setError(error instanceof Error ? error.message : 'The property value is invalid.'); }
  };
  const editProperty = (key: string) => {
    const current = currentSource.current.properties;
    if (unavailable() || !Object.hasOwn(current, key)) return;
    const value = current[key]; const type = propertyType(value);
    setEditing({ key, originalValue: value });
    draftRef.current = { name: key, value: String(value), type, version: draftRef.current.version + 1 };
    setValueType(type); setError(undefined); onNameDraftChange(key); onValueDraftChange(String(value));
    nameInput.current?.focus();
  };
  const removeProperty = (key: string, reviewedValue: CustomPropertyValue, button: HTMLButtonElement) => {
    if (unavailable()) return;
    const current = currentSource.current.properties;
    if (!Object.hasOwn(current, key) || !Object.is(current[key], reviewedValue)) { setError('That property changed or was removed. Review its current value before deleting it.'); return; }
    const next = deleteCustomProperty(current, key);
    return submit(next, 'delete', prepareDeletionFocus(key, next, button));
  };
  const resetDraft = () => {
    if (unavailable()) return;
    draftRef.current = { name: '', value: '', type: draftRef.current.type, version: draftRef.current.version + 1 };
    setEditing(undefined); setError(undefined); onNameDraftChange(''); onValueDraftChange('');
  };
  const changeType = (readType: () => CustomPropertyDraftType) => {
    if (unavailable()) return;
    const type = readType();
    draftRef.current.type = type; draftRef.current.version++; setValueType(type); setError(undefined);
  };
  const changeDraft = (field: 'name' | 'value', readValue: () => string) => {
    if (unavailable()) return;
    const value = readValue();
    draftRef.current[field] = value; draftRef.current.version++; setError(undefined);
    if (field === 'name' && editing.current && editing.current.key !== value) setEditing(undefined);
    if (field === 'name') onNameDraftChange(value); else onValueDraftChange(value);
  };

  return (
    <section className={`custom-property-editor${className ? ` ${className}` : ''}`} aria-label={`${scopeLabel} custom properties`} aria-busy={busy}>
      <div className="section-heading custom-property-heading"><span>{title}</span><small>{Object.keys(properties).length}</small></div>
      <div className="custom-property-fields">
        <label className="custom-property-field">
          <span>Name</span>
          <input ref={nameInput} aria-label={`${scopeLabel} property name`} placeholder="Property name" value={nameDraft} disabled={disabled} readOnly={busy} aria-busy={busy} onChange={(event) => changeDraft('name', () => event.currentTarget.value)} />
        </label>
        <label className="custom-property-field">
          <span>Value</span>
          <input aria-label={`${scopeLabel} property value`} placeholder="Property value" value={valueDraft} disabled={disabled} readOnly={busy} aria-busy={busy} onChange={(event) => changeDraft('value', () => event.currentTarget.value)} />
        </label>
        <label className="custom-property-field custom-property-type-choice"><span>Value type</span><select aria-label={`${scopeLabel} property value type`} value={valueType} disabled={disabled} aria-disabled={disabled || busy} aria-busy={busy} onPointerDown={(event) => { if (unavailable()) event.preventDefault(); }} onKeyDown={(event) => { if (unavailable() && event.key !== 'Tab') event.preventDefault(); }} onChange={(event) => changeType(() => event.currentTarget.value as CustomPropertyDraftType)}><option value="auto">Automatic</option><option value="string">String</option><option value="number">Number</option><option value="boolean">Boolean</option></select></label>
        <button type="button" className="custom-property-set" disabled={disabled} aria-disabled={disabled || busy || draftUnavailable} data-draft-unavailable={draftUnavailable} aria-label={`${overwriting ? 'Overwrite' : 'Add'} ${scope} property${submittedKey ? ` ${submittedKey}` : ''}`} onClick={setProperty}><Plus aria-hidden="true" /><span>{pending ? 'Applying…' : overwriting ? 'Overwrite property' : 'Add property'}</span></button>
        <button type="button" className="custom-property-reset" disabled={disabled} aria-disabled={disabled || busy || (!editing.current && !nameDraft && !valueDraft)} onClick={resetDraft}>Reset property draft</button>
      </div>
      {error && <small role="alert">{error}</small>}
      <p className="custom-property-inference">{editing.current ? 'Editing the exact retained key. Changing its name adds or overwrites a separate property.' : 'New names trim on submit.'} {valueType === 'string' ? 'String preserves exact text, including digits, true/false and spaces.' : valueType === 'number' ? 'Number requires a nonempty finite number.' : valueType === 'boolean' ? 'Boolean requires lowercase true or false.' : 'Automatic: only lowercase true/false become boolean; other nonempty finite numbers become number; everything else remains exact text.'}</p>
      <div className="custom-property-list" role="list" aria-label={`${scopeLabel} retained custom properties`}>
        {Object.entries(properties).map(([key, value], index) => {
          const type = propertyType(value);
          return <article className="custom-property-entry" role="listitem" key={key} aria-label={`${scopeLabel} property ${index + 1}, key ${exactText(key)}, type ${type}, value ${valueText(value)}`}>
            <div className="custom-property-entry-heading"><strong>Property {index + 1}</strong><button type="button" className="custom-property-delete" disabled={disabled} aria-disabled={disabled || busy} aria-label={`Delete ${scope} property ${index + 1}, key ${exactText(key)}`} onClick={(event) => removeProperty(key, value, event.currentTarget)}><Trash2 aria-hidden="true" /><span>Delete property</span></button></div>
            <dl className="custom-property-details">
              <div className="custom-property-key"><dt>Key</dt><dd><code>{exactText(key)}</code></dd></div>
              <div className="custom-property-type"><dt>Type</dt><dd>{type}</dd></div>
              <div className="custom-property-value"><dt>Value</dt><dd><code>{valueText(value)}</code></dd></div>
            </dl>
            <button type="button" className="custom-property-edit" disabled={disabled} aria-disabled={disabled || busy} aria-label={`Edit ${scope} property ${index + 1}, key ${exactText(key)}`} onClick={() => editProperty(key)}><Pencil aria-hidden="true" /><span>Edit property</span></button>
          </article>;
        })}
        {Object.keys(properties).length === 0 && <p className="custom-property-empty" role="status">No {scope} custom properties.</p>}
      </div>
    </section>
  );
}
