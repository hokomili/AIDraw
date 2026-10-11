import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomPropertyEditor } from '../../src/renderer/components/CustomPropertyEditor';
const currentReadAdmission = readFileSync(new URL('../../src/renderer/components/CustomPropertyEditor.tsx', import.meta.url), 'utf8').includes("const changeDraft = (field: 'name' | 'value', readValue: () => string) => {");
const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps?: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (deps && previous?.deps?.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps, cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }

const fields = ['name', 'value', 'type'] as const;
type Field = typeof fields[number];
const retirements = ['unmounted', 'disabled', 'external pending', 'local pending'] as const;
type Retirement = typeof retirements[number];
type Probe = 'counting' | 'target throws' | 'value throws';
function fixture() {
  let resolve!: (value: boolean) => void;
  const onChange = vi.fn(() => new Promise<boolean>(done => { resolve = done; }));
  const props: Parameters<typeof CustomPropertyEditor>[0] = { title: 'Tile properties', scopeLabel: 'Tile', properties: { kept: 'original' }, disabled: false, pending: false, nameDraft: ' speed ', valueDraft: '0.25', onNameDraftChange: vi.fn((name: string) => { props.nameDraft = name; }), onValueDraftChange: vi.fn((value: string) => { props.valueDraft = value; }), onChange };
  const nameChange = props.onNameDraftChange, valueChange = props.onValueDraftChange;
  const render = () => { hooks.cursor = 0; const elements = descendants(CustomPropertyEditor(props)); return { name: elements.find(e => e.props['aria-label'] === 'Tile property name')!.props, value: elements.find(e => e.props['aria-label'] === 'Tile property value')!.props, type: elements.find(e => e.props['aria-label'] === 'Tile property value type')!.props, set: elements.find(e => e.props.className === 'custom-property-set')!.props, error: elements.find(e => e.props.role === 'alert')?.props.children }; };
  return { props, nameChange, valueChange, onChange, render, resolve: (value: boolean) => resolve(value) };
}
function retire(f: ReturnType<typeof fixture>, view: ReturnType<ReturnType<typeof fixture>['render']>, reason: Retirement) {
  if (reason === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
  else if (reason === 'local pending') view.set.onClick();
  else { if (reason === 'disabled') f.props.disabled = true; else f.props.pending = true; f.render(); }
}
const fieldValue = (field: Field) => field === 'type' ? 'string' : '  exact 00123 ';
function eventProbe(probe: Probe, value: string) {
  const reads = { target: 0, value: 0 }, fault = new Error('property field read sentinel');
  const source = { get value() { reads.value++; if (probe === 'value throws') throw fault; return value; } };
  const event = { get currentTarget() { reads.target++; if (probe === 'target throws') throw fault; return source; } };
  return { event, reads, fault };
}
describe('custom property current read admission', () => {
  it.each(fields.flatMap(field => retirements.flatMap(reason => (['counting', 'target throws', 'value throws'] as const).map(probe => ({ field, reason, probe })))))('declines retired $field $reason before a $probe source', ({ field, reason, probe }) => {
    const f = fixture(), old = f.render(); retire(f, old, reason); const e = eventProbe(probe, fieldValue(field)), writes = hooks.writes, calls = f.onChange.mock.calls.length;
    if (currentReadAdmission || probe === 'counting') expect(() => old[field].onChange(e.event)).not.toThrow(); else expect(() => old[field].onChange(e.event)).toThrow(e.fault);
    expect(e.reads).toEqual(currentReadAdmission ? { target: 0, value: 0 } : { target: 1, value: probe === 'target throws' ? 0 : 1 });
    expect(hooks.writes).toBe(writes); expect(f.nameChange).not.toHaveBeenCalled(); expect(f.valueChange).not.toHaveBeenCalled(); expect(f.onChange).toHaveBeenCalledTimes(calls);
    expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25');
  });
  it.each(fields.flatMap(field => retirements.map(reason => ({ field, reason }))))('declines quiet $field $reason without a draft or commit change', ({ field, reason }) => {
    const f = fixture(), old = f.render(); retire(f, old, reason); const writes = hooks.writes, calls = f.onChange.mock.calls.length;
    old[field].onChange({ currentTarget: { value: fieldValue(field) } }); expect(hooks.writes).toBe(writes); expect(f.nameChange).not.toHaveBeenCalled(); expect(f.valueChange).not.toHaveBeenCalled(); expect(f.onChange).toHaveBeenCalledTimes(calls);
    expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25');
  });
  it.each(['name', 'value'] as const)('forwards exact current %s text through one source and value read', field => {
    const f = fixture(), view = f.render(), e = eventProbe('counting', fieldValue(field)); view[field].onChange(e.event);
    expect(e.reads).toEqual({ target: 1, value: 1 }); expect(f.render()[field].value).toBe(fieldValue(field)); expect(field === 'name' ? f.nameChange : f.valueChange).toHaveBeenCalledExactlyOnceWith(fieldValue(field)); expect(f.onChange).not.toHaveBeenCalled();
  });
  it.each(['auto', 'string', 'number', 'boolean'] as const)('keeps current %s type choice and reads its source once', type => {
    const f = fixture(), view = f.render(), e = eventProbe('counting', type); view.type.onChange(e.event);
    expect(e.reads).toEqual({ target: 1, value: 1 }); expect(f.render().type.value).toBe(type); expect(f.nameChange).not.toHaveBeenCalled(); expect(f.valueChange).not.toHaveBeenCalled(); expect(f.onChange).not.toHaveBeenCalled();
  });
  it.each(fields.flatMap(field => (['target throws', 'value throws'] as const).map(probe => ({ field, probe }))))('retains current $field $probe failures without a draft write', ({ field, probe }) => {
    const f = fixture(), view = f.render(), e = eventProbe(probe, fieldValue(field)), writes = hooks.writes;
    expect(() => view[field].onChange(e.event)).toThrow(e.fault); expect(e.reads).toEqual({ target: 1, value: probe === 'value throws' ? 1 : 0 }); expect(hooks.writes).toBe(writes);
    expect(f.nameChange).not.toHaveBeenCalled(); expect(f.valueChange).not.toHaveBeenCalled(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().type.value).toBe('auto');
  });
  it.each(fields.flatMap(field => (['property refresh', 'callback refresh', 'draft refresh'] as const).map(refresh => ({ field, refresh }))))('keeps valid retained $field callbacks through $refresh', ({ field, refresh }) => {
    const f = fixture(), old = f.render(), replacementName = vi.fn((name: string) => { f.props.nameDraft = name; }), replacementValue = vi.fn((value: string) => { f.props.valueDraft = value; });
    if (refresh === 'property refresh') f.props.properties = { ...f.props.properties, newer: true };
    if (refresh === 'callback refresh') { f.props.onNameDraftChange = replacementName; f.props.onValueDraftChange = replacementValue; }
    if (refresh === 'draft refresh') { f.props.nameDraft = 'new current name'; f.props.valueDraft = 'new current value'; }
    f.render(); const e = eventProbe('counting', fieldValue(field)); old[field].onChange(e.event);
    expect(e.reads).toEqual({ target: 1, value: 1 }); expect(f.render()[field].value).toBe(fieldValue(field)); expect(replacementName).not.toHaveBeenCalled(); expect(replacementValue).not.toHaveBeenCalled();
    if (field === 'name') expect(f.nameChange).toHaveBeenCalledExactlyOnceWith(fieldValue(field)); else if (field === 'value') expect(f.valueChange).toHaveBeenCalledExactlyOnceWith(fieldValue(field));
    expect(f.onChange).not.toHaveBeenCalled();
  });
});
