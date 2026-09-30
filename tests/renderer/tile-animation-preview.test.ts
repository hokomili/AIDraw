import type { ReactElement } from 'react';
import { createPixelDocument, createPixelTileset } from '@aidraw/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TileAnimationEditor } from '../../src/renderer/components/TileAnimationEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0 }));
function resetHooks() {
  for (const value of hooks.values) value?.cleanup?.();
  hooks.values = []; hooks.cursor = 0; hooks.writes = 0;
}
vi.mock('react', async (original) => {
  const effect = (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    previous?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() };
  };
  return {
    ...await original<typeof import('react')>(),
    useState: (initial: any) => {
      const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
    },
    useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
    useCallback: (callback: unknown, deps: unknown[]) => {
      const index = hooks.cursor++; const previous = hooks.values[index];
      if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.callback;
      hooks.values[index] = { deps: [...deps], callback }; return callback;
    },
    useMemo: (factory: () => unknown) => factory(),
    useEffect: effect,
    useLayoutEffect: effect,
  };
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout, clearTimeout, matchMedia: () => ({ matches: false }) });
});
afterEach(() => { resetHooks(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
function fixture(durations: number[]) {
  const document = createPixelDocument('project'); const tileset = createPixelTileset('Atlas', document.activeAssetId, 16, 16, 4, 4);
  const tile = { id: 0, sourceX: 0, sourceY: 0, probability: 1, collisions: [], properties: {}, animation: durations.map((durationMs, tileId) => ({ tileId, durationMs })) };
  const manager = TileAnimationEditor({ document, tileset, tile, tileCount: 16, onChange: vi.fn() });
  const preview = manager.props.preview as ReactElement<any>; resetHooks();
  const render = () => {
    hooks.cursor = 0; const elements = descendants((preview.type as (props: any) => ReactElement<any>)({ ...preview.props, tile }));
    return { label: elements.find((element) => element.type === 'canvas')!.props['aria-label'], toggle: elements.find((element) => element.type === 'button')?.props };
  };
  const advance = (ms: number) => { vi.advanceTimersByTime(ms); return render(); };
  return { tile, render, advance };
}

describe('tile-animation preview scheduling', () => {
  it.each([{ action: 'focus', remaining: 1 }, { action: 'toggle', remaining: 0 }])('retains the $action control when only $remaining animated frames remain', ({ action, remaining }) => {
    const f = fixture([100, 150]); const first = f.render(); const original = f.tile.animation;
    if (action === 'focus') first.toggle.onFocus?.(); else first.toggle.onClick();
    f.tile.animation = original.slice(0, remaining); const stopped = f.render();
    expect(stopped.toggle).toMatchObject({ 'aria-disabled': true }); expect(stopped.toggle.disabled).not.toBe(true);
    expect(vi.getTimerCount()).toBe(0); const writes = hooks.writes;
    stopped.toggle.onClick(); first.toggle.onClick(); expect(hooks.writes).toBe(writes);
    f.tile.animation = original; const restored = f.render(); expect(restored.toggle['aria-disabled']).not.toBe(true);
    expect(restored.toggle['aria-label']).toBe(action === 'focus' ? 'Pause animation preview' : 'Play animation preview');
    expect(vi.getTimerCount()).toBe(action === 'focus' ? 1 : 0);
  });
  it('continues through equal-duration neighbors and loops more than once', () => {
    const f = fixture([100, 100, 100]); expect(f.render().label).toContain('frame 1, tile 0');
    for (let tick = 1; tick <= 7; tick++) {
      expect(f.advance(100).label).toContain(`frame ${tick % 3 + 1}, tile ${tick % 3}`);
      expect(vi.getTimerCount()).toBe(1);
    }
  });

  it('advances from the displayed last frame after the animation shrinks', () => {
    const f = fixture([100, 110, 120, 130, 140]); f.render();
    for (const duration of [100, 110, 120, 130]) f.advance(duration);
    expect(f.render().label).toContain('frame 5, tile 4'); f.tile.animation = f.tile.animation.slice(0, 3);
    expect(f.render().label).toContain('frame 3, tile 2'); expect(f.advance(120).label).toContain('frame 1, tile 0');
  });

  it('keeps authored mixed durations, pauses/resumes, and releases the preview timer on unmount', () => {
    const f = fixture([80, 150, 150]); f.render(); expect(f.advance(79).label).toContain('frame 1'); expect(f.advance(1).label).toContain('frame 2');
    f.render().toggle.onClick(); expect(f.render().toggle['aria-label']).toBe('Play animation preview'); expect(vi.getTimerCount()).toBe(0);
    expect(f.advance(1000).label).toContain('frame 2'); f.render().toggle.onClick(); f.render();
    expect(f.advance(149).label).toContain('frame 2'); expect(f.advance(1).label).toContain('frame 3');
    expect(f.advance(150).label).toContain('frame 1'); resetHooks(); expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels Pause immediately before repaint can advance another frame', () => {
    const f = fixture([100, 100]); const view = f.render(); view.toggle.onClick();
    expect(vi.getTimerCount()).toBe(0); vi.advanceTimersByTime(100);
    expect(f.render().label).toContain('frame 1, tile 0'); expect(f.render().toggle['aria-label']).toBe('Play animation preview');
  });

  it('restarts the current frame duration after a pause/resume pair before repaint', () => {
    const f = fixture([100, 100]); f.render(); f.advance(40);
    const view = f.render(); view.toggle.onClick(); view.toggle.onClick(); f.render();
    expect(f.advance(99).label).toContain('frame 1, tile 0'); expect(f.advance(1).label).toContain('frame 2, tile 1');
  });

  it('freezes the displayed frame when Pause follows a queued frame update before repaint', () => {
    const f = fixture([100, 100]); const view = f.render(); vi.advanceTimersByTime(100); view.toggle.onClick();
    expect(f.render().label).toContain('frame 1, tile 0'); expect(f.render().toggle['aria-label']).toBe('Play animation preview');
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each([1, 2])('freezes the current displayed frame when an earlier Pause action survives %s committed advances', (advances) => {
    const f = fixture([100, 110, 120]); const held = f.render().toggle.onClick;
    for (const duration of [100, 110].slice(0, advances)) f.advance(duration);
    held(); expect(f.render().label).toContain(`frame ${advances + 1}, tile ${advances}`);
    expect(f.render().toggle['aria-label']).toBe('Play animation preview'); expect(vi.getTimerCount()).toBe(0);
    expect(f.advance(1000).label).toContain(`frame ${advances + 1}, tile ${advances}`);
  });
  it('pauses at the committed clamped frame when an earlier action survives animation shrink', () => {
    const f = fixture([100, 110, 120, 130]); const held = f.render().toggle.onClick;
    for (const duration of [100, 110, 120]) f.advance(duration);
    f.tile.animation = f.tile.animation.slice(0, 2); expect(f.render().label).toContain('frame 2, tile 1');
    held(); expect(f.render().label).toContain('frame 2, tile 1'); expect(vi.getTimerCount()).toBe(0);
  });
  it('pauses at the latest displayed frame when a subsequent advance is queued before repaint', () => {
    const f = fixture([100, 110, 120]); const held = f.render().toggle.onClick;
    expect(f.advance(100).label).toContain('frame 2, tile 1'); vi.advanceTimersByTime(110); held();
    expect(f.render().label).toContain('frame 2, tile 1'); expect(vi.getTimerCount()).toBe(0);
  });

  it('retires a replaced callback without losing ownership of the successor timer', () => {
    const timers = vi.spyOn(window, 'setTimeout'); const f = fixture([100, 100]); f.render(); const previous = timers.mock.calls[0][0] as () => void;
    f.tile.animation = [{ tileId: 0, durationMs: 200 }, { tileId: 1, durationMs: 100 }]; const view = f.render(); previous();
    expect(f.render().label).toContain('frame 1, tile 0'); view.toggle.onClick(); expect(vi.getTimerCount()).toBe(0);
  });

  it('retires retained controls and timeout callbacks on unmount', () => {
    const timers = vi.spyOn(window, 'setTimeout'); const f = fixture([100, 100]); const view = f.render(); const callback = timers.mock.calls[0][0] as () => void;
    hooks.values.forEach((value) => value?.cleanup?.()); const writes = hooks.writes; view.toggle.onClick(); callback();
    expect(hooks.writes).toBe(writes); expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the current deadline through unchanged animation metadata refresh', () => {
    const timers = vi.spyOn(window, 'setTimeout'); const f = fixture([100, 150]); f.render(); vi.advanceTimersByTime(60);
    f.tile.animation = structuredClone(f.tile.animation); f.tile.properties = { name: 'Refreshed' }; f.render();
    expect(f.advance(39).label).toContain('frame 1, tile 0'); expect(f.advance(1).label).toContain('frame 2, tile 1');
    expect(timers).toHaveBeenCalledTimes(2);
  });

  it('retires the original callback immediately through Pause/Play before repaint', () => {
    const timers = vi.spyOn(window, 'setTimeout'); const f = fixture([100, 100]); const view = f.render(); const callback = timers.mock.calls[0][0] as () => void;
    view.toggle.onClick(); view.toggle.onClick(); const writes = hooks.writes; callback(); expect(hooks.writes).toBe(writes);
    f.render(); expect(f.advance(99).label).toContain('frame 1, tile 0'); expect(f.advance(1).label).toContain('frame 2, tile 1');
  });

  it('pauses at the displayed frame when Reduce Motion is enabled and leaves resume explicit', () => {
    const listeners = new Set<() => void>(); const media = { matches: false, addEventListener: vi.fn((_event: string, listener: () => void) => listeners.add(listener)), removeEventListener: vi.fn((_event: string, listener: () => void) => listeners.delete(listener)) };
    window.matchMedia = (() => media) as unknown as typeof window.matchMedia;
    const f = fixture([100, 150]); f.render(); f.advance(100); vi.advanceTimersByTime(150);
    media.matches = true; listeners.forEach((listener) => listener());
    expect(vi.getTimerCount()).toBe(0); expect(f.render().label).toContain('frame 2, tile 1'); expect(f.render().toggle['aria-label']).toBe('Play animation preview');
    media.matches = false; listeners.forEach((listener) => listener()); expect(f.advance(1000).label).toContain('frame 2, tile 1'); expect(vi.getTimerCount()).toBe(0);
    f.render().toggle.onClick(); f.render(); expect(f.advance(149).label).toContain('frame 2, tile 1'); expect(f.advance(1).label).toContain('frame 1, tile 0');
  });

  it('allows deliberate playback under Reduce Motion and retires its listener on unmount', () => {
    const listeners = new Set<() => void>(); const media = { matches: true, addEventListener: vi.fn((_event: string, listener: () => void) => listeners.add(listener)), removeEventListener: vi.fn((_event: string, listener: () => void) => listeners.delete(listener)) };
    window.matchMedia = (() => media) as unknown as typeof window.matchMedia;
    const f = fixture([100, 100]); let view = f.render(); expect(vi.getTimerCount()).toBe(0); expect(view.toggle['aria-label']).toBe('Play animation preview');
    view.toggle.onClick(); f.render(); view = f.advance(100); expect(view.label).toContain('frame 2, tile 1');
    expect(media.addEventListener).toHaveBeenCalledOnce(); const listener = [...listeners][0];
    hooks.values.forEach((value) => value?.cleanup?.()); const writes = hooks.writes;
    expect(listeners.size).toBe(0); listener(); expect(hooks.writes).toBe(writes); expect(vi.getTimerCount()).toBe(0);
  });
});
