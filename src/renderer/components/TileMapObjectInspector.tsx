import { useLayoutEffect, useRef } from 'react';
import { usePointerState } from '../canvas/use-pointer-state';
import { usePropertyDeletionFocus, type PropertyDeletionFocusCompletion } from '../use-property-deletion-focus';
import type { TileMapObject } from '@aidraw/core';
import {
  deleteTileObjectProperty,
  editTileObject,
  setTileObjectProperty,
} from '../../common/tile-object-authoring';

type PropertyType = 'string' | 'number' | 'boolean';

function fieldsFor(object: TileMapObject) {
  return { x: String(object.x), y: String(object.y), width: String(object.width), height: String(object.height), rotation: String(object.rotation), name: object.name, className: object.className };
}

function propertyType(value: string | number | boolean): PropertyType {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return 'string';
}

function sameEditableFields(left: TileMapObject, right: TileMapObject): boolean {
  return left.x === right.x
    && left.y === right.y
    && left.width === right.width
    && left.height === right.height
    && left.rotation === right.rotation
    && left.name === right.name
    && left.className === right.className
    && JSON.stringify(left.properties) === JSON.stringify(right.properties);
}

function numberDraft(value: string, label: string): number {
  if (!value.trim()) throw new RangeError(`${label} is required.`);
  const number = Number(value);
  if (!Number.isFinite(number)) throw new RangeError(`${label} must be a finite number.`);
  return number;
}

