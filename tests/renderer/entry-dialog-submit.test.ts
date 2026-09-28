import { type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryDialog } from '../../src/renderer/components/EditorDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; });

function render(props: Parameters<typeof EntryDialog>[0]) {
  hooks.cursor = 0;
  const elements: ReactElement<any>[] = [];
  const visit = (value: any) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value?.props) { elements.push(value); visit(value.props.children); }
  };
  visit(EntryDialog(props));
  const form = elements.find((entry) => entry.type === 'form')!.props;
  const input = elements.find((entry) => entry.type === 'input')!.props;
  const submit = elements.find((entry) => entry.type === 'button' && entry.props.type === 'submit')!.props;
  const cancel = elements.find((entry) => entry.type === 'button' && entry.props.type === 'button')!.props;
  const error = elements.find((entry) => entry.props.role === 'alert')?.props.children;
  return { form, input, submit, cancel, error };
}
function deferred() {
  let resolve!: () => void; let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const event = () => ({ preventDefault: vi.fn() });
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('entry dialog source submission callbacks', () => {
  it('admits only one pending submission even before React renders the disabled button', async () => {
    const pending = deferred();
    const props = { title: 'Duration', label: 'Milliseconds', initialValue: '120', onSubmit: vi.fn(() => pending.promise), onClose: vi.fn() };
    const first = render(props);
    first.form.onSubmit(event()); first.form.onSubmit(event());
    expect(props.onSubmit).toHaveBeenCalledExactlyOnceWith('120');
    const busy = render(props);
    expect(busy.submit.disabled).toBe(true); expect(busy.form['aria-busy']).toBe(true);
    pending.resolve(); await flush();
    expect(render(props).submit.disabled).toBe(false);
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
    const ready = render(props); expect(ready.input.readOnly).toBe(false);
    ready.input.onChange({ target: { value: 'Run' } }); expect(render(props).input.value).toBe('Run');
  });

  it('respects validation and recovers from a failed submit without an unhandled rejection', async () => {
    const pending = deferred();
    const props = { title: 'Duration', label: 'Milliseconds', initialValue: '0', validate: (value: string) => Number(value) > 0 ? undefined : 'Use a positive duration.', onSubmit: vi.fn(() => pending.promise), onClose: vi.fn() };
    let view = render(props); view.form.onSubmit(event());
    expect(props.onSubmit).not.toHaveBeenCalled(); expect(view.error).toBe('Use a positive duration.');
    view.input.onChange({ target: { value: '120' } }); view = render(props); view.form.onSubmit(event());
    pending.reject(new Error('Connection lost')); await flush();
    view = render(props);
    expect(view.submit.disabled).toBe(false); expect(view.input.value).toBe('120');
    expect(view.error).toMatch(/Could not confirm the update/);
    props.onSubmit.mockImplementation(() => Promise.resolve());
    view.form.onSubmit(event()); await flush();
    expect(props.onSubmit).toHaveBeenCalledTimes(2); expect(render(props).error).toBeUndefined();
  });
});
