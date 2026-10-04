import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DitherPresetDialog } from '../../src/renderer/components/DitherPresetDialog';
import type { OrderedDitherPreferences } from '../../src/common/ordered-dither-preferences';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, pending: [] as (() => void)[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = { value: typeof initial === 'function' ? initial() : initial, set: (value: any) => { hooks.values[index].value = typeof value === 'function' ? value(hooks.values[index].value) : value; } };
    return [hooks.values[index].value, hooks.values[index].set];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown, deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (!previous || !deps.every((value, i) => Object.is(value, previous.deps[i]))) hooks.values[index] = { callback, deps };
    return hooks.values[index].callback;
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++, previous = hooks.values[index];
    if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
    const value = { deps, cleanup: undefined as (() => void) | undefined }; hooks.values[index] = value;
    hooks.pending.push(() => { previous?.cleanup?.(); value.cleanup = setup(); });
  },
}));
const unmount = () => { hooks.values.forEach(value => value?.cleanup?.()); hooks.pending = []; };
afterEach(() => { unmount(); hooks.values = []; hooks.cursor = 0; });

const source = () => ({ isConnected: true, value: '', focus: vi.fn(), scrollIntoView: vi.fn() });
type Source = ReturnType<typeof source>;
const bind = (ref: any, native: Source | null) => { if (typeof ref === 'function') ref(native); else if (ref) ref.current = native; };
function fixture() {
  const current = { matrixSize: 4 as const, coverage: 0.5, phaseX: 0, phaseY: 0 };
  const preferences: OrderedDitherPreferences = { current, presets: [{ ...current, id: 'fine', name: 'Fine' }], activePresetId: null };
  let props = { preferences, onSave: vi.fn(() => true), onApply: vi.fn(), onDelete: vi.fn(), onClose: vi.fn() }, native = source();
  let destination: { current: Source | null };
  const render = (update: Partial<typeof props> = {}, nextSource = native) => {
    props = { ...props, ...update }; native = nextSource; hooks.cursor = 0;
    const elements: ReactElement<any>[] = [];
    const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
    visit(DitherPresetDialog(props));
    const name = elements.find(entry => entry.type === 'input')!.props;
    bind(name.ref, native);
    destination ??= hooks.values.find(value => value?.current === native);
    hooks.pending.splice(0).forEach(run => run());
    return { name, native, form: elements.find(entry => entry.type === 'form')!.props, close: elements.find(entry => entry.type === 'button' && entry.props.children === 'Close')!.props };
  };
  const change = (view: ReturnType<typeof render>, value: string, target = 'different target') => {
    view.native.value = value; view.name.onChange({ currentTarget: view.native, target: { value: target } });
  };
  const save = (view: ReturnType<typeof render>) => view.form.onSubmit({ preventDefault: vi.fn() });
  return { render, change, save, props: () => props, name: () => hooks.values[0].value, destination: () => destination };
}

describe('dither preset native name source ownership', () => {
  it('saves the exact current native value after trimming', () => {
    const f = fixture(), view = f.render(); f.change(view, '  Crosshatch  '); f.save(view);
    expect(f.props().onSave).toHaveBeenCalledExactlyOnceWith('Crosshatch');
    expect(f.name()).toBe('');
  });

  it.each(['detached', 'unregistered', 'replacement', 'refresh', 'closed', 'unmount'] as const)('retires a %s name callback', cause => {
    const f = fixture(), old = f.render(), preferences = structuredClone(f.props().preferences);
    if (cause === 'detached') old.native.isConnected = false;
    else if (cause === 'unregistered') bind(old.name.ref, null);
    else if (cause === 'replacement') bind(old.name.ref, source());
    else if (cause === 'refresh') f.render({ preferences: structuredClone(preferences) });
    else if (cause === 'closed') old.close.onClick();
    else { bind(old.name.ref, null); old.native.isConnected = false; unmount(); }
    f.change(old, 'Wrong name', 'Wrong name'); f.save(old);
    expect(f.name()).toBe('');
    expect(f.props().onSave).not.toHaveBeenCalled();
    expect(f.props().preferences).toEqual(preferences);
    expect([f.props().onApply.mock.calls, f.props().onDelete.mock.calls]).toEqual([[], []]);
  });

  it('keeps the original focus ref object and successor destination after older null cleanup', () => {
    const f = fixture(), old = f.render(), destination = f.destination(), native = source(), current = f.render({}, native);
    bind(old.name.ref, null);
    expect(f.destination()).toBe(destination);
    expect(destination.current).toBe(native);
    f.change(current, 'Successor', 'Successor'); f.save(current);
    expect(f.props().onSave).toHaveBeenCalledExactlyOnceWith('Successor');
  });

  it('clears its current destination and refuses a current unregistered input', () => {
    const f = fixture(), view = f.render(); bind(view.name.ref, null);
    expect(f.destination().current).toBeNull();
    f.change(view, 'Unregistered', 'Unregistered'); f.save(view);
    expect(f.name()).toBe('');
    expect(f.props().onSave).not.toHaveBeenCalled();
  });

  it('accepts the current control after a same-input repaint', () => {
    const f = fixture(), old = f.render(); f.change(old, 'First', 'First');
    const current = f.render(); f.change(current, 'Second', 'Second'); f.save(current);
    expect(current.native).toBe(old.native);
    expect(f.props().onSave).toHaveBeenCalledExactlyOnceWith('Second');
  });

  it('keeps saved Save live for the latest name and current catalog', () => {
    const f = fixture(), saved = f.render();
    const preferences = { ...f.props().preferences, current: { ...f.props().preferences.current, coverage: 0.375 } };
    const current = f.render({ preferences }); f.change(current, '  New name  ', '  New name  '); f.save(saved);
    expect(f.props().onSave).toHaveBeenCalledExactlyOnceWith('New name');
    expect(f.props().preferences).toEqual(preferences);
    expect(f.name()).toBe('');
  });

  it('retains refused names and clears only an accepted retry', () => {
    const f = fixture(), view = f.render(); f.props().onSave.mockReturnValue(false); f.change(view, 'Retry', 'Retry'); f.save(view);
    expect(f.name()).toBe('Retry');
    f.props().onSave.mockReturnValue(true); f.save(view); f.save(view);
    expect(f.props().onSave.mock.calls).toEqual([['Retry'], ['Retry']]);
    expect(f.name()).toBe('');
  });

  it('updates the same focus ref when its native input is replaced', () => {
    const f = fixture(), view = f.render(), destination = f.destination(), replacement = source(); bind(view.name.ref, replacement);
    expect(f.destination()).toBe(destination);
    expect(destination.current).toBe(replacement);
    f.change({ ...view, native: replacement }, 'Replacement', 'Replacement'); f.save(view);
    expect(f.props().onSave).toHaveBeenCalledExactlyOnceWith('Replacement');
  });
});
