import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmedNumberInput } from '../../src/renderer/components/ConfirmedNumberInput';
import { ConfirmedTextInput } from '../../src/renderer/components/ConfirmedTextInput';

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
const flush = async () => { for (let index = 0; index < 6; index++) await Promise.resolve(); };
const source = () => ({ isConnected: true, value: '' });
type Source = ReturnType<typeof source>;
type Route = 'change' | 'blur' | 'Enter' | 'Escape';
const key = (native: Source, name: string, flags: Record<string, unknown> = {}) => ({ currentTarget: native, key: name, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags });

function fixture(kind: 'number' | 'text') {
  const originalCommit = vi.fn<(value: any) => Promise<boolean>>(async () => false);
  let props = { 'aria-label': 'Bound field', value: kind === 'number' ? 10 : 'Original', maxLength: 80, min: 0, max: 1_000, integer: true, disabled: false, pending: false, onCommit: originalCommit }, native = source();
  const render = (update: Partial<typeof props> = {}, nextSource = native) => {
    props = { ...props, ...update }; native = nextSource; hooks.cursor = 0;
    const elements: ReactElement<any>[] = [];
    const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } };
    visit(kind === 'number' ? ConfirmedNumberInput(props as any) : ConfirmedTextInput(props as any));
    const input = elements.find(entry => entry.type === 'input')!.props;
    input.ref?.(native); hooks.pending.splice(0).forEach(run => run());
    return { ...input, native, error: elements.find(entry => entry.props.role === 'alert')?.props.children };
  };
  const dispatch = (view: ReturnType<typeof render>, route: Route, raw = kind === 'number' ? '25' : '  Authored  ') => {
    view.native.value = raw; const event = key(view.native, route);
    if (route === 'change') view.onChange({ ...event, target: { value: 'different target' } });
    else if (route === 'blur') view.onBlur(event);
    else view.onKeyDown(event);
    return event;
  };
  return { render, dispatch, originalCommit, props: () => props, draft: () => hooks.values[0].value, value: kind === 'number' ? 25 : 'Authored' };
}

describe.each(['number', 'text'] as const)('confirmed native input source ownership %s', kind => {
  const retirements = (['detached', 'unregistered', 'replacement'] as const).flatMap(cause => (['change', 'blur', 'Enter', 'Escape'] as const).map(route => ({ cause, route })));
  it.each(retirements)('refuses $route from a $cause input without changing its bound edit', async ({ cause, route }) => {
    const f = fixture(kind), view = f.render(); f.dispatch(view, 'change');
    const draft = f.draft();
    if (cause === 'detached') view.native.isConnected = false;
    else if (cause === 'unregistered') view.ref?.(null);
    else view.ref?.(source());
    const delivered = f.dispatch(view, route, kind === 'number' ? '99' : 'Stolen draft'); await flush();
    expect(f.originalCommit).not.toHaveBeenCalled();
    expect(f.draft()).toBe(draft);
    expect([delivered.preventDefault.mock.calls, delivered.stopPropagation.mock.calls]).toEqual([[], []]);
  });

  it('uses the current native value and leaves drafts unsubmitted', () => {
    const f = fixture(kind), view = f.render(); f.dispatch(view, 'change');
    expect(f.draft()).toBe(kind === 'number' ? '25' : '  Authored  ');
    expect(f.originalCommit).not.toHaveBeenCalled();
  });

  it('keeps a saved callback live on the same input across canonical refresh', async () => {
    const f = fixture(kind), saved = f.render(); f.dispatch(saved, 'change');
    const newer = vi.fn<(value: any) => Promise<boolean>>(async () => true), current = f.render({ value: kind === 'number' ? 100 : 'Concurrent', onCommit: newer });
    f.dispatch(saved, 'Enter'); await flush();
    expect(current.native).toBe(saved.native);
    expect(f.originalCommit).toHaveBeenCalledExactlyOnceWith(f.value);
    expect(newer).not.toHaveBeenCalled();
    expect(f.draft()).toBe(kind === 'number' ? '25' : '  Authored  ');
  });

  it('keeps its bound edit through a blocked interval and resumes through the same native input', async () => {
    const f = fixture(kind), saved = f.render(); f.dispatch(saved, 'change');
    f.render({ disabled: true, value: kind === 'number' ? 100 : 'Concurrent' }); const blocked = f.dispatch(saved, 'Enter');
    expect(f.originalCommit).not.toHaveBeenCalled(); expect(blocked.preventDefault).not.toHaveBeenCalled();
    f.render({ disabled: false }); f.dispatch(saved, 'blur'); await flush();
    expect(f.originalCommit).toHaveBeenCalledExactlyOnceWith(f.value);
    expect(f.draft()).toBe(kind === 'number' ? '25' : '  Authored  ');
  });

  it('keeps the successor input after older null cleanup', async () => {
    const f = fixture(kind), old = f.render(); f.dispatch(old, 'change');
    const current = f.render({}, source()); old.ref?.(null); f.dispatch(current, 'blur'); await flush();
    expect(f.originalCommit).toHaveBeenCalledExactlyOnceWith(f.value);
    expect(f.draft()).toBe(kind === 'number' ? '25' : '  Authored  ');
  });

  it('retains native typing/navigation and handled/composing/modified action keys', () => {
    const f = fixture(kind), view = f.render(); f.dispatch(view, 'change');
    for (const name of ['Enter', 'Escape']) for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      const event = key(view.native, name, flags); view.onKeyDown(event);
      expect([event.preventDefault.mock.calls, event.stopPropagation.mock.calls]).toEqual([[], []]);
      expect(f.originalCommit).not.toHaveBeenCalled();
    }
    for (const name of ['Tab', 'ArrowLeft', '3']) {
      const event = key(view.native, name); view.onKeyDown(event);
      expect([event.preventDefault.mock.calls, event.stopPropagation.mock.calls]).toEqual([[], []]);
    }
  });
});
