import { readFileSync } from 'node:fs';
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

const source = readFileSync(new URL('../../src/renderer/components/TileAnimationEditor.tsx', import.meta.url), 'utf8');
const guarded = source.includes('if (!mounted.current || frameCount.current < 2 || event?.defaultPrevented) return;');
const inactive = ['unmounted playing', 'unmounted paused', 'one frame held', 'one frame current', 'zero frames held', 'zero frames current'] as const;
const probes = ['false', 'true', 'throw'] as const;
function delivery(kind: typeof probes[number]) {
  let reads = 0; const fault = new Error('preview cancellation getter');
  const event = { get defaultPrevented() { reads++; if (kind === 'throw') throw fault; return kind === 'true'; } };
  return { event, fault, reads: () => reads };
}
function inactiveControl(reason: typeof inactive[number]) {
  const f = fixture([100, 150]), first = f.render();
  first.toggle.onFocus();
  let current = first;
  if (reason === 'unmounted paused') { first.toggle.onClick(); current = f.render(); }
  if (reason.startsWith('unmounted')) hooks.values.forEach(value => value?.cleanup?.());
  else { f.tile.animation = f.tile.animation.slice(0, reason.startsWith('one') ? 1 : 0); current = f.render(); }
  return { f, handler: reason.endsWith('current') ? current.toggle.onClick : first.toggle.onClick };
}
describe('tile-animation preview playback read admission', () => {
  it.each(inactive.flatMap(reason => probes.map(kind => [reason, kind] as const)))('inactive %s declines %s before event cancellation', (reason, kind) => {
    const { f, handler } = inactiveControl(reason), p = delivery(kind), writes = hooks.writes, timers = vi.getTimerCount(), before = structuredClone(f.tile.animation);
    let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(guarded ? 0 : 1);
    expect(thrown).toBe(!guarded && kind === 'throw' ? p.fault : undefined);
    expect(hooks.writes).toBe(writes); expect(vi.getTimerCount()).toBe(timers); expect(f.tile.animation).toEqual(before);
  });
  it.each(inactive)('keeps quiet %s delivery inert', reason => {
    const { f, handler } = inactiveControl(reason), writes = hooks.writes, timers = vi.getTimerCount(), before = structuredClone(f.tile.animation);
    handler(); expect(hooks.writes).toBe(writes); expect(vi.getTimerCount()).toBe(timers); expect(f.tile.animation).toEqual(before);
  });
  it.each(['playing', 'paused'].flatMap(state => probes.map(kind => [state, kind] as const)))('preserves current %s playback for %s cancellation', (state, kind) => {
    const f = fixture([100, 150]), first = f.render(); if (state === 'paused') { first.toggle.onClick(); f.render(); }
    const handler = f.render().toggle.onClick, p = delivery(kind), writes = hooks.writes, timers = vi.getTimerCount(), before = structuredClone(f.tile.animation);
    let thrown: unknown; try { handler(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(1); expect(thrown).toBe(kind === 'throw' ? p.fault : undefined); expect(f.tile.animation).toEqual(before);
    if (kind !== 'false') { expect(hooks.writes).toBe(writes); expect(vi.getTimerCount()).toBe(timers); }
    else { const view = f.render(); expect(view.toggle['aria-label']).toBe(state === 'playing' ? 'Play animation preview' : 'Pause animation preview'); expect(vi.getTimerCount()).toBe(state === 'playing' ? 0 : 1); }
  });
  it.each(['playing', 'paused'])('keeps optional-event %s transport explicit', state => {
    const f = fixture([100, 150]), first = f.render(); if (state === 'paused') { first.toggle.onClick(); f.render(); }
    f.render().toggle.onClick(); const view = f.render();
    expect(view.toggle['aria-label']).toBe(state === 'playing' ? 'Play animation preview' : 'Pause animation preview'); expect(vi.getTimerCount()).toBe(state === 'playing' ? 0 : 1);
  });
  it.each([0, 1].flatMap(remaining => probes.map(kind => [remaining, kind] as const)))('restores the held control after %s frames for %s cancellation', (remaining, kind) => {
    const f = fixture([100, 150]), first = f.render(), held = first.toggle.onClick, original = f.tile.animation; first.toggle.onFocus();
    f.tile.animation = original.slice(0, remaining); f.render(); f.tile.animation = original; const restored = f.render();
    const p = delivery(kind), writes = hooks.writes, timers = vi.getTimerCount();
    let thrown: unknown; try { held(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(1); expect(thrown).toBe(kind === 'throw' ? p.fault : undefined);
    if (kind !== 'false') { expect(hooks.writes).toBe(writes); expect(vi.getTimerCount()).toBe(timers); expect(restored.toggle['aria-label']).toBe('Pause animation preview'); }
    else { expect(f.render().toggle['aria-label']).toBe('Play animation preview'); expect(vi.getTimerCount()).toBe(0); }
    expect(f.tile.animation).toEqual(original);
  });
});
