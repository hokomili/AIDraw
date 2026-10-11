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
const guarded = source.includes('if (!mounted.current || frameCount.current < 2 || event?.defaultPrevented) return;\n    if (!mounted.current || frameCount.current < 2) return;');
const states = ['playing', 'paused'] as const;
const reasons = ['unmounted', 'one frame', 'zero frames'] as const;
const probes = ['false', 'true', 'throw'] as const;
describe('tile-animation preview post-cancellation admission', () => {
  it.each(states.flatMap(state => reasons.flatMap(reason => probes.map(kind => [state, reason, kind] as const))))('current %s declines %s after %s cancellation retirement', (state, reason, kind) => {
    const f = fixture([100, 150]), first = f.render(); if (state === 'paused') { first.toggle.onClick(); f.render(); }
    const handler = f.render().toggle.onClick, fault = new Error('reentrant cancellation getter'); let reads = 0;
    let afterRead: { writes: number; timers: number; animation: typeof f.tile.animation } | undefined;
    const event = { get defaultPrevented() {
      reads++;
      if (reason === 'unmounted') hooks.values.forEach(value => value?.cleanup?.());
      else { f.tile.animation = f.tile.animation.slice(0, reason === 'one frame' ? 1 : 0); f.render(); }
      afterRead = { writes: hooks.writes, timers: vi.getTimerCount(), animation: structuredClone(f.tile.animation) };
      if (kind === 'throw') throw fault;
      return kind === 'true';
    } };
    let thrown: unknown; try { handler(event); } catch (error) { thrown = error; }
    expect(reads).toBe(1); expect(thrown).toBe(kind === 'throw' ? fault : undefined);
    expect(hooks.writes).toBe(afterRead!.writes + (!guarded && kind === 'false' ? (state === 'playing' ? 3 : 2) : 0));
    expect(vi.getTimerCount()).toBe(afterRead!.timers); expect(f.tile.animation).toEqual(afterRead!.animation);
  });
});
