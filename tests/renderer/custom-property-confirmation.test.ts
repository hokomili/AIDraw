import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CustomPropertyEditor } from '../../src/renderer/components/CustomPropertyEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], updates: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.updates++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup };
    if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.updates = 0; });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture() {
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const onChange = vi.fn(() => new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }));
  const props = { title: 'Tile properties', scopeLabel: 'Tile', properties: { kept: 'original' }, nameDraft: ' speed ', valueDraft: '0.25', onNameDraftChange: vi.fn((name: string) => { props.nameDraft = name; }), onValueDraftChange: vi.fn((value: string) => { props.valueDraft = value; }), onChange };
  const render = () => {
    hooks.cursor = 0; const elements = descendants(CustomPropertyEditor(props));
    return { name: elements.find((e) => e.props['aria-label'] === 'Tile property name')!.props, value: elements.find((e) => e.props['aria-label'] === 'Tile property value')!.props, type: elements.find((e) => e.props['aria-label'] === 'Tile property value type')!.props, set: elements.find((e) => e.props.className === 'custom-property-set')!.props, remove: elements.find((e) => e.props['aria-label'] === 'Delete tile property kept')!.props, error: elements.find((e) => e.props.role === 'alert')?.props.children };
  };
  return { props, render, onChange, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}

describe('custom property confirmation', () => {
  it('submits the latest explicit String choice before repaint and retains it for the next entry', async () => {
    const f = fixture(); const view = f.render(); view.type.onChange({ currentTarget: { value: 'string' } }); view.value.onChange({ currentTarget: { value: 'true' } }); view.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: 'true' }, 'set');
    f.resolve(true); await flush(); expect(f.render().type.value).toBe('string'); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe('');
  });
  it('refuses invalid explicit Number without dispatch and permits a deliberate String correction', () => {
    const f = fixture(); const view = f.render(); view.type.onChange({ currentTarget: { value: 'number' } }); view.value.onChange({ currentTarget: { value: 'Infinity' } }); view.set.onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/finite number/); expect(f.props.valueDraft).toBe('Infinity');
    const latest = f.render(); latest.type.onChange({ currentTarget: { value: 'string' } }); latest.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: 'Infinity' }, 'set');
  });
  it('validates explicit Boolean without silently inferring another type', () => {
    const f = fixture(); const view = f.render(); view.type.onChange({ currentTarget: { value: 'boolean' } }); view.value.onChange({ currentTarget: { value: 'True' } }); view.set.onClick();
    expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/lowercase true or false/);
    const latest = f.render(); latest.value.onChange({ currentTarget: { value: 'false' } }); latest.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: false }, 'set');
  });
  it('keeps type and exact text through pending, refusal and explicit retry', async () => {
    const f = fixture(); const view = f.render(); view.type.onChange({ currentTarget: { value: 'string' } }); view.set.onClick();
    view.type.onChange({ currentTarget: { value: 'number' } }); expect(f.render().type.value).toBe('string'); expect(f.render().type.disabled).toBe(true);
    f.resolve(false); await flush(); expect(f.render().type.value).toBe('string'); expect(f.props.valueDraft).toBe('0.25');
    f.render().set.onClick(); expect(f.onChange).toHaveBeenCalledTimes(2); expect(f.onChange).toHaveBeenLastCalledWith({ kept: 'original', speed: '0.25' }, 'set');
  });
  it('retires type choices and submission on unmount', () => {
    const f = fixture(); const view = f.render(); hooks.cleanups.forEach((cleanup) => cleanup()); const updates = hooks.updates;
    view.type.onChange({ currentTarget: { value: 'string' } }); view.set.onClick(); expect(hooks.updates).toBe(updates); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('retains submitted name/value through pending and refusal, then clears on confirmed success', async () => {
    const f = fixture(); const view = f.render(); view.set.onClick();
    expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25');
    view.set.onClick(); view.remove.onClick(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', speed: 0.25 }, 'set');
    expect(f.render().name.readOnly).toBe(true); view.name.onChange({ currentTarget: { value: 'ignored' } }); expect(f.props.nameDraft).toBe(' speed ');
    f.resolve(false); await flush(); expect(f.props.nameDraft).toBe(' speed '); expect(f.render().error).toMatch(/not applied/i);
    f.render().set.onClick(); f.resolve(true); await flush(); expect(f.props.nameDraft).toBe(''); expect(f.props.valueDraft).toBe(''); expect(f.render().error).toBeUndefined();
    expect(f.props.properties).toEqual({ kept: 'original' });
  });

  it('submits both latest input values before repaint without losing exact text', () => {
    const f = fixture(); const view = f.render();
    view.name.onChange({ currentTarget: { value: '  description  ' } }); view.value.onChange({ currentTarget: { value: '  exact text  ' } }); view.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ kept: 'original', description: '  exact text  ' }, 'set');
  });

  it('keeps a newer externally supplied draft even if it returns to the submitted text', async () => {
    const f = fixture(); f.render().set.onClick();
    f.props.nameDraft = 'other'; f.render(); f.props.nameDraft = ' speed '; f.render();
    f.resolve(true); await flush(); expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25');
  });

  it('contains uncertainty without replay and never clears drafts after unmount', async () => {
    const f = fixture(); f.render().set.onClick(); f.reject(); await flush(); expect(f.onChange).toHaveBeenCalledOnce();
    expect(f.render().error).toMatch(/could not be confirmed/i); expect(f.props.nameDraft).toBe(' speed ');
    f.render().set.onClick(); hooks.cleanups.forEach((cleanup) => cleanup()); const updates = hooks.updates;
    f.resolve(true); await flush(); expect(hooks.updates).toBe(updates); expect(f.props.onNameDraftChange).not.toHaveBeenCalled();
  });

  it('holds deletion pending and preserves the unsubmitted property draft on success', async () => {
    const f = fixture(); const view = f.render(); view.remove.onClick(); view.set.onClick();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith({}, 'delete'); expect(f.props.properties).toEqual({ kept: 'original' });
    f.resolve(true); await flush(); expect(f.props.nameDraft).toBe(' speed '); expect(f.props.valueDraft).toBe('0.25');
  });
});
