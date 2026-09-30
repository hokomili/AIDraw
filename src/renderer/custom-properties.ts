export type CustomPropertyValue = string | number | boolean;
export type CustomPropertyAction = 'set' | 'delete';
export type CustomPropertyDraftType = 'auto' | 'string' | 'number' | 'boolean';

export function parseCustomPropertyDraft(value: string, type: CustomPropertyDraftType = 'auto'): CustomPropertyValue {
  if (type === 'string') return value;
  if (type === 'number') {
    if (!value.trim() || !Number.isFinite(Number(value))) throw new RangeError('Enter a finite number for this property.');
    return Number(value);
  }
  if (type === 'boolean' && value !== 'true' && value !== 'false') throw new RangeError('Enter lowercase true or false for this boolean property.');
  if (type !== 'auto' && type !== 'boolean') throw new RangeError('Choose Automatic, String, Number, or Boolean.');
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return value;
}

export function setCustomProperty(
  properties: Record<string, CustomPropertyValue>,
  submittedName: string,
  valueDraft: string,
  type: CustomPropertyDraftType = 'auto',
): Record<string, CustomPropertyValue> {
  const key = submittedName.trim();
  if (!key) return properties;
  return { ...properties, [key]: parseCustomPropertyDraft(valueDraft, type) };
}

export function deleteCustomProperty(
  properties: Record<string, CustomPropertyValue>,
  exactKey: string,
): Record<string, CustomPropertyValue> {
  const next = { ...properties };
  delete next[exactKey];
  return next;
}

export function replaceCustomProperty(
  properties: Record<string, CustomPropertyValue>,
  exactKey: string,
  valueDraft: string,
  type: CustomPropertyDraftType,
): Record<string, CustomPropertyValue> {
  if (!Object.hasOwn(properties, exactKey)) throw new Error('That property no longer exists. Choose Edit again for a current property.');
  return { ...properties, [exactKey]: parseCustomPropertyDraft(valueDraft, type) };
}
