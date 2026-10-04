import type { ReactElement } from 'react';
import { createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureSpriteFrameRangeTiming } from '../../src/common/sprite-frame-range-timing';
import { SpriteFrameRangeTimingDialog } from '../../src/renderer/components/SpriteFrameRangeTimingDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => { hooks.cursor++; return callback; },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
const nativeInputSources: { isConnected: boolean; value: string }[] = [];
const nativeInputDisposals: ((source: unknown) => void)[] = [];
afterEach(() => { nativeInputDisposals.splice(0).forEach((dispose) => dispose(null)); nativeInputSources.forEach((source) => { source.isConnected = false; }); nativeInputSources.length = 0; hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; });
function fixture() {
  const sprite = createPixelSprite('Walk', 2, 2); const frame = sprite.frames[sprite.frameIds[0]];
  for (let i = 1; i < 4; i++) { const id = `frame-${i}`; sprite.frameIds.push(id); sprite.frames[id] = { ...frame, id, durationMs: 100 + i * 50 }; }
  return { sprite, draft: captureSpriteFrameRangeTiming(sprite), initial: { fromIndex: 1, toIndex: 2, durationMs: 150 }, onSubmit: vi.fn(async () => true), onClose: vi.fn(), returnFocusRef: { current: null } };
}
function render(props: Parameters<typeof SpriteFrameRangeTimingDialog>[0]) {
  hooks.cursor = 0; const elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
  visit(SpriteFrameRangeTimingDialog(props));
  const inputs = elements.filter((entry) => entry.type === 'input').map((entry) => entry.props);
  nativeInputDisposals.splice(0).forEach((dispose) => dispose(null));
  const nativeInputs = inputs.map((input, index) => {
    const source = nativeInputSources[index] ??= { isConnected: true, value: String(input.value) };
    if (typeof input.ref === 'function') { input.ref(source); nativeInputDisposals.push(input.ref); }
    return { ...input, onChange: (event: { target: { value: string } }) => { source.value = event.target.value; input.onChange({ target: source, currentTarget: source }); } };
  });
  const buttons = elements.filter((entry) => entry.type === 'button').map((entry) => entry.props);
  return { surface: elements[0].props, from: nativeInputs[0], to: nativeInputs[1], duration: nativeInputs[2], all: buttons[0], cancel: buttons[1], save: buttons[2], form: elements.find((entry) => entry.type === 'form')!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children, preview: elements.find((entry) => entry.props.className === 'entry-dialog-preview tag-range-preview')!.props.children };
}
const event = () => ({ preventDefault: vi.fn() });
const change = (value: string) => ({ target: { value } });
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function deferred() { let resolve!: (value: boolean) => void; let reject!: () => void; const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

describe('frame range timing dialog', () => {
  it('submits the latest inclusive range once, locks pending fields, and consumes success', async () => {
    const p = fixture(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const view = render(p); view.from.onChange(change('1')); view.to.onChange(change('4')); view.duration.onChange(change('250'));
    view.form.onSubmit(event()); view.form.onSubmit(event()); view.duration.onChange(change('500')); view.all.onClick();
    expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith({ fromIndex: 0, toIndex: 3, durationMs: 250 });
    const busy = render(p); expect(busy.duration.value).toBe('250'); expect(busy.from.readOnly).toBe(true); expect(busy.save.disabled).not.toBe(true); expect(busy.save['aria-disabled']).toBe(true);
    pending.resolve(true); await flush(); const done = render(p); done.form.onSubmit(event()); expect(p.onSubmit).toHaveBeenCalledOnce();
    expect(done.save.disabled).not.toBe(true); expect(done.save['aria-disabled']).toBe(true); expect(done.save.children).toBe('Applied'); expect(done.duration.readOnly).toBe(true);
  });
  it('retains incomplete text and admits corrections and All frames before repaint', async () => {
    const p = fixture(); const view = render(p);
    for (const text of ['', '0', '1.5', '60001']) { view.duration.onChange(change(text)); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled(); }
    view.duration.onChange(change('125')); view.from.onChange(change('4')); view.to.onChange(change('2')); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
    view.all.onClick(); view.form.onSubmit(event()); await flush();
    expect(p.onSubmit).toHaveBeenCalledExactlyOnceWith({ fromIndex: 0, toIndex: 3, durationMs: 125 });
  });
  it.each(['order', 'timing'])('keeps drafts visible and refuses a changed %s source', (kind) => {
    const p = fixture(); render(p).duration.onChange(change('345'));
    const sprite = structuredClone(p.sprite); if (kind === 'order') sprite.frameIds.reverse(); else sprite.frames[sprite.frameIds[1]].durationMs = 500;
    const view = render({ ...p, sprite }); expect(view.duration.value).toBe('345'); expect(view.error).toMatch(/changed/); view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled();
  });
  it.each(['refused', 'uncertain'])('retains input for an explicit retry after a %s result', async (outcome) => {
    const p = fixture(); p.onSubmit.mockImplementation(async () => { if (outcome === 'uncertain') throw new Error('Disconnected'); return false; });
    const view = render(p); view.duration.onChange(change('345')); view.form.onSubmit(event()); await flush();
    const failed = render(p); expect(failed.duration.value).toBe('345'); expect(failed.save.disabled).not.toBe(true); expect(failed.save['aria-disabled']).toBe(false); expect(failed.error).toMatch(outcome === 'refused' ? /not updated/ : /Could not confirm/); expect(p.onSubmit).toHaveBeenCalledOnce();
  });
  it('closes once while pending and retires late results and unmounted callbacks', async () => {
    const p = fixture(); const pending = deferred(); p.onSubmit.mockImplementation(() => pending.promise);
    const view = render(p); view.form.onSubmit(event()); view.cancel.onClick(); view.surface.onClose(); pending.reject(); await flush();
    hooks.cleanups.splice(0).forEach((cleanup) => cleanup()); view.form.onSubmit(event());
    expect(p.onClose).toHaveBeenCalledOnce(); expect(p.onSubmit).toHaveBeenCalledOnce(); expect(render(p).error).toBeUndefined();
  });
  it('shows the exact forward-pass duration and preserves the trigger focus fallback', () => {
    const p = fixture(); const view = render(p);
    expect(view.preview[0].props.children).toBe('Frames 2–3 · 2 frames');
    expect(view.preview[1].props.children).toContain('350 ms → 300 ms per forward pass');
    expect(view.duration.autoFocus).toBe(true); expect(view.surface.returnFocusRef).toBe(p.returnFocusRef);
  });
  it.each(['invalid duration', 'changed source'])('retains the primary keyboard stop for %s without dispatch', (reason) => {
    const p = fixture(); let view = render(p);
    if (reason === 'invalid duration') { view.duration.onChange(change('1.5')); view = render(p); }
    else { const sprite = structuredClone(p.sprite); sprite.frameIds.reverse(); view = render({ ...p, sprite }); }
    expect(view.save.disabled).not.toBe(true); expect(view.save['aria-disabled']).toBe(true);
    expect(view.surface.className).toBe('animation-tag-dialog frame-range-timing-dialog');
    view.form.onSubmit(event()); expect(p.onSubmit).not.toHaveBeenCalled(); expect(p.onClose).not.toHaveBeenCalled();
    expect(view.duration.readOnly).toBe(false); expect(view.cancel.disabled).not.toBe(true);
  });
});
