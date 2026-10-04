import { type ReactElement } from 'react';
import { createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFramePropertiesDialog } from '../../src/renderer/components/SpriteFramePropertiesDialog';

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
const nativeInputSources: { isConnected: boolean; value: string }[] = [];
const nativeInputDisposals: ((source: unknown) => void)[] = [];
afterEach(() => { nativeInputDisposals.splice(0).forEach((dispose) => dispose(null)); nativeInputSources.forEach((source) => { source.isConnected = false; }); nativeInputSources.length = 0; hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });

function render(props: Parameters<typeof SpriteFramePropertiesDialog>[0]) {
  hooks.cursor = 0;
  const elements: ReactElement<any>[] = [];
  const visit = (value: any) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value?.props) { elements.push(value); visit(value.props.children); }
  };
  visit(SpriteFramePropertiesDialog(props));
  const inputs = elements.filter((entry) => entry.type === 'input').map((entry) => entry.props);
  nativeInputDisposals.splice(0).forEach((dispose) => dispose(null));
  const nativeInputs = inputs.map((input, index) => {
    const source = nativeInputSources[index] ??= { isConnected: true, value: String(input.value) };
    if (typeof input.ref === 'function') { input.ref(source); nativeInputDisposals.push(input.ref); }
    return { ...input, onChange: (event: { target: { value: string } }) => { source.value = event.target.value; input.onChange({ target: source, currentTarget: source }); } };
  });
  return {
    surface: elements[0].props, name: nativeInputs[0], duration: nativeInputs[1],
    form: elements.find((entry) => entry.type === 'form')!.props,
    submit: elements.find((entry) => entry.type === 'button' && entry.props.type === 'submit')!.props,
    cancel: elements.find((entry) => entry.type === 'button' && entry.props.type === 'button')!.props,
    error: elements.find((entry) => entry.props.role === 'alert')?.props.children,
  };
}
function fixture() {
  const sprite = createPixelSprite('Sprite', 2, 2); const frame = sprite.frames[sprite.frameIds[0]];
  return { frame, initial: { frameId: frame.id, frameRevision: frame.revision, durationMs: frame.durationMs, name: frame.name }, frameNumber: 1, onSubmit: vi.fn<(value: { name: string; durationMs: number }) => Promise<boolean>>(async () => true), onClose: vi.fn(), returnFocusRef: { current: null } };
}
function deferred() {
  let resolve!: (value: boolean) => void; let reject!: (reason?: unknown) => void;
  const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const event = () => ({ preventDefault: vi.fn() });
const change = (value: string) => ({ target: { value } });
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe('frame properties dialog source interactions', () => {
  it('submits the latest complete values once before repaint and consumes confirmed success', async () => {
    const p = fixture(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const first = render(p); first.name.onChange(change('Run')); first.duration.onChange(change('250'));
    first.form.onSubmit(event()); first.form.onSubmit(event());
    first.name.onChange(change('Later')); first.duration.onChange(change('500'));
    expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith({ name: 'Run', durationMs: 250 });
    const busy = render(p); expect(busy.name.value).toBe('Run'); expect(busy.duration.value).toBe('250');
    expect(busy.submit.disabled).not.toBe(true); expect(busy.submit['aria-disabled']).toBe(true); expect(busy.name.readOnly).toBe(true); expect(busy.form['aria-busy']).toBe(true);
    pending.resolve(true); await flush(); const done = render(p); done.form.onSubmit(event());
    expect(p.onSubmit).toHaveBeenCalledOnce(); expect(done.submit.disabled).not.toBe(true); expect(done.submit['aria-disabled']).toBe(true); expect(done.submit.children).toBe('Applied'); expect(done.duration.readOnly).toBe(true);
    expect(p.onClose).not.toHaveBeenCalled(); // Parent owns source-guarded completion.
  });
  it('validates both latest raw fields and accepts corrections before repaint', async () => {
    const p = fixture(); const view = render(p);
    view.name.onChange(change('  ')); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
    view.name.onChange(change('Run')); view.duration.onChange(change('1.5')); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
    view.duration.onChange(change('')); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
    view.duration.onChange(change('175')); view.form.onSubmit(event()); await flush();
    expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith({ name: 'Run', durationMs: 175 });
  });
  it('retains drafts and blocks a changed source instead of adopting another frame name', () => {
    const p = fixture(); let view = render(p); view.name.onChange(change('My name')); view.duration.onChange(change('345'));
    view = render({ ...p, frame: { ...p.frame, name: 'Agent name' } });
    expect(view.name.value).toBe('My name'); expect(view.duration.value).toBe('345'); expect(view.error).toMatch(/changed while/);
    view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
  });
  it.each(['refused', 'uncertain'])('retains input and exposes a %s result without replay', async (outcome) => {
    const p = fixture(); p.onSubmit.mockImplementation(async () => { if (outcome === 'uncertain') throw new Error('Disconnected'); return false; });
    const view = render(p); view.name.onChange(change('My name')); view.form.onSubmit(event()); await flush();
    const failed = render(p); expect(failed.name.value).toBe('My name'); expect(failed.submit.disabled).not.toBe(true); expect(failed.submit['aria-disabled']).toBe(false);
    expect(failed.error).toMatch(outcome === 'uncertain' ? /Could not confirm/ : /not updated/); expect(p.onSubmit).toHaveBeenCalledOnce(); expect(p.onClose).not.toHaveBeenCalled();
  });
  it('lets Cancel close once while pending and retires late failure and old callbacks', async () => {
    const p = fixture(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const view = render(p); view.form.onSubmit(event()); view.cancel.onClick(); view.surface.onClose();
    pending.reject(new Error('Late')); await flush(); view.form.onSubmit(event()); view.name.onChange(change('Late input'));
    expect(p.onClose).toHaveBeenCalledOnce(); expect(p.onSubmit).toHaveBeenCalledOnce(); expect(render(p).error).toBeUndefined(); expect(render(p).name.value).toBe(p.initial.name);
  });
  it('retires submission and feedback after layout unmount', async () => {
    const p = fixture(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const view = render(p); view.form.onSubmit(event()); hooks.cleanups.splice(0).forEach((cleanup) => cleanup());
    pending.reject(new Error('Late')); await flush(); view.form.onSubmit(event()); view.cancel.onClick();
    expect(p.onClose).not.toHaveBeenCalled(); expect(p.onSubmit).toHaveBeenCalledOnce(); expect(render(p).error).toBeUndefined();
  });
  it('keeps duration autofocus and forwards the exact deleted-frame focus fallback', () => {
    const p = fixture(); const view = render(p);
    expect(view.duration.autoFocus).toBe(true); expect(view.name.autoFocus).toBeUndefined();
    expect(view.surface.returnFocusRef).toBe(p.returnFocusRef); expect(view.surface.title).toBe('Frame 1 properties');
  });
  it.each(['invalid duration', 'changed source'])('retains the primary keyboard stop for %s without dispatch', (reason) => {
    const p = fixture(); let view = render(p);
    if (reason === 'invalid duration') { view.duration.onChange(change('1.5')); view = render(p); }
    else view = render({ ...p, frame: { ...p.frame, revision: p.frame.revision + 1 } });
    expect(view.submit.disabled).not.toBe(true); expect(view.submit['aria-disabled']).toBe(true);
    expect(view.surface.className).toBe('frame-properties-dialog');
    view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled(); expect(p.onClose).not.toHaveBeenCalled();
    expect(view.duration.readOnly).toBe(false); expect(view.cancel.disabled).not.toBe(true);
  });
});
