import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorLayoutControls, type InspectorLayoutControlsProps } from '../../src/renderer/components/InspectorLayoutControls';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], vi.fn()];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.values[index];
    if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    previous?.cleanup?.();
    hooks.values[index] = { deps: [...deps], cleanup: setup() };
  },
}));
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
function unmount(): void { for (const value of hooks.values) value?.cleanup?.(); }
afterEach(() => {
  unmount(); hooks.values = []; hooks.cursor = 0;
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
function keyboard(key = 'ArrowLeft', patch: Record<string, unknown> = {}) {
  return { key, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...patch };
}
function fixture(overrides: Partial<InspectorLayoutControlsProps> = {}) {
  const listeners = new Map<string, Set<(event: any) => void>>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: (name: string, callback: (event: any) => void) => {
        if (!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name)!.add(callback);
      },
      removeEventListener: (name: string, callback: (event: any) => void) => listeners.get(name)?.delete(callback),
    },
  });
  let props: InspectorLayoutControlsProps = {
    collapsed: false, savedWidth: 318, effectiveWidth: 318, maximumEffectiveWidth: 520,
    onResizePreview: vi.fn(), onResizeCommit: vi.fn(), onResizeCancel: vi.fn(), onReset: vi.fn(), ...overrides,
  };
  const target = {
    captured: new Set<number>(),
    setPointerCapture: vi.fn((id: number) => { target.captured.add(id); }),
    hasPointerCapture: (id: number) => target.captured.has(id),
    releasePointerCapture: vi.fn((id: number) => { target.captured.delete(id); }),
    focus: vi.fn(),
  };
  const pointer = (clientX = 1_000, pointerId = 7) => ({ button: 0, pointerId, clientX, currentTarget: target, preventDefault: vi.fn() });
  const render = (patch: Partial<InspectorLayoutControlsProps> = {}) => {
    props = { ...props, ...patch }; hooks.cursor = 0;
    const nodes = descendants(InspectorLayoutControls(props));
    return { separator: nodes.find((node) => node.props.role === 'separator')!.props, reset: nodes.find((node) => node.props.className === 'inspector-layout-reset')!.props };
  };
  return { render, pointer, target, listeners, props: () => props };
}

