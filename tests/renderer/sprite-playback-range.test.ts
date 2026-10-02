import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelSprite, pixelAnimationFrames } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { animationAdvisoryDirection, spritePlaybackStep } from '../../src/renderer/animation-tag-timeline';
import { spritePlaybackPositionAt } from '../../src/renderer/sprite-playback-clock';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let effectSource = ''; let dependencySource = ''; let clickSource = '';
const declarations = new Map<string, string>();
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes('framePlaybackTimer.current = timeout')) {
    effectSource = node.arguments[0].getText(parsed); dependencySource = node.arguments[1].getText(parsed);
  }
  if (ts.isJsxOpeningElement(node) && node.attributes.getText(parsed).includes('className="play-button"')) {
    const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onClick');
    if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer)) clickSource = attribute.initializer.expression!.getText(parsed);
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
if (declarations.has(clickSource)) clickSource = declarations.get(clickSource)!;
function evaluate(expression: string, context: Record<string, unknown>): () => void | (() => void) {
  return runInNewContext(`(() => { ${ts.transpileModule(`const callback = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return callback; })()`, context);
}

function fixture(direction: 'forward' | 'reverse' | 'ping-pong', single = false) {
  const sprite = createPixelSprite('Playback', 1, 1); const frame = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = ['a', 'b', 'c']; sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...frame, id, durationMs: 70 + index * 50 }]));
  sprite.tags = [{ id: 'selected', name: 'Selected', fromFrameId: 'b', toFrameId: single ? 'b' : 'c', direction, color: '#ffffff' }];
  const timers = new Map<number, { callback(): void; delay: number; due: number }>(); let nextTimer = 1; let time = 0;
  const context: Record<string, any> = {
    sprite, activeFrameId: 'a', selectedTagId: 'selected', playing: false, pingPong: false, playDirection: 1,
    pixelAnimationFrames, animationAdvisoryDirection, spritePlaybackStep, spritePlaybackPositionAt, framePlaybackTimer: { current: undefined }, framePlaybackClock: { current: undefined },
    frameActions: { supersede: vi.fn(), isCurrent: () => true }, cancelGesture: vi.fn(async () => undefined), pauseFramePlayback: vi.fn(),
    window: { performance: { now: () => time }, setTimeout: vi.fn((callback: () => void, delay: number) => { const id = nextTimer++; timers.set(id, { callback, delay, due: time + delay }); return id; }), clearTimeout: vi.fn((id: number) => timers.delete(id)) },
  };
  context.setFrameId = vi.fn((id) => { context.activeFrameId = id; });
  context.setPlayDirection = vi.fn((direction) => { context.playDirection = direction; });
  context.setPlaying = vi.fn((playing) => { context.playing = playing; });
  context.readPlaying = () => context.playing;
  context.playbackIntent = {};
  const prepare = () => {
    for (const name of ['playbackStep', 'nextPlaybackFrameId', 'playbackDelayMs', 'nextPlayDirection']) {
      context[name] = runInNewContext(declarations.get(name)!, context);
    }
  };
  let dependencies: unknown[] | undefined; let cleanup: void | (() => void);
  const render = () => {
    prepare();
    const next = runInNewContext(dependencySource, context) as unknown[];
    if (dependencies && dependencies.length === next.length && dependencies.every((value, i) => Object.is(value, next[i]))) return;
    if (typeof cleanup === 'function') cleanup();
    dependencies = next; cleanup = evaluate(effectSource, { ...context })();
  };
  return {
    context, timers, click: evaluate(clickSource, context), render,
    effect: () => { prepare(); return evaluate(effectSource, { ...context })(); },
    fire() { const [id, timer] = [...timers][0]; time = Math.max(time, timer.due); timers.delete(id); timer.callback(); },
    advance(ms: number) {
      time += ms;
      for (const [id, timer] of timers) if (timer.due <= time) { timers.delete(id); timer.callback(); }
      render();
    },
  };
}

describe('sprite playback enters the selected tag range', () => {
  it.each(['forward', 'reverse', 'ping-pong'] as const)('starts %s at its entry frame immediately when selection is outside', (direction) => {
    const f = fixture(direction); f.click();
    const id = direction === 'reverse' ? 'c' : 'b';
    expect(f.context.activeFrameId).toBe(id); expect(f.context.playing).toBe(true);
    expect(f.context.playDirection).toBe(direction === 'reverse' ? -1 : 1);
    f.effect(); expect([...f.timers.values()][0].delay).toBe(f.context.sprite.frames[id].durationMs);
  });

  it('shows a selected one-frame tag immediately without starting an unnecessary timer', () => {
    const f = fixture('forward', true); f.click(); f.effect();
    expect(f.context.activeFrameId).toBe('b'); expect(f.timers.size).toBe(0);
  });

  it.each([
    { direction: 'forward', single: false }, { direction: 'reverse', single: false },
    { direction: 'ping-pong', single: false }, { direction: 'forward', single: true },
  ] as const)('enters a changed $direction range (single: $single) before charging a frame duration', ({ direction, single }) => {
    const f = fixture(direction, single); f.context.playing = true; f.effect();
    expect([...f.timers.values()][0]?.delay).toBe(0);
    f.fire(); expect(f.context.activeFrameId).toBe(direction === 'reverse' ? 'c' : 'b');
  });

  it.each([
    { direction: 'forward', current: 'c', phase: 1, next: 'b', nextPhase: 1 },
    { direction: 'reverse', current: 'b', phase: 1, next: 'c', nextPhase: 1 },
    { direction: 'ping-pong', current: 'b', phase: -1, next: 'c', nextPhase: 1 },
    { direction: 'ping-pong', current: 'c', phase: 1, next: 'b', nextPhase: -1 },
    { direction: 'forward', current: 'b', phase: 1, next: 'c', nextPhase: 1 },
  ] as const)('retains ordinary $direction timing and direction from $current', ({ direction, current, phase, next, nextPhase }) => {
    const f = fixture(direction); f.context.playing = true; f.context.activeFrameId = current; f.context.playDirection = phase;
    f.effect(); expect([...f.timers.values()][0].delay).toBe(f.context.sprite.frames[current].durationMs);
    f.fire(); expect(f.context.activeFrameId).toBe(next); expect(f.context.playDirection).toBe(nextPhase);
  });

  it('cancels its timer and retires its callback without clearing a newer timer identity', () => {
    const f = fixture('forward'); f.context.playing = true; f.context.activeFrameId = 'b';
    const cleanup = f.effect(); const old = [...f.timers.values()][0].callback;
    f.context.framePlaybackTimer.current = 999; if (typeof cleanup !== 'function') throw new Error('Expected timer cleanup'); cleanup(); old();
    expect(f.timers.size).toBe(0); expect(f.context.framePlaybackTimer.current).toBe(999); expect(f.context.setFrameId).not.toHaveBeenCalled();
  });

  it.each(['canonical clone', 'artwork and tag metadata', 'future frame duration'])('keeps the current deadline through %s refresh', (change) => {
    const f = fixture('forward'); f.click(); f.render(); f.advance(60);
    const refreshed = structuredClone(f.context.sprite);
    if (change === 'artwork and tag metadata') { refreshed.revision++; refreshed.name = 'Paint edited'; refreshed.tags[0].name = 'Renamed'; }
    if (change === 'future frame duration') refreshed.frames.c.durationMs = 230;
    f.context.sprite = refreshed; f.render();
    f.advance(59); expect(f.context.activeFrameId).toBe('b');
    f.advance(1); expect(f.context.activeFrameId).toBe('c');
    expect([...f.timers.values()][0].delay).toBe(refreshed.frames.c.durationMs);
    expect([...f.timers.values()][0].due).toBe(120 + refreshed.frames.c.durationMs);
  });

  it('reschedules a changed current duration and retires the old callback', () => {
    const f = fixture('forward'); f.click(); f.render(); f.advance(60);
    const old = [...f.timers.values()][0].callback;
    f.context.sprite = structuredClone(f.context.sprite); f.context.sprite.frames.b.durationMs = 200; f.render(); old();
    expect(f.context.activeFrameId).toBe('b'); f.advance(199); expect(f.context.activeFrameId).toBe('b');
    f.advance(1); expect(f.context.activeFrameId).toBe('c');
  });

  it('cancels playback when the selected range shrinks to the displayed single frame', () => {
    const f = fixture('forward'); f.click(); f.render(); f.advance(60);
    f.context.sprite = structuredClone(f.context.sprite); f.context.sprite.tags[0].toFrameId = 'b'; f.render();
    expect(f.timers.size).toBe(0); f.advance(1000); expect(f.context.activeFrameId).toBe('b');
  });

  it('uses changed range direction and rejects the old transition', () => {
    const f = fixture('forward'); f.click(); f.render(); f.advance(60);
    const old = [...f.timers.values()][0].callback;
    f.context.sprite = structuredClone(f.context.sprite);
    f.context.sprite.tags[0].fromFrameId = 'a'; f.context.sprite.tags[0].direction = 'reverse'; f.render(); old();
    expect(f.context.activeFrameId).toBe('b'); f.advance(120); expect(f.context.activeFrameId).toBe('a');
  });

  it('continues equal-duration frames through repeated loops', () => {
    const f = fixture('forward'); f.context.sprite.frames.c.durationMs = 120; f.click(); f.render();
    for (let step = 1; step <= 6; step++) {
      f.advance(120); expect(f.context.activeFrameId).toBe(step % 2 ? 'c' : 'b'); expect(f.timers.size).toBe(1);
    }
  });

  it.each(['paused', 'scope retired'])('retires the running callback when %s', (reason) => {
    const f = fixture('forward'); f.click(); f.render(); const old = [...f.timers.values()][0].callback;
    if (reason === 'paused') f.context.playing = false;
    else f.context.setFrameId = vi.fn();
    f.render(); old(); expect(f.context.activeFrameId).toBe('b');
    expect(f.timers.size).toBe(reason === 'paused' ? 0 : 1);
    if (reason !== 'paused') { expect(f.context.setFrameId).not.toHaveBeenCalled(); f.advance(120); expect(f.context.setFrameId).toHaveBeenCalledWith('c'); }
  });
});
