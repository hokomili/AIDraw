import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryDialog } from '../../src/renderer/components/EditorDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: any) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = typeof initial === 'function' ? initial() : initial; return [hooks.values[i], (value: any) => { hooks.values[i] = typeof value === 'function' ? value(hooks.values[i]) : value; }]; },
  useRef: (initial: unknown) => { const i = hooks.cursor++; return hooks.values[i] ?? (hooks.values[i] = { current: initial }); },
  useCallback: (callback: unknown, dependencies: unknown[]) => { const i = hooks.cursor++, old = hooks.values[i]; if (!old || !dependencies.every((value,j) => Object.is(value,old.dependencies[j]))) hooks.values[i] = { callback, dependencies }; return hooks.values[i].callback; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies: unknown[]) => { const i = hooks.cursor++, old = hooks.values[i]; if (old && dependencies.every((value,j) => Object.is(value,old[j]))) return; hooks.values[i] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; });
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
function event(handled = false) { const value = { defaultPrevented: handled, preventDefault: vi.fn(() => { value.defaultPrevented = true; }) }; return value; }
function fixture(initialValue = 'Walk') {
  const props: Parameters<typeof EntryDialog>[0] = { title: 'Name', label: 'Name', initialValue, validate: vi.fn(value => value.trim() ? undefined : 'Enter a name.'), onSubmit: vi.fn<(value: string) => Promise<void>>(async () => undefined), onClose: vi.fn() };
  const native = { isConnected: true, value: initialValue };
  const render = () => {
    hooks.cursor = 0;
    const nodes = descendants(EntryDialog(props)), input = nodes.find(node => node.type === 'input')!.props;
    input.ref(native);
    return { input, change: (value: string) => { native.value = value; input.onChange({ currentTarget: native }); }, form: nodes.find(node => node.type === 'form')!.props, submit: nodes.find(node => node.type === 'button' && node.props.type === 'submit')!.props, cancel: nodes.find(node => node.type === 'button' && node.props.type === 'button')!.props, error: nodes.find(node => node.props.role === 'alert')?.props.children };
  };
  return { props, render, unmount: () => hooks.cleanups.splice(0).forEach(cleanup => cleanup()) };
}
function held() { let resolve!: () => void; const promise = new Promise<void>(yes => { resolve = yes; }); return { promise, resolve }; }