export function TileMapObjectInspector({
  object,
  identity,
  disabled = false,
  onReplace,
  onInvalid,
}: {
  object: TileMapObject;
  identity: string;
  disabled?: boolean;
  onReplace: (object: TileMapObject, label: string) => Promise<boolean> | boolean | undefined;
  onInvalid: (message: string) => void;
}) {
  type Source = { object: TileMapObject; commit: typeof onReplace };
  type FieldDraft = { values: ReturnType<typeof fieldsFor>; source: Source };
  type PropertyDraft = { name: string; type: PropertyType; value: string; source?: Source };
  const [fieldDraft, setFields, fieldsRef] = usePointerState<FieldDraft | undefined>(undefined);
  const fields = fieldDraft?.values ?? fieldsFor(object);
  const [property, setPropertyDraft, propertyRef] = usePointerState<PropertyDraft>({ name: '', type: 'string', value: '' });
  const [pending, setPending, pendingRef] = usePointerState(false);
  const mounted = useRef(true);
  const disabledRef = useRef(disabled);
  const objectRef = useRef(object);
  const propertyNameInput = useRef<HTMLInputElement>(null);
  const draftVersion = useRef({ version: 0 });
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useLayoutEffect(() => { disabledRef.current = disabled; objectRef.current = object; }, [disabled, object]);
  const { x, y, width, height, rotation, name, className } = fields;
  const { name: propertyName, type: propertyTypeChoice, value: propertyValue } = property;
  const prepareDeletionFocus = usePropertyDeletionFocus(object.properties, JSON.stringify([object.id, identity]), propertyNameInput, disabled, disabledRef, draftVersion, { list: '.tile-object-property-list', deleteButton: '.tile-object-property-delete' });
  const unavailable = () => disabledRef.current || !mounted.current || pendingRef.current;
  const setField = (field: keyof typeof fields, value: string) => { if (!unavailable()) { draftVersion.current.version++; setFields((current) => ({ values: { ...(current?.values ?? fieldsFor(object)), [field]: value }, source: current?.source ?? { object, commit: onReplace } })); } };
  const changeProperty = (patch: Partial<typeof property>) => { if (!unavailable()) { draftVersion.current.version++; setPropertyDraft((current) => ({ ...current, ...patch, source: current.source ?? { object, commit: onReplace } })); } };
  const replace = async (next: TileMapObject, label: string, source: Source, onConfirmed?: () => void, focus?: PropertyDeletionFocusCompletion) => {
    if (unavailable()) { focus?.dispose(); return; }
    if (sameEditableFields(next, source.object)) { onConfirmed?.(); focus?.dispose(); return; }
    setPending(true);
    try {
      const confirmed = await source.commit(next, label);
      if (!mounted.current) return;
      if (confirmed) { onConfirmed?.(); focus?.(); }
      else onInvalid('The tile object edit was not applied. Your drafts are retained; Reset discards them and uses the current object.');
    } catch {
      if (mounted.current) onInvalid('The tile object edit could not be confirmed. Check the current object before trying again.');
    } finally { focus?.dispose(); if (mounted.current) setPending(false); }
  };
  const applyFields = () => {
    if (unavailable()) return;
    const edit = fieldsRef.current; if (!edit) return;
    const draft = edit.values;
    try {
      const next = editTileObject(edit.source.object, {
        x: numberDraft(draft.x, 'Tile-object X'), y: numberDraft(draft.y, 'Tile-object Y'), width: numberDraft(draft.width, 'Tile-object width'), height: numberDraft(draft.height, 'Tile-object height'), rotation: numberDraft(draft.rotation, 'Tile-object clockwise rotation'),
        name: draft.name, className: draft.className, properties: edit.source.object.properties,
      });
      void replace(next, 'Edit tile object', edit.source, () => { draftVersion.current.version++; setFields(undefined); });
    } catch (error) {
      onInvalid(error instanceof Error ? error.message : 'The tile object fields are invalid.');
    }
  };
  const setProperty = () => {
    if (unavailable()) return;
    const draft = propertyRef.current;
    if (!Object.hasOwn(objectRef.current.properties, draft.name) && !draft.name.trim()) return;
    const source = draft.source ?? { object, commit: onReplace };
    try {
      const exactExistingKey = Object.hasOwn(source.object.properties, draft.name);
      const effectiveKey = exactExistingKey ? draft.name : draft.name.trim();
      const next = setTileObjectProperty(source.object, draft.name, draft.type, draft.value);
      void replace(next, Object.hasOwn(source.object.properties, effectiveKey) ? 'Edit tile object property' : 'Add tile object property', source, () => { draftVersion.current.version++; setPropertyDraft((current) => ({ ...current, name: '', value: '', source: undefined })); });
    } catch (error) {
      onInvalid(error instanceof Error ? error.message : 'The tile object property is invalid.');
    }
  };

  return <section className="tile-object-inspector" aria-label="Selected tile object" aria-busy={pending}>
    <div className="section-heading"><span>Tile object</span><small>{identity}</small></div>
    <p className="tile-object-identity">Tile identity and transformed GID are fixed. Use the canvas Tile object tool to create another tile.</p>
    <div className="tile-object-field-grid">
      <label className="field"><span>X</span><input aria-label="Tile object X" type="number" value={x} disabled={disabled} readOnly={pending} onChange={(event) => setField('x', event.target.value)} /></label>
      <label className="field"><span>Y</span><input aria-label="Tile object Y" type="number" value={y} disabled={disabled} readOnly={pending} onChange={(event) => setField('y', event.target.value)} /></label>
      <label className="field"><span>Width</span><input aria-label="Tile object width" type="number" min="1" value={width} disabled={disabled} readOnly={pending} onChange={(event) => setField('width', event.target.value)} /></label>
      <label className="field"><span>Height</span><input aria-label="Tile object height" type="number" min="1" value={height} disabled={disabled} readOnly={pending} onChange={(event) => setField('height', event.target.value)} /></label>
      <label className="field"><span>Clockwise rotation</span><input aria-label="Tile object clockwise rotation" type="number" value={rotation} disabled={disabled} readOnly={pending} onChange={(event) => setField('rotation', event.target.value)} /></label>
      <label className="field"><span>Name</span><input aria-label="Tile object name" maxLength={200} value={name} disabled={disabled} readOnly={pending} onChange={(event) => setField('name', event.target.value)} /></label>
      <label className="field"><span>Class</span><input aria-label="Tile object class" maxLength={200} value={className} disabled={disabled} readOnly={pending} onChange={(event) => setField('className', event.target.value)} /></label>
    </div>
    <div className="tile-object-actions"><button type="button" disabled={disabled} aria-disabled={disabled || pending || !fieldDraft} onClick={() => { if (!unavailable() && fieldsRef.current) { draftVersion.current.version++; setFields(undefined); } }}>Reset tile object fields</button><button type="button" disabled={disabled} aria-disabled={disabled || pending} onClick={applyFields}>Apply tile object fields</button></div>
    <div className="section-heading"><span>Typed properties</span><small>{Object.keys(object.properties).length}</small></div>
    <div className="tile-object-property-editor">
      <input ref={propertyNameInput} aria-label="Tile object property name" placeholder="name" maxLength={200} value={propertyName} disabled={disabled} readOnly={pending} onChange={(event) => changeProperty({ name: event.target.value })} />
      <select aria-label="Tile object property type" value={propertyTypeChoice} disabled={disabled || pending} onChange={(event) => { const next = event.target.value as PropertyType; const value = propertyRef.current.value; changeProperty({ type: next, value: next === 'boolean' && value !== 'true' && value !== 'false' ? 'false' : value }); }}><option value="string">String</option><option value="number">Number</option><option value="boolean">Boolean</option></select>
      {propertyTypeChoice === 'boolean'
        ? <select aria-label="Tile object property value" value={propertyValue} disabled={disabled || pending} onChange={(event) => changeProperty({ value: event.target.value })}><option value="false">false</option><option value="true">true</option></select>
        : <input aria-label="Tile object property value" value={propertyValue} disabled={disabled} readOnly={pending} onChange={(event) => changeProperty({ value: event.target.value })} />}
      <button type="button" className="tile-object-property-reset" disabled={disabled} aria-disabled={disabled || pending || !property.source} onClick={() => { const draft = propertyRef.current; if (!unavailable() && draft.source) { draftVersion.current.version++; setPropertyDraft({ name: '', type: draft.type, value: '' }); } }}>Reset property draft</button>
      <button type="button" disabled={disabled} aria-disabled={disabled || pending || (!Object.hasOwn(object.properties, propertyName) && !propertyName.trim())} onClick={setProperty}>Set</button>
    </div>
    <div className="tile-object-property-list">{Object.entries(object.properties).map(([key, value]) => <div key={key}>
      <button type="button" className="tile-object-property-main" disabled={disabled} aria-disabled={disabled || pending} onClick={() => { if (!unavailable()) { draftVersion.current.version++; setPropertyDraft({ name: key, type: propertyType(value), value: String(value), source: { object, commit: onReplace } }); } }}><strong>{key}</strong><span>{propertyType(value)} · {String(value)}</span></button>
      <button type="button" className="tile-object-property-delete" disabled={disabled} aria-disabled={disabled || pending} aria-label={`Delete tile object property ${key}`} onClick={(event) => { if (!unavailable()) { const next = deleteTileObjectProperty(object, key); void replace(next, 'Delete tile object property', { object, commit: onReplace }, undefined, prepareDeletionFocus(key, next.properties, event.currentTarget)); } }}>×</button>
    </div>)}</div>
  </section>;
}
