import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DitherPresetDialog } from '../../src/renderer/components/DitherPresetDialog';
import type { OrderedDitherPreferences } from '../../src/common/ordered-dither-preferences';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies?: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && dependencies && dependencies.every((value, i) => Object.is(value, previous.dependencies?.[i]))) return; hooks.values[index] = { dependencies }; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });
let presetNameSource: { isConnected: boolean; value: string } | undefined;
afterEach(() => { if (presetNameSource) presetNameSource.isConnected = false; presetNameSource = undefined; });
function render(props: Parameters<typeof DitherPresetDialog>[0]) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } }; visit(DitherPresetDialog(props));
  const name = elements.find((entry) => entry.type === 'input')!.props;
  const source = presetNameSource ?? (presetNameSource = { isConnected: true, value: String(name.value ?? '') });
  if (typeof name.ref === 'function') name.ref(source); else if (name.ref) name.ref.current = source;
  const input = { ...name, onChange: (event: any) => { source.value = event.currentTarget?.value ?? event.target.value; name.onChange({ ...event, currentTarget: source }); } };
  return { submit: elements.find((entry) => entry.type === 'button' && entry.props.type === 'submit')!.props, preset: (name: string) => elements.find((entry) => entry.type === 'button' && (entry.props['aria-label'] === 'Apply dither preset ' + name || entry.props['aria-label'] === 'Current dither preset ' + name))!.props, input, form: elements.find((entry) => entry.type === 'form')!.props, close: elements.find((entry) => entry.type === 'button' && entry.props.children === 'Close')!.props, apply: elements.find((entry) => entry.props['aria-label'] === 'Apply dither preset Fine')?.props, remove: elements.find((entry) => entry.props['aria-label'] === 'Delete dither preset Fine')?.props };
}
const event = () => ({ preventDefault: vi.fn() });
function props() { const current = { matrixSize: 4 as const, coverage: 0.5, phaseX: 0, phaseY: 0 }; const preferences: OrderedDitherPreferences = { current, presets: [{ ...current, id: 'fine', name: 'Fine' }], activePresetId: null }; return { preferences, onSave: vi.fn(() => true), onApply: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() }; }

describe('dither preset current name and lifetime', () => {
  it('saves the current trimmed name once before repaint', () => {
    const p = props(); const view = render(p); view.input.onChange({ target: { value: '  Crosshatch  ' } }); view.form.onSubmit(event()); view.form.onSubmit(event()); expect(p.onSave).toHaveBeenCalledExactlyOnceWith('Crosshatch'); expect(render(p).input.value).toBe('');
  });
  it('rejects newly emptied input rather than saving the previous name', () => {
    const p = props(); render(p).input.onChange({ target: { value: 'Crosshatch' } }); const view = render(p); view.input.onChange({ target: { value: '' } }); view.form.onSubmit(event()); expect(p.onSave).not.toHaveBeenCalled();
  });
  it('retains a refused name until explicit correction and retry', () => {
    const p = props(); p.onSave.mockReturnValue(false); const view = render(p); view.input.onChange({ target: { value: 'Crosshatch' } }); view.form.onSubmit(event()); expect(p.onSave).toHaveBeenCalledOnce(); expect(render(p).input.value).toBe('Crosshatch'); p.onSave.mockReturnValue(true); render(p).form.onSubmit(event()); expect(p.onSave).toHaveBeenCalledTimes(2); expect(render(p).input.value).toBe('');
  });
  it('closes once and retires saving, applying and deleting', () => {
    const p = props(); render(p).input.onChange({ target: { value: 'Crosshatch' } }); const view = render(p); view.close.onClick(); view.close.onClick(); view.form.onSubmit(event()); view.apply.onClick(); view.remove.onClick(); expect(p.onClose).toHaveBeenCalledOnce(); expect(p.onSave).not.toHaveBeenCalled(); expect(p.onApply).not.toHaveBeenCalled(); expect(p.onDelete).not.toHaveBeenCalled();
  });
});

describe('dither Delete catalog authority', () => {
  it('refuses a retained Delete after its preset has been removed', () => {
    const p = props(); const old = render(p);
    p.preferences = { ...p.preferences, presets: [] }; render(p);
    old.remove.onClick({ currentTarget: undefined });
    expect(p.onDelete).not.toHaveBeenCalled();
  });
});


describe('dither Save and Apply action availability',()=>{
  it('keeps blank Save focusable while refusing an unnamed preset',()=>{
    const p=props(),view=render(p);expect(view.submit.disabled).toBeUndefined();expect(view.submit['aria-disabled']).toBe(true);view.form.onSubmit(event());expect(p.onSave).not.toHaveBeenCalled();
  });
  it('retains Save availability and refuses repeat submission after clearing the latest name',()=>{
    const p=props();render(p).input.onChange({target:{value:'  Crosshatch  '}});const view=render(p);expect(view.submit.disabled).toBeUndefined();expect(view.submit['aria-disabled']).toBe(false);view.form.onSubmit(event());view.form.onSubmit(event());expect(p.onSave).toHaveBeenCalledExactlyOnceWith('Crosshatch');expect(render(p).submit['aria-disabled']).toBe(true);
  });
  it.each(['   ','x'.repeat(65)])('keeps Save focusable for invalid name %s without dispatch',name=>{
    const p=props();render(p).input.onChange({target:{value:name}});const view=render(p);expect(view.submit.disabled).toBeUndefined();expect(view.submit['aria-disabled']).toBe(true);view.form.onSubmit(event());expect(p.onSave).not.toHaveBeenCalled();expect(render(p).input.value).toBe(name);
  });
  it('refuses a retained Save when the committed catalog reaches its limit',()=>{
    const p=props();render(p).input.onChange({target:{value:'Crosshatch'}});const old=render(p);p.preferences={...p.preferences,presets:Array.from({length:32},(_,i)=>({...p.preferences.presets[0],id:'preset-'+i,name:'Preset '+i}))};render(p);old.form.onSubmit(event());expect(p.onSave).not.toHaveBeenCalled();expect(render(p).input.value).toBe('Crosshatch');
  });
  it.each(['active','removed'])('refuses a retained Apply after its preset becomes %s',state=>{
    const p=props(),old=render(p);p.preferences={...p.preferences,...(state==='active'?{activePresetId:'fine'}:{presets:[]})};render(p);old.apply.onClick();expect(p.onApply).not.toHaveBeenCalled();
  });
  it('keeps current Apply focusable while refusing repeat application',()=>{
    const p=props();p.preferences={...p.preferences,activePresetId:'fine'};const view=render(p);expect(view.preset('Fine').disabled).toBeUndefined();expect(view.preset('Fine')['aria-disabled']).toBe(true);view.preset('Fine').onClick();expect(p.onApply).not.toHaveBeenCalled();
  });
});
