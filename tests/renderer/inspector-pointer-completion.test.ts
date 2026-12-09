import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorLayoutControls } from '../../src/renderer/components/InspectorLayoutControls';

const { effects } = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)> }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initialize: () => unknown) => [initialize()],
  useRef: <T>(current: T) => ({ current }),
  useCallback: <T>(callback: T) => callback,
  useLayoutEffect: (effect: () => void | (() => void)) => { effects.push(effect); },
}));
afterEach(() => { effects.length = 0; vi.unstubAllGlobals(); });

function mount(width = 318) {
  const events = new EventTarget(); vi.stubGlobal('window', events);
  const preview = vi.fn(); const commit = vi.fn(); const cancel = vi.fn(); const reset = vi.fn();
  const element = InspectorLayoutControls({ collapsed: false, savedWidth: width, effectiveWidth: width, maximumEffectiveWidth: 520, onResizePreview: preview, onResizeCommit: commit, onResizeCancel: cancel, onReset: reset });
  type Pointer = { pointerId: number; clientX: number; button: number; currentTarget: typeof target; preventDefault: () => void; stopPropagation: () => void; key?: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; defaultPrevented?: boolean; nativeEvent: { isComposing: boolean } };
  const handle = (element.props.children[0] as ReactElement<Record<string, (event: Pointer) => void>>).props;
  const resetButton = (element.props.children[3] as ReactElement<{ onClick(): void }>).props;
  const cleanups = effects.splice(0).map((effect) => effect()).filter((cleanup): cleanup is () => void => typeof cleanup === 'function');
  const captured = new Set<number>();
  const target = { setPointerCapture: (id: number) => { captured.add(id); }, hasPointerCapture: (id: number) => captured.has(id), releasePointerCapture: (id: number) => { captured.delete(id); }, focus: vi.fn() };
  const event = (clientX: number, pointerId = 1): Pointer => ({ pointerId, clientX, button: 0, currentTarget: target, preventDefault: vi.fn(), stopPropagation: vi.fn(), nativeEvent: { isComposing: false } });
  const dispatch = (type: string, pointerId = 1, clientX = 941) => events.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX }));
  return { handle, resetButton, reset, event, dispatch, preview, commit, cancel, captured, unmount: () => cleanups.forEach((cleanup) => cleanup()) };
}

describe('inspector completion across a moving handle (source callbacks, not native dispatch)', () => {
  it('commits a window-level release once and suppresses native text dragging', () => {
    const f = mount(); const down = f.event(983); f.handle.onPointerDown(down);
    expect(down.preventDefault).toHaveBeenCalledOnce();
    f.handle.onPointerMove(f.event(941)); expect(f.preview).toHaveBeenLastCalledWith(360);
    f.dispatch('pointerup'); f.handle.onPointerUp(f.event(941));
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(360); expect(f.cancel).toHaveBeenCalledOnce();
    expect(f.captured.size).toBe(0); f.unmount();
  });
  it.each(['pointercancel', 'blur'])('clears a preview on %s without persisting an incomplete drag', (type) => {
    const f = mount(); f.handle.onPointerDown(f.event(983)); f.handle.onPointerMove(f.event(941));
    f.dispatch(type); f.dispatch('pointerup'); expect(f.commit).not.toHaveBeenCalled(); expect(f.cancel).toHaveBeenCalledOnce();
    expect(f.captured.size).toBe(0); f.unmount();
  });
  it('ignores another pointer and retires global listeners when unmounted', () => {
    const f = mount(); f.handle.onPointerDown(f.event(983)); f.dispatch('pointerup', 2);
    expect(f.commit).not.toHaveBeenCalled(); expect(f.captured.has(1)).toBe(true);
    f.unmount(); f.dispatch('pointerup'); expect(f.commit).not.toHaveBeenCalled(); expect(f.captured.size).toBe(0);
  });

  it('lets a new keyboard layout intent supersede the pending drag', () => {
    const f = mount(); f.handle.onPointerDown(f.event(983)); f.handle.onPointerMove(f.event(941));
    f.handle.onKeyDown({ ...f.event(941), key: 'Home', shiftKey: false });
    f.dispatch('pointerup'); f.handle.onPointerUp(f.event(941));
    expect(f.commit.mock.calls).toEqual([[260]]);
    expect(f.cancel).toHaveBeenCalledOnce(); expect(f.captured.size).toBe(0); f.unmount();
  });

  it('lets a new Reset layout intent supersede the pending drag', () => {
    const f = mount(400); f.handle.onPointerDown(f.event(983)); f.handle.onPointerMove(f.event(941));
    f.resetButton.onClick(); f.dispatch('pointerup');
    expect(f.reset).toHaveBeenCalledOnce(); expect(f.commit).not.toHaveBeenCalled();
    expect(f.cancel).toHaveBeenCalledOnce(); expect(f.captured.size).toBe(0); f.unmount();
  });

  it('cancels for a boundary keyboard intent but preserves a drag for unrelated keys', () => {
    const f = mount(260); f.handle.onPointerDown(f.event(983));
    f.handle.onKeyDown({ ...f.event(983), key: 'Tab', shiftKey: false });
    expect(f.captured.has(1)).toBe(true); expect(f.cancel).not.toHaveBeenCalled();
    f.handle.onKeyDown({ ...f.event(983), key: 'Home', shiftKey: false });
    f.dispatch('pointerup'); expect(f.commit).not.toHaveBeenCalled();
    expect(f.cancel).toHaveBeenCalledOnce(); expect(f.captured.size).toBe(0); f.unmount();
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { defaultPrevented: true }, { nativeEvent: { isComposing: true } }])('preserves an active drag for keyboard input owned elsewhere: %j', (override) => {
    const f = mount(); f.handle.onPointerDown(f.event(983));
    const key = { ...f.event(941), key: 'Home', ...override }; f.handle.onKeyDown(key);
    expect(f.commit).not.toHaveBeenCalled(); expect(f.cancel).not.toHaveBeenCalled(); expect(f.captured.has(1)).toBe(true);
    expect(key.preventDefault).not.toHaveBeenCalled(); expect(key.stopPropagation).not.toHaveBeenCalled();
    f.dispatch('pointerup'); expect(f.commit).toHaveBeenCalledExactlyOnceWith(360); f.unmount();
  });
  it.each([['ArrowLeft', false, 326], ['ArrowRight', true, 286], ['Home', false, 260], ['End', false, 520]])('consumes its %s (shift=%s) resize event', (key, shiftKey, width) => {
    const f = mount(); const input = { ...f.event(941), key: String(key), shiftKey: Boolean(shiftKey) }; f.handle.onKeyDown(input);
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(width); expect(input.preventDefault).toHaveBeenCalledOnce(); expect(input.stopPropagation).toHaveBeenCalledOnce(); f.unmount();
  });
});