describe('inspector resize input ownership', () => {
  it('accumulates multiple keyboard steps before a controlled repaint', () => {
    const f = fixture(); const held = f.render().separator;
    held.onKeyDown(keyboard()); held.onKeyDown(keyboard());
    expect(f.props().onResizeCommit).toHaveBeenNthCalledWith(1, 326);
    expect(f.props().onResizeCommit).toHaveBeenNthCalledWith(2, 334);
  });

  it('applies Home/End, opposite arrows and shifted steps to the latest accepted width', () => {
    const f = fixture(); const held = f.render().separator;
    for (const event of [keyboard('Home'), keyboard(), keyboard('End'), keyboard('ArrowRight'), keyboard('ArrowRight', { shiftKey: true })]) held.onKeyDown(event);
    expect((f.props().onResizeCommit as ReturnType<typeof vi.fn>).mock.calls.map(([width]) => width)).toEqual([260, 268, 520, 512, 480]);
  });

  it('uses the latest committed width and callback when an earlier key handler is retained', () => {
    const f = fixture(); const held = f.render().separator; const original = f.props().onResizeCommit; const next = vi.fn();
    f.render({ savedWidth: 480, effectiveWidth: 480, onResizeCommit: next }); held.onKeyDown(keyboard());
    expect(original).not.toHaveBeenCalled(); expect(next).toHaveBeenCalledExactlyOnceWith(488);
  });

  it('uses a newer compact viewport maximum for a retained End handler', () => {
    const f = fixture(); const held = f.render().separator;
    f.render({ savedWidth: 472, effectiveWidth: 278, maximumEffectiveWidth: 286 }); held.onKeyDown(keyboard('End'));
    expect(f.props().onResizeCommit).toHaveBeenCalledExactlyOnceWith(286);
  });

  it('starts a keyboard step from the reset width before repaint', () => {
    const f = fixture({ savedWidth: 472, effectiveWidth: 472 }); const held = f.render();
    held.reset.onClick(); held.separator.onKeyDown(keyboard());
    expect(f.props().onReset).toHaveBeenCalledOnce(); expect(f.props().onResizeCommit).toHaveBeenCalledExactlyOnceWith(326);
  });

  it('starts a keyboard step from a just-finished pointer width before repaint', () => {
    const f = fixture(); const held = f.render().separator;
    held.onPointerDown(f.pointer()); held.onPointerUp(f.pointer(960)); held.onKeyDown(keyboard());
    expect((f.props().onResizeCommit as ReturnType<typeof vi.fn>).mock.calls.map(([width]) => width)).toEqual([358, 366]);
    expect(f.target.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('keeps the displayed preview when Home takes over an active pointer gesture', () => {
    const f = fixture(); f.render().separator.onPointerDown(f.pointer());
    const preview = f.render({ effectiveWidth: 260 }).separator; preview.onKeyDown(keyboard('Home'));
    expect(f.props().onResizeCommit).toHaveBeenCalledExactlyOnceWith(260);
    expect(f.props().onResizeCancel).toHaveBeenCalledOnce(); expect(f.target.captured.size).toBe(0);
  });

  it('steps from the newest pointer preview before its controlled repaint', () => {
    const f = fixture(); const held = f.render().separator;
    held.onPointerDown(f.pointer()); held.onPointerMove(f.pointer(1060)); held.onKeyDown(keyboard());
    expect(f.props().onResizePreview).toHaveBeenNthCalledWith(2, 260);
    expect(f.props().onResizeCommit).toHaveBeenCalledExactlyOnceWith(268);
    expect(f.props().onResizeCancel).toHaveBeenCalledOnce(); expect(f.target.captured.size).toBe(0);
  });

  it('starts a key step from saved width after blur cancels a displayed preview before repaint', () => {
    const f = fixture(); f.render().separator.onPointerDown(f.pointer());
    const preview = f.render({ effectiveWidth: 278 }).separator;
    for (const blur of f.listeners.get('blur')!) blur({}); preview.onKeyDown(keyboard());
    expect(f.props().onResizeCommit).toHaveBeenCalledExactlyOnceWith(326);
    expect(f.props().onResizeCancel).toHaveBeenCalledOnce(); expect(f.target.captured.size).toBe(0);
  });

  it.each(['collapse', 'unmount'] as const)('retires keyboard, pointer admission and reset after %s', (change) => {
    const f = fixture({ savedWidth: 472, effectiveWidth: 472 }); const held = f.render();
    if (change === 'collapse') f.render({ collapsed: true }); else unmount();
    const key = keyboard(); const pointer = f.pointer();
    held.separator.onKeyDown(key); held.separator.onPointerDown(pointer); held.reset.onClick();
    expect(key.preventDefault).not.toHaveBeenCalled(); expect(key.stopPropagation).not.toHaveBeenCalled();
    expect(pointer.preventDefault).not.toHaveBeenCalled(); expect(f.target.setPointerCapture).not.toHaveBeenCalled(); expect(f.target.focus).not.toHaveBeenCalled();
    for (const callback of [f.props().onResizeCommit, f.props().onResizePreview, f.props().onResizeCancel, f.props().onReset]) expect(callback).not.toHaveBeenCalled();
  });

  it('finishes an admitted pointer using newer bounds and callbacks', () => {
    const f = fixture(); const held = f.render().separator; held.onPointerDown(f.pointer());
    const original = f.props().onResizeCommit; const next = vi.fn(); const cancel = vi.fn();
    f.render({ savedWidth: 472, effectiveWidth: 286, maximumEffectiveWidth: 286, onResizeCommit: next, onResizeCancel: cancel });
    held.onPointerUp(f.pointer(800));
    expect(original).not.toHaveBeenCalled(); expect(next).toHaveBeenCalledExactlyOnceWith(286); expect(cancel).toHaveBeenCalledOnce();
    expect(f.target.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('retires the active preview and releases capture on unmount', () => {
    const f = fixture(); const held = f.render().separator; held.onPointerDown(f.pointer());
    const up = [...f.listeners.get('pointerup')!][0]; unmount();
    expect(f.props().onResizeCancel).toHaveBeenCalledOnce();
    held.onPointerUp(f.pointer(980)); up(f.pointer(980)); held.onPointerMove(f.pointer(980));
    expect(f.props().onResizeCommit).not.toHaveBeenCalled(); expect(f.props().onResizePreview).toHaveBeenCalledExactlyOnceWith(318);
    expect(f.target.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
    expect([...f.listeners.values()].every((listeners) => listeners.size === 0)).toBe(true);
  });

  it('cancels a live gesture on blur without committing it', () => {
    const f = fixture(); const held = f.render().separator; held.onPointerDown(f.pointer());
    for (const blur of f.listeners.get('blur')!) blur({}); held.onPointerUp(f.pointer(980));
    expect(f.props().onResizeCancel).toHaveBeenCalledOnce(); expect(f.props().onResizeCommit).not.toHaveBeenCalled(); expect(f.target.captured.size).toBe(0);
  });

  it.each([
    { key: 'x' }, { defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { ctrlKey: true }, { metaKey: true }, { altKey: true },
  ])('leaves unrelated or unavailable keyboard input untouched: %j', (patch) => {
    const f = fixture(); const held = f.render().separator; const event = keyboard('ArrowLeft', patch); held.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props().onResizeCommit).not.toHaveBeenCalled();
  });
});