describe('shared entry dialog already-handled submit ownership', () => {
  it.each(['ready', 'invalid', 'pending', 'closed', 'unmounted'] as const)('leaves a handled %s submission with its earlier owner', async condition => {
    const f = fixture(condition === 'invalid' ? '' : 'Walk'), work = held();
    if (condition === 'pending') vi.mocked(f.props.onSubmit).mockImplementation(() => work.promise);
    const first = f.render();
    if (condition === 'pending') first.form.onSubmit(event());
    else if (condition === 'closed') first.cancel.onClick();
    else if (condition === 'unmounted') f.unmount();
    const view = f.render(), before = { value: view.input.value, busy: view.form['aria-busy'], error: view.error, submitted: vi.mocked(f.props.onSubmit).mock.calls.length, closed: vi.mocked(f.props.onClose).mock.calls.length };
    vi.mocked(f.props.validate!).mockClear(); const cancelled = event(true); view.form.onSubmit(cancelled); await flush();
    expect(cancelled.preventDefault).not.toHaveBeenCalled(); expect(f.props.validate).not.toHaveBeenCalled();
    expect(f.props.onSubmit).toHaveBeenCalledTimes(before.submitted); expect(f.props.onClose).toHaveBeenCalledTimes(before.closed);
    const after = f.render(); expect({ value: after.input.value, busy: after.form['aria-busy'], error: after.error }).toEqual({ value: before.value, busy: before.busy, error: before.error });
    if (condition === 'pending') { work.resolve(); await flush(); }
  });
  it('keeps the latest raw draft for a subsequent fresh event before repaint', async () => {
    const f = fixture(), view = f.render(); view.change('Run'); vi.mocked(f.props.validate!).mockClear(); const cancelled = event(true); view.form.onSubmit(cancelled); await flush();
    expect(f.props.onSubmit).not.toHaveBeenCalled(); expect(f.props.validate).not.toHaveBeenCalled(); expect(cancelled.preventDefault).not.toHaveBeenCalled();
    const fresh = event(); view.form.onSubmit(fresh); await flush(); expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith('Run'); expect(fresh.preventDefault).toHaveBeenCalledOnce(); expect(f.render().input.value).toBe('Run');
  });
  it('preserves an earlier ambiguous failure until an explicit fresh retry', async () => {
    const f = fixture(); vi.mocked(f.props.onSubmit).mockRejectedValueOnce(new Error('lost reply')); f.render().form.onSubmit(event()); await flush(); const failed = f.render(); expect(failed.error).toMatch(/Could not confirm/);
    vi.mocked(f.props.validate!).mockClear(); const cancelled = event(true); failed.form.onSubmit(cancelled); await flush(); expect(f.props.onSubmit).toHaveBeenCalledOnce(); expect(f.props.validate).not.toHaveBeenCalled(); expect(cancelled.preventDefault).not.toHaveBeenCalled(); expect(f.render().error).toBe(failed.error);
    f.render().form.onSubmit(event()); await flush(); expect(f.props.onSubmit).toHaveBeenCalledTimes(2); expect(f.render().error).toBeUndefined();
  });
  it('does not replay the same already-prevented native event after settlement', async () => {
    const f = fixture(), view = f.render(), same = event(); view.form.onSubmit(same); await flush(); expect(same.defaultPrevented).toBe(true); view.form.onSubmit(same); await flush();
    expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith('Walk'); expect(same.preventDefault).toHaveBeenCalledOnce();
  });
});

describe('shared entry dialog ordinary submission controls', () => {
  it('prevents navigation and submits an ordinary current value', async () => { const f = fixture(), native = event(); f.render().form.onSubmit(native); await flush(); expect(native.preventDefault).toHaveBeenCalledOnce(); expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith('Walk'); expect(f.props.onClose).not.toHaveBeenCalled(); });
  it('uses a newly corrected value through the saved live form callback', async () => { const f = fixture(''), view = f.render(); view.change('Run'); view.form.onSubmit(event()); await flush(); expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith('Run'); expect(f.render().error).toBeUndefined(); });
  it('validates the latest incomplete value through a saved live callback', async () => { const f = fixture(), view = f.render(); view.change(''); view.form.onSubmit(event()); await flush(); expect(f.props.onSubmit).not.toHaveBeenCalled(); expect(f.render().error).toBe('Enter a name.'); });
  it('keeps direct controls without a defaultPrevented flag compatible', async () => { const f = fixture(), direct = { preventDefault: vi.fn() }; f.render().form.onSubmit(direct); await flush(); expect(direct.preventDefault).toHaveBeenCalledOnce(); expect(f.props.onSubmit).toHaveBeenCalledExactlyOnceWith('Walk'); });
  it('retains pending exclusion for a second ordinary event', async () => { const f = fixture(), work = held(); vi.mocked(f.props.onSubmit).mockImplementation(() => work.promise); const view = f.render(); view.form.onSubmit(event()); const next = event(); view.form.onSubmit(next); expect(next.preventDefault).toHaveBeenCalledOnce(); expect(f.props.onSubmit).toHaveBeenCalledOnce(); expect(f.render().input.readOnly).toBe(true); work.resolve(); await flush(); expect(f.render().submit['aria-disabled']).toBe(false); });
  it('keeps an ordinary retired callback inert after unmount', async () => { const f = fixture(), view = f.render(), native = event(); f.unmount(); view.form.onSubmit(native); await flush(); expect(native.preventDefault).toHaveBeenCalledOnce(); expect(f.props.onSubmit).not.toHaveBeenCalled(); expect(f.props.onClose).not.toHaveBeenCalled(); });
});
