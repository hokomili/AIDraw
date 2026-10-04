import { type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryDialog } from '../../src/renderer/components/EditorDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (!previous || !dependencies.every((value, i) => value === previous.dependencies[i])) hooks.values[index] = { callback, dependencies }; return hooks.values[index].callback; },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && dependencies.every((value, i) => value === previous[i])) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
let nativeInputSource: { isConnected: boolean; value: string } | undefined, nativeInputDispose: ((source: { isConnected: boolean; value: string } | null) => void) | undefined;
afterEach(() => { if (nativeInputSource) nativeInputSource.isConnected = false; nativeInputDispose?.(null); nativeInputSource = undefined; nativeInputDispose = undefined; hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });

function render(props: Parameters<typeof EntryDialog>[0]) {
  nativeInputDispose?.(null); nativeInputDispose = undefined;
  hooks.cursor = 0;
  const elements: ReactElement<any>[] = [];
  const visit = (value: any) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value?.props) { elements.push(value); visit(value.props.children); }
  };
  visit(EntryDialog(props));
  const form = elements.find((entry) => entry.type === 'form')!.props;
  const actualInput = elements.find((entry) => entry.type === 'input')!.props, source = nativeInputSource ?? (nativeInputSource = { isConnected: true, value: '' }), change = actualInput.onChange;
  if (typeof actualInput.ref === 'function') { nativeInputDispose = actualInput.ref; actualInput.ref(source); }
  const input = { ...actualInput, onChange: (event: { target: { value: string } }) => { source.value = event.target.value; change({ target: source, currentTarget: source }); } };
  const submit = elements.find((entry) => entry.type === 'button' && entry.props.type === 'submit')!.props;
  const cancel = elements.find((entry) => entry.type === 'button' && entry.props.type === 'button')!.props;
  const error = elements.find((entry) => entry.props.role === 'alert')?.props.children;
  return { form, input, submit, cancel, error, surface: elements[0].props };
}
function deferred() {
  let resolve!: () => void; let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const event = () => ({ preventDefault: vi.fn() });
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('entry dialog shared submit keyboard stop', () => {
  it.each(['', '   '])('keeps invalid name %j reachable without forwarding submission', initialValue => {
    const props = { title: 'Name', label: 'Item name', initialValue, validate: (value: string) => value.trim() ? undefined : 'Enter a name.', onSubmit: vi.fn(), onClose: vi.fn() };
    const view = render(props); expect(view.submit.disabled).not.toBe(true); expect(view.submit['aria-disabled']).toBe(true); view.form.onSubmit(event()); expect(props.onSubmit).not.toHaveBeenCalled(); expect(render(props).input.value).toBe(initialValue);
  });
  it.each(['resolved', 'failed'])('retains its pending stop and becomes available after %s settlement', async outcome => {
    const pending = deferred(); const props = { title: 'Name', label: 'Item name', initialValue: 'Walk', onSubmit: vi.fn(() => pending.promise), onClose: vi.fn() };
    render(props).form.onSubmit(event()); const busy = render(props); expect(busy.submit.disabled).not.toBe(true); expect(busy.submit['aria-disabled']).toBe(true); expect(busy.input.readOnly).toBe(true); busy.form.onSubmit(event()); expect(props.onSubmit).toHaveBeenCalledOnce();
    if (outcome === 'failed') pending.reject(new Error('Controlled failure')); else pending.resolve(); await flush(); const settled = render(props); expect(settled.submit.disabled).not.toBe(true); expect(settled.submit['aria-disabled']).toBe(false); expect(settled.input.value).toBe('Walk'); expect(props.onClose).not.toHaveBeenCalled();
  });
});

describe('entry dialog source submission callbacks', () => {
  it('admits only one pending submission even before React renders the unavailable button', async () => {
    const pending = deferred();
    const props = { title: 'Duration', label: 'Milliseconds', initialValue: '120', onSubmit: vi.fn(() => pending.promise), onClose: vi.fn() };
    const first = render(props);
    first.form.onSubmit(event()); first.form.onSubmit(event());
    expect(props.onSubmit).toHaveBeenCalledExactlyOnceWith('120');
    const busy = render(props);
    expect(busy.submit.disabled).not.toBe(true); expect(busy.submit['aria-disabled']).toBe(true); expect(busy.form['aria-busy']).toBe(true);
    pending.resolve(); await flush();
    expect(render(props).submit.disabled).not.toBe(true); expect(render(props).submit['aria-disabled']).toBe(false);
  });

  it('keeps the submitted value fixed while pending while still allowing explicit Cancel', async () => {
    const pending = deferred();
    const props = { title: 'Name', label: 'Name', initialValue: 'Walk', onSubmit: vi.fn(() => pending.promise), onClose: vi.fn() };
    const first = render(props); first.form.onSubmit(event());
    first.input.onChange({ target: { value: 'Run' } }); // Same callback before a repaint.
    const busy = render(props);
    expect(busy.input.value).toBe('Walk'); expect(busy.input.readOnly).toBe(true);
    busy.cancel.onClick(); expect(props.onClose).toHaveBeenCalledOnce();
    pending.resolve(); await flush();
    const closed = render(props); closed.input.onChange({ target: { value: 'Run' } }); closed.form.onSubmit(event()); expect(render(props).input.value).toBe('Walk'); expect(props.onSubmit).toHaveBeenCalledOnce();
  });

  it('respects validation and recovers from a failed submit without an unhandled rejection', async () => {
    const pending = deferred();
    const props = { title: 'Duration', label: 'Milliseconds', initialValue: '0', validate: (value: string) => Number(value) > 0 ? undefined : 'Use a positive duration.', onSubmit: vi.fn(() => pending.promise), onClose: vi.fn() };
    let view = render(props); view.form.onSubmit(event());
    expect(props.onSubmit).not.toHaveBeenCalled(); expect(view.error).toBe('Use a positive duration.');
    view.input.onChange({ target: { value: '120' } }); view = render(props); view.form.onSubmit(event());
    pending.reject(new Error('Connection lost')); await flush();
    view = render(props);
    expect(view.submit.disabled).not.toBe(true); expect(view.submit['aria-disabled']).toBe(false); expect(view.input.value).toBe('120');
    expect(view.error).toMatch(/Could not confirm the update/);
    props.onSubmit.mockImplementation(() => Promise.resolve());
    view.form.onSubmit(event()); await flush();
    expect(props.onSubmit).toHaveBeenCalledTimes(2); expect(render(props).error).toBeUndefined();
  });
});


describe('entry dialog latest input and lifetime', () => {
  const props = () => ({ title: 'Name', label: 'Stamp name', initialValue: 'Walk', validate: (value: string) => value.trim() ? undefined : 'Enter a name.', onSubmit: vi.fn<(value: string) => Promise<void>>(async () => undefined), onClose: vi.fn() });
  it('submits the latest text before repaint', async () => {
    const p = props(); const view = render(p); view.input.onChange({ target: { value: 'Run' } }); view.form.onSubmit(event()); await flush(); expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith('Run');
  });
  it('rejects newly invalid input instead of submitting the earlier valid text', () => {
    const p = props(); const view = render(p); view.input.onChange({ target: { value: '' } }); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled(); expect(render(p).error).toBe('Enter a name.');
  });
  it('accepts a newly corrected value despite its earlier validation error', async () => {
    const p = { ...props(), initialValue: '' }; const view = render(p); view.input.onChange({ target: { value: 'Run' } }); view.form.onSubmit(event()); await flush(); expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith('Run');
  });
  it('closes once and retires both input and submission', () => {
    const p = props(); const view = render(p); view.cancel.onClick(); view.cancel.onClick(); view.input.onChange({ target: { value: 'Run' } }); view.form.onSubmit(event()); expect(p.onClose).toHaveBeenCalledOnce(); expect(p.onSubmit).not.toHaveBeenCalled(); expect(render(p).input.value).toBe('Walk');
  });
  it('discards late failure feedback and callbacks after layout unmount', async () => {
    const p = props(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise); const view = render(p); view.form.onSubmit(event()); hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); pending.reject(new Error('Late failure')); await flush(); view.form.onSubmit(event()); view.cancel.onClick(); expect(p.onSubmit).toHaveBeenCalledOnce(); expect(p.onClose).not.toHaveBeenCalled(); expect(render(p).error).toBeUndefined();
  });
});


describe('entry dialog focus fallback forwarding', () => {
  it('passes the exact stable fallback to its dialog surface', () => {
    const returnFocusRef = { current: null };
    const view = render({ title: 'Duration', label: 'Milliseconds', initialValue: '120', onSubmit: vi.fn(), onClose: vi.fn(), returnFocusRef });
    expect(view.surface.returnFocusRef).toBe(returnFocusRef);
  });
});
