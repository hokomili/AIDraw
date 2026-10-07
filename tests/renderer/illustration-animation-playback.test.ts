import type { ReactElement } from 'react';
import { createIllustrationDocument, HUMAN_ACTOR, IDENTITY_TRANSFORM, nowIso } from '@aidraw/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IllustrationAnimationPanel } from '../../src/renderer/components/IllustrationAnimationPanel';

const testState = vi.hoisted(() => ({ hooks: [] as any[], cursor: 0, store: {} as any }));
vi.mock('../../src/renderer/store', () => ({ useEditorStore: Object.assign((selector: (state: any) => unknown) => selector(testState.store), { getState: () => testState.store }) }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = testState.cursor++; if (!(index in testState.hooks)) testState.hooks[index] = typeof initial === 'function' ? initial() : initial;
    return [testState.hooks[index], (value: any) => { testState.hooks[index] = typeof value === 'function' ? value(testState.hooks[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = testState.cursor++; return testState.hooks[index] ?? (testState.hooks[index] = { current: initial }); },
  useCallback: (callback: unknown, deps: unknown[]) => {
    const index = testState.cursor++; const previous = testState.hooks[index];
    if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.callback;
    testState.hooks[index] = { deps: [...deps], callback }; return callback;
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = testState.cursor++; const previous = testState.hooks[index];
    if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    previous?.cleanup?.(); testState.hooks[index] = { deps: [...deps], cleanup: setup() };
  },
}));
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', { setInterval, clearInterval, performance }); });
afterEach(() => { for (const value of testState.hooks) value?.cleanup?.(); testState.hooks = []; testState.cursor = 0; vi.useRealTimers(); vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
function fixture(playback: 'ping-pong' | 'once' | 'loop' = 'ping-pong') {
  const document = createIllustrationDocument(); const layer = Object.values(document.layers).find((entry) => entry.type === 'vector')!; const timestamp = nowIso();
  const identity = { revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id };
  document.objects.shape = { ...identity, id: 'shape', type: 'shape', shape: 'rectangle', cornerRadius: 0, name: 'Shape', layerId: layer.id, visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, width: 4, height: 3, fill: { kind: 'solid', color: '#abcdef' }, stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] } };
  layer.objectIds.push('shape');
  document.animation = { ...document.animation, durationMs: 1000, framesPerSecond: 10, playback, keyframeIds: ['pose'], keyframes: { pose: { ...identity, id: 'pose', name: 'Pose', objectId: 'shape', timeMs: 0, transform: { ...IDENTITY_TRANSFORM }, opacity: 1, visible: true, easing: 'linear' } } };
  const props = { document };
  const durationSource = { isConnected: true, value: '' };
  testState.store = { snapshot: { activeDocument: document }, selectedEntityIds: [], apply: vi.fn(), setSelectedEntities: vi.fn(), canvasAnimation: undefined, setCanvasAnimation: vi.fn((animation) => { testState.store.canvasAnimation = animation; }) };
  const render = () => {
    testState.cursor = 0; const elements = descendants(IllustrationAnimationPanel(props));
    const duration = elements.find((element) => element.props.title === 'Duration in seconds' || (element.type === 'input' && element.props.type === 'number'))!;
    const field = descendants(typeof duration.type === 'function' ? (duration.type as (props: any) => ReactElement<any>)(duration.props) : duration);
    const buttons = (className: string) => descendants(elements.find((element) => element.props.className === className)).filter((element) => element.type === 'button');
    const settings = descendants(elements.find((element) => element.props.className === 'animation-settings-grid')).filter((element) => element.type === 'select');
    const poses = buttons('animation-keyframe-actions');
    const inputProps = field.find((element) => element.type === 'input')!.props;
    durationSource.value = String(inputProps.value);
    if (typeof inputProps.ref === 'function') inputProps.ref(durationSource);
    const fieldEvent = (event: any) => {
      const incoming = event?.currentTarget ?? event?.target;
      if (incoming?.value !== undefined) durationSource.value = String(incoming.value);
      return { ...event, currentTarget: durationSource, target: durationSource };
    };
    const durationControl = { ...inputProps,
      onChange: (event: any) => inputProps.onChange?.(fieldEvent(event)),
      onBlur: (event: any) => inputProps.onBlur?.(fieldEvent(event)),
      onKeyDown: (event: any) => inputProps.onKeyDown?.(fieldEvent(event)),
    };
    return { fps: settings[0].props, playback: settings[1].props, capture: poses[0].props, deletePose: poses[1].props, keyframes: buttons('animation-keyframe-list'), markers: buttons('illustration-keyframe-markers'), page: (label: string) => elements.find((element) => element.props['aria-label'] === label)?.props, keyframe: buttons('animation-keyframe-list')[0]?.props, marker: buttons('illustration-keyframe-markers')[0]?.props, duration: durationControl, error: field.find((element) => element.props.role === 'alert')?.props.children, toggle: elements.find((element) => element.props.className === 'animation-play')!.props, scrub: elements.find((element) => element.props['aria-label'] === 'Illustration animation playhead')!.props };
  };
  render(); render();
  return { document, props, render, state: () => testState.store.canvasAnimation, advance(ms: number) { vi.advanceTimersByTime(ms); return render(); } };
}

describe('illustration playback phase', () => {
  it.each(['ping-pong', 'once', 'loop'] as const)('uses elapsed time when a %s interval arrives late', (playback) => {
    const now = vi.spyOn(window.performance, 'now').mockReturnValue(0);
    const intervals = vi.spyOn(window, 'setInterval'); const f = fixture(playback); f.render().toggle.onClick(); f.render();
    const tick = intervals.mock.calls.at(-1)![0] as () => void;
    now.mockReturnValue(1300); tick();
    const expectedTime = playback === 'once' ? 1000 : playback === 'loop' ? 300 : 700;
    expect(f.state()).toMatchObject({ illustrationTimeMs: expectedTime, playing: playback !== 'once' });
    tick(); expect(f.state().illustrationTimeMs).toBe(expectedTime);
    if (playback === 'once') expect(vi.getTimerCount()).toBe(0);
  });

  it('excludes paused wall time while retaining the reverse phase after a delayed tick', () => {
    const now = vi.spyOn(window.performance, 'now').mockReturnValue(0);
    const intervals = vi.spyOn(window, 'setInterval'); const f = fixture(); f.render().toggle.onClick(); f.render();
    now.mockReturnValue(1300); (intervals.mock.calls.at(-1)![0] as () => void)(); expect(f.state().illustrationTimeMs).toBe(700);
    f.render().toggle.onClick(); f.render(); now.mockReturnValue(10000); f.render().toggle.onClick(); f.render();
    now.mockReturnValue(10600); (intervals.mock.calls.at(-1)![0] as () => void)(); expect(f.state()).toMatchObject({ playing: true, illustrationTimeMs: 100 });
  });

  it.each(['pause', 'scrub'])('ignores a retained interval callback after %s', (action) => {
    const intervals = vi.spyOn(window, 'setInterval'); const f = fixture(); f.render().toggle.onClick(); f.render();
    const retiredTick = intervals.mock.calls.at(-1)![0] as () => void;
    if (action === 'pause') f.render().toggle.onClick();
    else f.render().scrub.onChange({ target: { value: '250' } });
    const stopped = f.state(); retiredTick(); expect(f.state()).toBe(stopped); expect(stopped.playing).toBe(false); expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['transport restart', 'source refresh'])('does not advance or cancel a successor interval after %s', (change) => {
    const intervals = vi.spyOn(window, 'setInterval'); const f = fixture(); f.render().toggle.onClick(); f.render();
    const retiredTick = intervals.mock.calls.at(-1)![0] as () => void;
    if (change === 'transport restart') { const button = f.render().toggle; button.onClick(); button.onClick(); }
    else { const revised = { ...f.document, revision: 1 }; f.props.document = revised; testState.store.snapshot.activeDocument = revised; }
    f.render(); const current = f.state(); expect(vi.getTimerCount()).toBe(1);
    retiredTick(); expect(f.state()).toBe(current); expect(vi.getTimerCount()).toBe(1);
    f.advance(100); expect(f.state().illustrationTimeMs).toBe(100);
  });

  it.each(['document switch', 'source refresh', 'unmount'])('retires keyframe selection after %s', (change) => {
    const f = fixture(); const view = f.render();
    if (change === 'document switch') testState.store.snapshot.activeDocument = createIllustrationDocument('Other');
    if (change === 'source refresh') testState.store.snapshot.activeDocument = { ...f.document, revision: 1 };
    if (change === 'unmount') for (const value of testState.hooks) value?.cleanup?.();
    const current = f.state(); view.keyframe.onClick(); view.marker.onClick();
    expect(testState.store.setSelectedEntities).not.toHaveBeenCalled(); expect(f.state()).toBe(current);
  });

  it('selects the exact current keyframe from either list or marker and pauses at its time', () => {
    const f = fixture(); f.document.animation.keyframes.pose.timeMs = 250;
    f.render().keyframe.onClick(); expect(f.state()).toMatchObject({ playing: false, illustrationTimeMs: 250 });
    f.render().marker.onClick(); expect(testState.store.setSelectedEntities.mock.calls).toEqual([[['shape']], [['shape']]]);
  });

  it('resumes a paused ping-pong preview in the same reverse direction', () => {
    const f = fixture(); f.render().toggle.onClick(); f.render(); f.advance(1300); expect(f.state().illustrationTimeMs).toBe(700);
    f.render().toggle.onClick(); f.render(); expect(f.state().playing).toBe(false); expect(vi.getTimerCount()).toBe(0);
    f.advance(5000); expect(f.state().illustrationTimeMs).toBe(700);
    f.render().toggle.onClick(); f.render(); f.advance(100); expect(f.state().illustrationTimeMs).toBe(600);
  });

  it('deliberate scrubbing starts forward from the chosen time', () => {
    const f = fixture(); f.render().toggle.onClick(); f.render(); f.advance(1300);
    f.render().scrub.onChange({ target: { value: '250' } }); f.render(); expect(f.state()).toMatchObject({ playing: false, illustrationTimeMs: 250 });
    f.render().toggle.onClick(); f.render(); f.advance(100); expect(f.state().illustrationTimeMs).toBe(350);
  });

  it('restarts a finished one-shot preview at zero', () => {
    const f = fixture('once'); f.render().toggle.onClick(); f.render(); f.advance(1000); expect(f.state()).toMatchObject({ playing: false, illustrationTimeMs: 1000 }); expect(vi.getTimerCount()).toBe(0);
    f.render().toggle.onClick(); f.render(); expect(f.state()).toMatchObject({ playing: true, illustrationTimeMs: 0 });
    f.advance(100); expect(f.state().illustrationTimeMs).toBe(100);
  });

  it('stops immediately on Pause before repaint and handles repeated transport clicks', () => {
    const f = fixture(); f.render().toggle.onClick(); f.render(); f.advance(300);
    const button = f.render().toggle; button.onClick(); expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(100); expect(f.state()).toMatchObject({ playing: false, illustrationTimeMs: 300 });
    button.onClick(); f.render(); expect(f.state().playing).toBe(true); f.advance(100); expect(f.state().illustrationTimeMs).toBe(400);
  });

  it('does not publish an old timer or scrub after the active document switches', () => {
    const f = fixture(); const view = f.render(); view.toggle.onClick(); f.render();
    testState.store.snapshot = { activeDocument: createIllustrationDocument('Other') };
    const current = { playing: false, onionSkin: false, direction: 'forward', illustrationTimeMs: 500 }; testState.store.canvasAnimation = current;
    vi.advanceTimersByTime(100); view.scrub.onChange({ target: { value: '250' } });
    expect(f.state()).toBe(current); expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves a newer preview owner intact when this panel unmounts', () => {
    const f = fixture(); const view = f.render(); view.toggle.onClick(); f.render();
    const current = { playing: false, onionSkin: false, direction: 'forward', illustrationTimeMs: 500 }; testState.store.canvasAnimation = current;
    for (const value of testState.hooks) value?.cleanup?.();
    view.scrub.onChange({ target: { value: '250' } }); view.toggle.onClick();
    expect(f.state()).toBe(current); expect(vi.getTimerCount()).toBe(0);
  });

  it('retires a timer when the same document receives a newer preview owner', () => {
    const f = fixture(); f.render().toggle.onClick(); f.render();
    const current = { playing: true, onionSkin: false, direction: 'forward', illustrationTimeMs: 500 }; testState.store.canvasAnimation = current;
    vi.advanceTimersByTime(100); expect(f.state()).toBe(current); expect(vi.getTimerCount()).toBe(0);
  });

  it('holds an old revision timer and resumes from retained phase when the new source renders', () => {
    const f = fixture(); f.render().toggle.onClick(); f.render(); f.advance(200);
    const revised = { ...f.document, revision: f.document.revision + 1 }; testState.store.snapshot.activeDocument = revised;
    vi.advanceTimersByTime(100); expect(f.state().illustrationTimeMs).toBe(200); expect(vi.getTimerCount()).toBe(0);
    f.props.document = revised; f.render(); f.advance(100); expect(f.state().illustrationTimeMs).toBe(300);
  });
});

describe('illustration named keyframe pages', () => {
  function manyFrames(count: number) {
    const f = fixture(); const pose = f.document.animation.keyframes.pose;
    const keyframes = Array.from({ length: count }, (_, index) => ({ ...pose, id: `pose-${index}`, timeMs: index }));
    f.document.animation.keyframeIds = keyframes.map((entry) => entry.id);
    f.document.animation.keyframes = Object.fromEntries(keyframes.map((entry) => [entry.id, entry]));
    return f;
  }

  it('reaches every named keyframe page without changing playback or selection', () => {
    const f = manyFrames(501); let view = f.render(); const preview = f.state();
    expect(view.keyframes).toHaveLength(200); expect(view.markers).toHaveLength(501);
    expect(view.page('Next illustration keyframe page')).toBeDefined();
    view.page('Next illustration keyframe page')!.onClick(); view = f.render(); expect(view.keyframes[0].key).toBe('pose-200');
    view.page('Last illustration keyframe page')!.onClick(); view = f.render(); expect(view.keyframes).toHaveLength(101); expect(view.keyframes[0].props['aria-label']).toContain('keyframe 401 of 501');
    expect(view.page('Next illustration keyframe page')!['aria-disabled']).toBe(true); view.page('Next illustration keyframe page')!.onClick(); expect(f.render().keyframes[0].key).toBe('pose-400');
    expect(f.state()).toBe(preview); expect(testState.store.setSelectedEntities).not.toHaveBeenCalled(); expect(testState.store.apply).not.toHaveBeenCalled();
    view.keyframes.at(-1)!.props.onClick(); expect(f.state()).toMatchObject({ playing: false, illustrationTimeMs: 500 }); expect(testState.store.setSelectedEntities).toHaveBeenCalledExactlyOnceWith(['shape']);
    view.page('Previous illustration keyframe page')!.onClick(); view = f.render(); expect(view.keyframes[0].key).toBe('pose-200');
    view.page('First illustration keyframe page')!.onClick(); expect(f.render().keyframes[0].key).toBe('pose-0');
  });

  it('clamps a shortened sequence and keeps used page controls mounted through an empty result', () => {
    const f = manyFrames(501); f.render().page('Last illustration keyframe page')!.onClick(); f.render();
    const ids = f.document.animation.keyframeIds.slice(0, 201);
    const changed = { ...f.document, revision: 1, animation: { ...f.document.animation, keyframeIds: ids, keyframes: Object.fromEntries(ids.map((id) => [id, f.document.animation.keyframes[id]])) } };
    f.props.document = changed; testState.store.snapshot.activeDocument = changed;
    let view = f.render(); expect(view.keyframes).toHaveLength(1); expect(view.keyframes[0].key).toBe('pose-200');
    const empty = { ...changed, revision: 2, animation: { ...changed.animation, keyframeIds: [], keyframes: {} } };
    f.props.document = empty; testState.store.snapshot.activeDocument = empty; view = f.render();
    expect(view.keyframes).toHaveLength(0); expect(view.page('First illustration keyframe page')).toBeDefined(); expect(view.page('First illustration keyframe page')!.disabled).not.toBe(true);
    expect(view.page('Last illustration keyframe page')!['aria-disabled']).toBe(true); expect(testState.store.apply).not.toHaveBeenCalled();
  });

  it('retains focused navigation controls if the source shrinks before a page click', () => {
    const f = manyFrames(201); f.render().page('Illustration keyframe pages')!.onFocus();
    const pose = f.document.animation.keyframes['pose-0']; const changed = { ...f.document, revision: 1, animation: { ...f.document.animation, keyframeIds: [pose.id], keyframes: { [pose.id]: pose } } };
    f.props.document = changed; testState.store.snapshot.activeDocument = changed;
    expect(f.render().page('First illustration keyframe page')).toBeDefined();
  });

  it.each(['document switch', 'source revision', 'unmount'])('retires saved page controls after %s', (change) => {
    const f = manyFrames(501); const view = f.render();
    if (change === 'document switch') testState.store.snapshot.activeDocument = createIllustrationDocument('Other');
    if (change === 'source revision') testState.store.snapshot.activeDocument = { ...f.document, revision: 1 };
    if (change === 'unmount') for (const value of testState.hooks) value?.cleanup?.();
    view.page('Last illustration keyframe page')!.onClick(); expect(f.render().keyframes[0].key).toBe('pose-0');
  });

  it.each([0, 200])('keeps a fresh %s-keyframe list free of unnecessary page controls', (count) => {
    const f = manyFrames(count); const view = f.render(); expect(view.keyframes).toHaveLength(count); expect(view.page('Illustration keyframe pages')).toBeUndefined();
  });
});

describe('illustration duration draft', () => {
  const enter = () => ({ key: 'Enter', defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

  it('submits a completed seconds draft on Enter and retains refused timing', async () => {
    const f = fixture(); testState.store.apply.mockResolvedValue(false);
    f.render().duration.onChange?.({ currentTarget: { value: '2.3456' } });
    f.render().duration.onKeyDown?.(enter()); await flush();
    expect(testState.store.apply).toHaveBeenCalledExactlyOnceWith('Change illustration animation', [{ kind: 'illustration.animation.settings.replace', settings: { durationMs: 2346, framesPerSecond: 10, playback: 'ping-pong' }, expectedRevision: 0 }], f.document.id, 0);
    expect(f.render().duration.value).toBe('2.3456'); expect(f.render().error).toMatch(/not applied/i);
  });

  it('retains its original settings callback across a newer canonical revision', async () => {
    const f = fixture(); testState.store.apply.mockResolvedValue(false);
    f.render().duration.onChange?.({ currentTarget: { value: '2.5' } });
    const revised = { ...f.document, revision: 1, animation: { ...f.document.animation, framesPerSecond: 30 } }; f.props.document = revised; testState.store.snapshot.activeDocument = revised;
    f.render().duration.onBlur({ target: { value: '2.5' } }); await flush();
    expect(testState.store.apply.mock.calls[0]?.[1][0].settings.framesPerSecond).toBe(10); expect(testState.store.apply.mock.calls[0]?.[3]).toBe(0);
  });

  it('does not create history for a seconds draft that rounds to the same millisecond', async () => {
    const f = fixture(); f.render().duration.onChange?.({ currentTarget: { value: '1.0004' } }); f.render().duration.onKeyDown?.(enter()); await flush();
    expect(testState.store.apply).not.toHaveBeenCalled(); expect(f.render().duration.value).toBe(1);
  });
});

const animationWrites = ['fps', 'playback', 'capture', 'delete'] as const;
function writeAnimation(view: ReturnType<ReturnType<typeof fixture>['render']>, route: typeof animationWrites[number]) {
  if (route === 'fps') return view.fps.onChange({ target: { value: '24' } });
  if (route === 'playback') return view.playback.onChange({ target: { value: 'loop' } });
  if (route === 'capture') return view.capture.onClick();
  return view.deletePose.onClick();
}
describe('illustration animation panel write ownership', () => {
  it.each(animationWrites.flatMap(route => ['document switch', 'source revision', 'unmount'].map(change => ({ route, change }))))('retires $route after $change without applying', async ({ route, change }) => {
    const f = fixture(); testState.store.selectedEntityIds = ['shape']; const view = f.render();
    if (change === 'document switch') testState.store.snapshot.activeDocument = createIllustrationDocument('Other');
    if (change === 'source revision') testState.store.snapshot.activeDocument = { ...f.document, revision: 1 };
    if (change === 'unmount') for (const value of testState.hooks) value?.cleanup?.();
    const snapshot = JSON.stringify(testState.store.snapshot), source = JSON.stringify(f.document), selection = [...testState.store.selectedEntityIds], animation = f.state();
    await writeAnimation(view, route);
    expect(testState.store.apply).not.toHaveBeenCalled(); expect(JSON.stringify(testState.store.snapshot)).toBe(snapshot); expect(JSON.stringify(f.document)).toBe(source); expect(testState.store.selectedEntityIds).toEqual(selection); expect(f.state()).toBe(animation); expect(testState.store.setSelectedEntities).not.toHaveBeenCalled();
  });
  it.each(animationWrites)('keeps the current %s write available with its existing operation', async route => {
    const f = fixture(); testState.store.selectedEntityIds = ['shape']; const view = f.render(); const source = JSON.stringify(f.document); await writeAnimation(view, route);
    expect(testState.store.apply).toHaveBeenCalledOnce(); const [label, operations, id, revision] = testState.store.apply.mock.calls[0];
    expect(id).toBe(f.document.id); expect(revision).toBe(f.document.revision); expect(JSON.stringify(f.document)).toBe(source);
    if (route === 'fps' || route === 'playback') { expect(label).toBe('Change illustration animation'); expect(operations).toEqual([{ kind: 'illustration.animation.settings.replace', expectedRevision: f.document.revision, settings: { durationMs: 1000, framesPerSecond: route === 'fps' ? 24 : 10, playback: route === 'playback' ? 'loop' : 'ping-pong' } }]); }
    else if (route === 'delete') { expect(label).toBe('Delete illustration keyframe'); expect(operations).toEqual([{ kind: 'illustration.animation.keyframe.delete', keyframeId: 'pose', expectedRevision: 0 }]); }
    else { expect(label).toBe('Update illustration keyframe'); expect(operations).toHaveLength(1); expect(operations[0]).toMatchObject({ kind: 'illustration.animation.keyframe.upsert', expectedRevision: 0, keyframe: { id: 'pose', objectId: 'shape', revision: 0, timeMs: 0, transform: f.document.objects.shape.transform, opacity: 1, visible: true, easing: 'ease-in-out' } }); }
  });
});
