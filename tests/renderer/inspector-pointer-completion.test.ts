import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorLayoutControls } from '../../src/renderer/components/InspectorLayoutControls';

const { effects } = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)> }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initialize: () => unknown) => [initialize()],
  useCallback: <T>(callback: T) => callback,
  useLayoutEffect: (effect: () => void | (() => void)) => { effects.push(effect); },
}));
afterEach(() => { effects.length = 0; vi.unstubAllGlobals(); });

function mount() {
  const events = new EventTarget(); vi.stubGlobal('window', events);
  const preview = vi.fn(); const commit = vi.fn(); const cancel = vi.fn();
  const element = InspectorLayoutControls({ collapsed: false, savedWidth: 318, effectiveWidth: 318, maximumEffectiveWidth: 520, onResizePreview: preview, onResizeCommit: commit, onResizeCancel: cancel, onReset: vi.fn() });
  type Pointer = { pointerId: number; clientX: number; button: number; currentTarget: typeof target; preventDefault: () => void };
  const handle = (element.props.children[0] as ReactElement<Record<string, (event: Pointer) => void>>).props;
  const cleanups = effects.splice(0).map((effect) => effect()).filter((cleanup): cleanup is () => void => typeof cleanup === 'function');
  const captured = new Set<number>();
  const target = { setPointerCapture: (id: number) => { captured.add(id); }, hasPointerCapture: (id: number) => captured.has(id), releasePointerCapture: (id: number) => { captured.delete(id); }, focus: vi.fn() };
  const event = (clientX: number, pointerId = 1): Pointer => ({ pointerId, clientX, button: 0, currentTarget: target, preventDefault: vi.fn() });
  const dispatch = (type: string, pointerId = 1, clientX = 941) => events.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX }));
  return { handle, event, dispatch, preview, commit, cancel, captured, unmount: () => cleanups.forEach((cleanup) => cleanup()) };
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
});
