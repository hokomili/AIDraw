import { useCanvasWheel } from '../../src/renderer/canvas/use-canvas-wheel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], pending: [] as Array<() => void> }));
vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    return hooks.slots[index] ??= { current: initial };
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.slots[index];
    if (previous && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return;
    hooks.pending.push(() => { previous?.cleanup?.(); hooks.slots[index] = { setup, dependencies, cleanup: setup() }; });
  },
}));
beforeEach(() => { hooks.cursor = 0; hooks.slots = []; hooks.pending = []; });
afterEach(() => { for (const slot of hooks.slots) slot?.cleanup?.(); });

function fixture() {
  const canvas = new EventTarget();
  const add = vi.spyOn(canvas, 'addEventListener'); const remove = vi.spyOn(canvas, 'removeEventListener');
  const ref = { current: canvas as HTMLCanvasElement };
  const WheelHarness = (handler: (event: WheelEvent) => boolean, commit = true) => {
    hooks.cursor = 0; useCanvasWheel(ref, handler);
    if (commit) { const pending = hooks.pending; hooks.pending = []; pending.forEach((effect) => effect()); }
  };
  const wheel = () => {
    const event = new Event('wheel', { cancelable: true, bubbles: true }); const admitted = canvas.dispatchEvent(event);
    return { event, admitted };
  };
  const listener = () => add.mock.calls[0][1] as (event: Event) => void;
  return { add, remove, render: WheelHarness, wheel, listener };
}

describe('canvas-owned wheel listener', () => {
  it('cancels accepted navigation through one nonpassive listener', () => {
    const f = fixture(); const handle = vi.fn(() => true); f.render(handle); const { event, admitted } = f.wheel();
    expect(handle).toHaveBeenCalledOnce(); expect(handle).toHaveBeenCalledWith(event);
    expect(event.defaultPrevented).toBe(true); expect(admitted).toBe(false);
    expect(f.add).toHaveBeenCalledWith('wheel', expect.any(Function), { passive: false });
  });
  it('allows the default when the current canvas refuses the event', () => {
    const f = fixture(); const handle = vi.fn(() => false); f.render(handle); const { event, admitted } = f.wheel();
    expect(handle).toHaveBeenCalledOnce(); expect(event.defaultPrevented).toBe(false); expect(admitted).toBe(true);
  });
  it('uses the latest committed handler without installing a second listener', () => {
    const f = fixture(); const first = vi.fn(() => true); const next = vi.fn(() => false);
    f.render(first); f.wheel(); f.render(next); const { admitted } = f.wheel();
    expect(first).toHaveBeenCalledOnce(); expect(next).toHaveBeenCalledOnce(); expect(admitted).toBe(true); expect(f.add).toHaveBeenCalledOnce();
  });
  it('keeps an uncommitted render from taking over current input', () => {
    const f = fixture(); const first = vi.fn(() => true); const uncommitted = vi.fn(() => false);
    f.render(first); f.render(uncommitted, false); const { admitted } = f.wheel();
    expect(first).toHaveBeenCalledOnce(); expect(uncommitted).not.toHaveBeenCalled(); expect(admitted).toBe(false);
  });
  it('retires even a retained listener on cleanup', () => {
    const f = fixture(); const handle = vi.fn(() => true); f.render(handle); const old = f.listener();
    for (const slot of hooks.slots) slot?.cleanup?.();
    const event = new Event('wheel', { cancelable: true }); old(event); f.wheel();
    expect(handle).not.toHaveBeenCalled(); expect(event.defaultPrevented).toBe(false);
    expect(f.remove).toHaveBeenCalledWith('wheel', old);
  });
  it('keeps a retired listener inert after development effect replay', () => {
    const f = fixture(); const handle = vi.fn(() => true); f.render(handle); const old = f.listener();
    for (const slot of hooks.slots) if (slot?.cleanup) { slot.cleanup(); slot.cleanup = slot.setup(); }
    old(new Event('wheel', { cancelable: true })); expect(handle).not.toHaveBeenCalled();
    expect(f.wheel().admitted).toBe(false); expect(handle).toHaveBeenCalledOnce();
  });
});
