import { Children, isValidElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderedDitherPhaseInput } from '../../src/renderer/components/DitherPresetDialog';

const hooks = vi.hoisted(() => ({ values: [] as { current: unknown }[], cursor: 0 }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; });

type Source = { isConnected: boolean; value: string; blur: ReturnType<typeof vi.fn> };
type Route = 'change' | 'blur' | 'Enter' | 'Escape';
const routes: Route[] = ['change', 'blur', 'Enter', 'Escape'];
const source = (value = '-13'): Source => ({ isConnected: true, value, blur: vi.fn() });
const event = (native: Source, key = '', flags: Record<string, unknown> = {}) => ({
  currentTarget: native, target: { value: 'different target' }, key,
  nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags,
});

function fixture(axis: 'X' | 'Y') {
  const state = { draft: '-13' };
  let props = { axis, draft: state.draft, onDraftChange: vi.fn((value: string) => { state.draft = value; }), onCommit: vi.fn(), onCancel: vi.fn() };
  let native = source();
  const render = (update: Partial<typeof props> = {}, nextNative = native) => {
    props = { ...props, ...update }; native = nextNative; hooks.cursor = 0;
    const tree = OrderedDitherPhaseInput(props);
    const input = Children.toArray(tree.props.children).find(child => isValidElement(child) && child.type === 'input') as ReactElement<any>;
    input.props.ref?.(native);
    return { ...input.props, native };
  };
  const dispatch = (view: ReturnType<typeof render>, route: Route, value = '-19') => {
    view.native.value = value;
    const delivered = event(view.native, route);
    if (route === 'change') view.onChange(delivered);
    else if (route === 'blur') view.onBlur(delivered);
    else view.onKeyDown(delivered);
    return delivered;
  };
  return { state, render, dispatch, props: () => props, native: () => native };
}

describe.each(['X', 'Y'] as const)('dither phase native field source ownership %s', axis => {
  it('reads the current native value while preserving incomplete signed drafts', () => {
    const f = fixture(axis), view = f.render();
    for (const value of ['', '-', '+', '-1', '-13']) f.dispatch(view, 'change', value);
    expect(f.props().onDraftChange.mock.calls).toEqual([[''], ['-'], ['+'], ['-1'], ['-13']]);
    expect(f.state.draft).toBe('-13');
    expect([f.props().onCommit.mock.calls, f.props().onCancel.mock.calls]).toEqual([[], []]);
  });

  it.each(['detached', 'unregistered', 'replacement', 'refresh', 'unmount'] as const)('retires %s field callbacks', cause => {
    const f = fixture(axis), view = f.render(), original = f.props();
    if (cause === 'detached') view.native.isConnected = false;
    else if (cause === 'unregistered') view.ref?.(null);
    else if (cause === 'replacement') view.ref?.(source('-7'));
    else if (cause === 'refresh') { f.state.draft = '-7'; f.render({ draft: '-7', onCommit: vi.fn(), onCancel: vi.fn() }); }
    else { view.ref?.(null); view.native.isConnected = false; }
    const unchanged = f.state.draft;
    for (const route of routes) {
      const delivered = f.dispatch(view, route);
      expect(f.state.draft).toBe(unchanged);
      expect([original.onDraftChange.mock.calls, original.onCommit.mock.calls, original.onCancel.mock.calls]).toEqual([[], [], []]);
      expect([f.props().onCommit.mock.calls, f.props().onCancel.mock.calls]).toEqual([[], []]);
      expect([delivered.preventDefault.mock.calls, delivered.stopPropagation.mock.calls, view.native.blur.mock.calls]).toEqual([[], [], []]);
    }
  });

  it('commits only when the current field blurs', () => {
    const f = fixture(axis), view = f.render(); f.dispatch(view, 'blur');
    expect(f.props().onCommit).toHaveBeenCalledExactlyOnceWith();
    expect([f.props().onDraftChange.mock.calls, f.props().onCancel.mock.calls, view.native.blur.mock.calls]).toEqual([[], [], []]);
  });

  it.each(['Enter', 'Escape'] as const)('keeps the current plain %s boundary', key => {
    const f = fixture(axis), view = f.render(), delivered = f.dispatch(view, key);
    expect(delivered.preventDefault).toHaveBeenCalledExactlyOnceWith();
    expect(delivered.stopPropagation).toHaveBeenCalledExactlyOnceWith();
    if (key === 'Enter') {
      expect(view.native.blur).toHaveBeenCalledExactlyOnceWith();
      expect(f.props().onCommit).not.toHaveBeenCalled();
      f.dispatch(view, 'blur'); expect(f.props().onCommit).toHaveBeenCalledExactlyOnceWith();
      expect(f.props().onCancel).not.toHaveBeenCalled();
    } else {
      expect(f.props().onCancel).toHaveBeenCalledExactlyOnceWith();
      expect([view.native.blur.mock.calls, f.props().onCommit.mock.calls]).toEqual([[], []]);
    }
  });

  it('keeps handled, composing and modified keys with their owner', () => {
    const f = fixture(axis), view = f.render();
    for (const key of ['Enter', 'Escape']) for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
      const delivered = event(view.native, key, flags); view.onKeyDown(delivered);
      expect([delivered.preventDefault.mock.calls, delivered.stopPropagation.mock.calls, view.native.blur.mock.calls]).toEqual([[], [], []]);
      expect([f.props().onCommit.mock.calls, f.props().onCancel.mock.calls]).toEqual([[], []]);
    }
  });

  it('keeps ordinary navigation and typing keys available', () => {
    const f = fixture(axis), view = f.render();
    for (const key of ['Tab', 'ArrowLeft', '3']) {
      const delivered = event(view.native, key); view.onKeyDown(delivered);
      expect([delivered.preventDefault.mock.calls, delivered.stopPropagation.mock.calls, view.native.blur.mock.calls]).toEqual([[], [], []]);
      expect([f.props().onCommit.mock.calls, f.props().onCancel.mock.calls]).toEqual([[], []]);
    }
  });

  it('keeps the successor field after an older null ref cleanup', () => {
    const f = fixture(axis), old = f.render(), current = f.render(); old.ref?.(null);
    f.dispatch(current, 'change', '-7'); f.dispatch(current, 'blur');
    expect(f.props().onDraftChange).toHaveBeenCalledExactlyOnceWith('-7');
    expect(f.props().onCommit).toHaveBeenCalledExactlyOnceWith();
  });

  it('retires all actions when the current ref is cleared', () => {
    const f = fixture(axis), current = f.render(); current.ref?.(null);
    for (const route of routes) {
      const delivered = f.dispatch(current, route);
      expect([f.props().onDraftChange.mock.calls, f.props().onCommit.mock.calls, f.props().onCancel.mock.calls]).toEqual([[], [], []]);
      expect([delivered.preventDefault.mock.calls, delivered.stopPropagation.mock.calls, current.native.blur.mock.calls]).toEqual([[], [], []]);
    }
    expect(f.state.draft).toBe('-13');
  });
});
