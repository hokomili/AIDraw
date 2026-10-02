import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelSprite, pixelAnimationFrames } from '@aidraw/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { animationAdvisoryDirection, spritePlaybackStep } from '../../src/renderer/animation-tag-timeline';
import { useSpriteTimeline } from '../../src/renderer/use-sprite-timeline';
import { spritePlaybackPositionAt } from '../../src/renderer/sprite-playback-clock';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
const memo = (callback: unknown, deps: unknown[]) => {
  const index = hooks.cursor++; const previous = hooks.values[index];
  if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.callback;
  hooks.values[index] = { deps: [...deps], callback }; return callback;
};
vi.mock('react', () => ({
  useCallback: (callback: unknown, deps: unknown[]) => memo(callback, deps),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void), deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    previous?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() };
  },
  useState: (initialize: () => unknown) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initialize();
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
}));
beforeEach(() => vi.useFakeTimers());
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; vi.useRealTimers(); });

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(); let effect = ''; let dependencies = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(parsed) === 'button'
    && node.attributes.properties.some((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'aria-label' && entry.initializer?.getText(parsed) === '"Toggle ping-pong playback"')) {
    const click = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'onClick') as ts.JsxAttribute;
    declarations.set('pingPongControl', (click.initializer as ts.JsxExpression).expression!.getText(parsed));
  }
  if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'useEffect' && node.arguments[0]?.getText(parsed).includes('framePlaybackTimer.current = timeout')) {
    effect = node.arguments[0].getText(parsed); dependencies = node.arguments[1].getText(parsed);
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>): any {
  return runInNewContext(`(() => { ${ts.transpileModule(`const value = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return value; })()`, context);
}
function fixture() {
  const sprite = createPixelSprite('Sprite', 1, 1); const original = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = ['a', 'b']; sprite.frames = Object.fromEntries(sprite.frameIds.map((id) => [id, { ...original, id, durationMs: 100 }]));
  const context: Record<string, any> = { document: { id: 'document-a' }, sprite, selectedTagId: undefined, pingPong: false, framePlaybackTimer: { current: undefined }, framePlaybackClock: { current: undefined },
    window: { setTimeout, clearTimeout, performance: { now: () => Date.now() } }, pixelAnimationFrames, animationAdvisoryDirection, spritePlaybackStep, spritePlaybackPositionAt, useCallback: memo,
    frameActions: { supersede: vi.fn(), isCurrent: () => true }, cancelGesture: vi.fn(async () => undefined),
  };
  context.setSelectedTagSelection = (selection: { tagId: string } | undefined) => { context.selectedTagId = selection?.tagId; };
  context.setPingPong = (value: boolean | ((previous: boolean) => boolean)) => { context.pingPong = typeof value === 'function' ? value(context.pingPong) : value; };
  let scope = 'document-a/sprite'; let previous: unknown[] | undefined; let cleanup: (() => void) | undefined;
  const Render = () => {
    hooks.cursor = 0; const timeline = useSpriteTimeline(scope, sprite.frameIds);
    Object.assign(context, timeline, { updateTimeline: timeline.update, activeFrameId: timeline.frameId });
    for (const name of ['setFrameId', 'setPlaying', 'setPlayDirection', 'playbackStep', 'nextPlaybackFrameId', 'playbackDelayMs', 'nextPlayDirection']) context[name] = evaluate(declarations.get(name)!, { ...context });
    const next = evaluate(dependencies, context) as unknown[];
    if (!previous || previous.length !== next.length || previous.some((value, i) => !Object.is(value, next[i]))) {
      cleanup?.(); previous = next; cleanup = evaluate(effect, { ...context })();
    }
    const snapshot = { ...context }; snapshot.pauseFramePlayback = evaluate(declarations.get('pauseFramePlayback')!, snapshot);
    snapshot.currentTimelineSprite = () => timeline.readPlaying() === undefined ? undefined : context.sprite;
    const pingPongSource = declarations.get('pingPongControl')!;
    return { ...timeline, click: evaluate(declarations.get('toggleFramePlayback')!, snapshot), pause: snapshot.pauseFramePlayback,
      togglePingPong: evaluate(declarations.get(pingPongSource) ?? pingPongSource, snapshot) as () => void,
      selectTag: evaluate(declarations.get('selectAnimationTag')!, snapshot) as (id?: string) => void };
  };
  return { render: Render, context, setScope: (next: string) => { scope = next; }, advance: (ms: number) => { vi.advanceTimersByTime(ms); return Render(); } };
}

describe('sprite playback transport intent', () => {
  it('retires the previous transition immediately when ping-pong changes before repaint', () => {
    const f = fixture(); const timeouts = vi.spyOn(f.context.window, 'setTimeout'); f.render().click(); const view = f.render(); vi.advanceTimersByTime(40);
    view.togglePingPong(); vi.advanceTimersByTime(60);
    expect(f.context.pingPong).toBe(true); expect(f.render()).toMatchObject({ frameId: 'a', playing: true });
    (timeouts.mock.calls[0][0] as () => void)(); expect(vi.getTimerCount()).toBe(1);
    expect(f.advance(100).frameId).toBe('b');
  });

  it('preserves two immediate mode toggles and restarts their frame deadline even when the final mode is unchanged', () => {
    const f = fixture(); f.render().click(); const view = f.render(); vi.advanceTimersByTime(40);
    view.togglePingPong(); view.togglePingPong(); f.render();
    expect(f.context.pingPong).toBe(false); expect(f.advance(60).frameId).toBe('a'); expect(f.advance(40).frameId).toBe('b');
  });

  it('keeps a retired mode control from changing the new visit', () => {
    const f = fixture(); const old = f.render(); f.setScope('document-b/sprite'); f.render().click(); f.render();
    old.togglePingPong(); expect(f.context.pingPong).toBe(false); expect(f.render().playing).toBe(true); expect(vi.getTimerCount()).toBe(1);
  });
  it('changes the paused mode without starting playback or cancelling a canvas gesture', () => {
    const f = fixture(); f.render().togglePingPong();
    expect(f.context.pingPong).toBe(true); expect(f.render()).toMatchObject({ playing: false, frameId: 'a', playDirection: 1 });
    expect(vi.getTimerCount()).toBe(0); expect(f.context.cancelGesture).not.toHaveBeenCalled();
  });
  it('retires the old tag timer immediately before repaint can overwrite a new one-frame tag', () => {
    const f = fixture(); f.context.sprite.tags = [{ id: 'still', name: 'Still', fromFrameId: 'a', toFrameId: 'a', direction: 'forward', color: '#ffffff' }];
    const timeouts = vi.spyOn(f.context.window, 'setTimeout');
    f.render().click(); const view = f.render(); vi.advanceTimersByTime(40); view.selectTag('still');
    (timeouts.mock.calls[0][0] as () => void)();
    vi.advanceTimersByTime(60); expect(f.render()).toMatchObject({ frameId: 'a', playing: true }); expect(vi.getTimerCount()).toBe(0);
  });

  it('gives an explicitly reselected range its full first-frame duration', () => {
    const f = fixture(); f.context.sprite.tags = [{ id: 'loop', name: 'Loop', fromFrameId: 'a', toFrameId: 'b', direction: 'forward', color: '#ffffff' }];
    f.render().selectTag('loop'); f.render().click(); const view = f.render(); vi.advanceTimersByTime(40);
    view.selectTag('loop'); f.render(); expect(f.advance(60).frameId).toBe('a'); expect(f.advance(40).frameId).toBe('b');
  });

  it('retains Pause when selecting a reverse tag and clears a playing range from the displayed frame', () => {
    const f = fixture(); f.context.sprite.tags = [{ id: 'reverse', name: 'Reverse', fromFrameId: 'a', toFrameId: 'b', direction: 'reverse', color: '#ffffff' }];
    f.render().selectTag('reverse'); expect(f.render()).toMatchObject({ frameId: 'b', playing: false, playDirection: -1 }); expect(vi.getTimerCount()).toBe(0);
    f.render().click(); const view = f.render(); vi.advanceTimersByTime(40); view.selectTag();
    expect(f.render()).toMatchObject({ frameId: 'b', playing: true }); expect(f.context.selectedTagId).toBeUndefined();
    expect(f.advance(60).frameId).toBe('b'); expect(f.advance(40).frameId).toBe('a');
  });

  it('does not let a retired tag control stop another visit’s transport', () => {
    const f = fixture(); const old = f.render(); f.setScope('document-b/sprite'); f.render().click(); f.render();
    const cancellations = f.context.cancelGesture.mock.calls.length; old.selectTag();
    expect(f.render().playing).toBe(true); expect(vi.getTimerCount()).toBe(1); expect(f.context.cancelGesture).toHaveBeenCalledTimes(cancellations);
    expect(f.advance(100).frameId).toBe('b');
  });
  it('honors Play then Pause before repaint', () => {
    const f = fixture(); const view = f.render(); view.click(); view.click();
    expect(f.render().playing).toBe(false); expect(vi.getTimerCount()).toBe(0);
  });

  it('restarts the full frame duration after Pause then Play before repaint', () => {
    const f = fixture(); f.render().click(); f.render(); const view = f.advance(40); view.click(); view.click();
    expect(f.render().playing).toBe(true); expect(vi.getTimerCount()).toBe(1);
    expect(f.advance(99).frameId).toBe('a'); expect(f.advance(1).frameId).toBe('b');
  });

  it('resumes after another action pauses playback before repaint', () => {
    const f = fixture(); f.render().click(); f.render(); const view = f.advance(40); view.pause(); view.click();
    expect(f.render().playing).toBe(true); expect(f.advance(100).frameId).toBe('b');
  });

  it('pauses immediately and freezes the displayed frame even after a queued timer update', () => {
    const f = fixture(); f.render().click(); const view = f.render(); vi.advanceTimersByTime(100); view.click();
    expect(f.render()).toMatchObject({ frameId: 'a', playing: false }); expect(vi.getTimerCount()).toBe(0);
  });

  it('does not let a retired Pause control cancel the new visit timer', () => {
    const f = fixture(); f.render().click(); const old = f.render(); f.setScope('document-b/sprite'); f.render().click(); f.render();
    const count = f.context.cancelGesture.mock.calls.length; old.click();
    expect(f.render().playing).toBe(true); expect(vi.getTimerCount()).toBe(1); expect(f.context.cancelGesture).toHaveBeenCalledTimes(count);
    expect(f.advance(100).frameId).toBe('b');
  });

  it('does not reset playback for an unrelated timeline draft update', () => {
    const f = fixture(); f.render().click(); f.render(); const view = f.advance(40);
    view.update({ propertiesDraft: { frameId: 'a', frameRevision: 0, name: 'Draft', durationMs: 100 } }); f.render();
    expect(f.advance(60).frameId).toBe('b');
  });
});
