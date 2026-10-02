import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import * as tileAnimation from '../../src/common/tile-animation';
const { tileAnimationFrameAt } = tileAnimation;

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let effect = ''; let dependencies = '';
function visit(node: ts.Node) {
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes('const nextBoundaryMs =')) {
    effect = node.arguments[0].getText(parsed); dependencies = node.arguments[1].getText(parsed);
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>): any {
  return runInNewContext(`(() => { ${ts.transpileModule(`const value = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return value; })()`, context);
}
function fixture() {
  let time = 0; let nextTimer = 1;
  const timers = new Map<number, { callback(): void; due: number }>(); const listeners = new Set<() => void>();
  const media = { matches: false, addEventListener: vi.fn((_name, callback) => listeners.add(callback)), removeEventListener: vi.fn((_name, callback) => listeners.delete(callback)) };
  const context: Record<string, any> = {
    document: { id: 'document' }, tilemap: { id: 'map' }, mapTileAnimations: [[{ tileId: 4, durationMs: 100 }, { tileId: 9, durationMs: 150 }]],
    tileAnimationClockRef: { current: undefined }, ...tileAnimation, MIN_TILE_ANIMATION_TICK_MS: 16, MAX_BROWSER_TIMEOUT_MS: 2_147_483_647,
    window: { performance: { now: () => time }, matchMedia: () => media,
      setTimeout: vi.fn((callback: () => void, delay: number) => { const id = nextTimer++; timers.set(id, { callback, due: time + delay }); return id; }), clearTimeout: vi.fn((id: number) => timers.delete(id)) },
  };
  let elapsed = -1; context.setTileAnimationTimeMs = vi.fn((value) => { elapsed = value; });
  let previous: unknown[] | undefined; let cleanup: (() => void) | undefined;
  const render = () => {
    const next = evaluate(dependencies, context) as unknown[];
    if (previous && previous.length === next.length && previous.every((value, i) => Object.is(value, next[i]))) return;
    cleanup?.(); previous = next; cleanup = evaluate(effect, { ...context })();
  };
  const advance = (ms: number) => {
    const end = time + ms;
    while (true) {
      const first = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
      if (!first || first[1].due > end) break;
      time = first[1].due; timers.delete(first[0]); first[1].callback();
    }
    time = end;
  };
  return { context, timers, media, listeners, render, advance, elapsed: () => elapsed,
    unmount: () => cleanup?.(), motion: (matches: boolean) => { media.matches = matches; for (const callback of listeners) callback(); } };
}

describe('placed-tile animation clock ownership', () => {
  it.each(['map metadata', 'tileset artwork', 'animation duration'])('retains session phase through %s refresh', (change) => {
    const f = fixture(); f.render(); f.advance(140);
    if (change === 'map metadata') f.context.tilemap = { ...f.context.tilemap, name: 'Renamed' };
    else { f.context.mapTileAnimations = structuredClone(f.context.mapTileAnimations); if (change === 'animation duration') f.context.mapTileAnimations[0][1].durationMs = 180; }
    f.render(); expect(f.elapsed()).toBe(140);
    expect(tileAnimationFrameAt(f.context.mapTileAnimations[0], f.elapsed())?.tileId).toBe(9);
    const end = change === 'animation duration' ? 280 : 250;
    expect([...f.timers.values()][0].due).toBe(end); f.advance(end - 140); expect(f.elapsed()).toBe(end);
  });

  it('rejects callbacks and reduced-motion listeners retired by refresh or unmount', () => {
    const f = fixture(); f.render(); const oldTick = [...f.timers.values()][0].callback; const oldMotion = [...f.listeners][0];
    f.advance(140); f.context.tilemap = { ...f.context.tilemap }; f.render();
    const count = f.context.setTileAnimationTimeMs.mock.calls.length; oldTick(); oldMotion();
    expect(f.context.setTileAnimationTimeMs).toHaveBeenCalledTimes(count); expect(f.timers.size).toBe(1); expect(f.listeners.size).toBe(1);
    const tick = [...f.timers.values()][0].callback; const motion = [...f.listeners][0]; f.unmount(); tick(); motion();
    expect(f.context.setTileAnimationTimeMs).toHaveBeenCalledTimes(count); expect(f.timers.size).toBe(0); expect(f.listeners.size).toBe(0);
  });

  it('runs mixed durations across loops and uses the earliest attached animation boundary', () => {
    const f = fixture(); f.context.mapTileAnimations.push([{ tileId: 1, durationMs: 80 }, { tileId: 2, durationMs: 80 }]); f.render();
    expect([...f.timers.values()][0].due).toBe(80); f.advance(80); expect(f.elapsed()).toBe(80);
    expect([...f.timers.values()][0].due).toBe(100); f.advance(20); expect(f.elapsed()).toBe(100);
    f.advance(400); expect(f.elapsed()).toBe(500); expect(f.timers.size).toBe(1);
  });

  it('freezes at frame zero for reduced motion and starts a new phase when re-enabled', () => {
    const f = fixture(); f.render(); f.advance(140); f.motion(true); expect(f.elapsed()).toBe(0); expect(f.timers.size).toBe(0);
    f.advance(500); f.context.mapTileAnimations = structuredClone(f.context.mapTileAnimations); f.render(); expect(f.elapsed()).toBe(0); expect(f.timers.size).toBe(0);
    f.motion(false); expect([...f.timers.values()][0].due).toBe(740); f.advance(100); expect(f.elapsed()).toBe(100);
  });

  it.each(['document', 'map', 'no animations'])('starts a fresh phase after changing %s', (change) => {
    const f = fixture(); f.render(); f.advance(140);
    if (change === 'document') f.context.document = { id: 'other-document' };
    else if (change === 'map') f.context.tilemap = { id: 'other-map' };
    else f.context.mapTileAnimations = [];
    f.render(); expect(f.elapsed()).toBe(0);
    if (change === 'no animations') {
      expect(f.timers.size).toBe(0); f.advance(500); f.context.mapTileAnimations = [[{ tileId: 1, durationMs: 100 }]]; f.render();
    }
    f.advance(100); expect(f.elapsed()).toBe(100); expect(f.timers.size).toBe(1);
  });

  it('retires the map clock while viewing another asset and starts anew on return', () => {
    const f = fixture(); f.render(); f.advance(140); const map = f.context.tilemap;
    f.context.tilemap = undefined; f.render(); expect(f.elapsed()).toBe(0); expect(f.timers.size).toBe(0); expect(f.listeners.size).toBe(0);
    f.advance(500); f.context.tilemap = map; f.render(); f.advance(100); expect(f.elapsed()).toBe(100);
  });

  it('starts with reduced motion frozen and allocates no timer', () => {
    const f = fixture(); f.media.matches = true; f.render(); f.advance(500); expect(f.elapsed()).toBe(0); expect(f.timers.size).toBe(0);
    f.motion(false); f.advance(100); expect(f.elapsed()).toBe(100);
  });

  it('bounds rapid animation updates to the existing 16 ms minimum', () => {
    const f = fixture(); f.context.mapTileAnimations = [[{ tileId: 0, durationMs: 5 }, { tileId: 1, durationMs: 5 }]]; f.render();
    expect([...f.timers.values()][0].due).toBe(16); f.advance(16); expect(f.elapsed()).toBe(16); expect([...f.timers.values()][0].due).toBe(32);
  });
});
