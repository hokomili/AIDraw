import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSpriteTimeline } from '../../src/renderer/use-sprite-timeline';

const hooks = vi.hoisted(() => ({ stored: undefined as any, playback: undefined as any, layout: undefined as any }));
vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => hooks.playback ?? (hooks.playback = { current: initial }),
  useLayoutEffect: (setup: () => (() => void), deps: unknown[]) => {
    if (hooks.layout && hooks.layout.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    hooks.layout?.cleanup(); hooks.layout = { deps: [...deps], cleanup: setup() };
  },
  useState: (initialize: () => unknown) => {
    hooks.stored ??= initialize();
    return [hooks.stored, (value: any) => { hooks.stored = typeof value === 'function' ? value(hooks.stored) : value; }];
  },
}));
afterEach(() => { hooks.layout?.cleanup(); hooks.stored = undefined; hooks.playback = undefined; hooks.layout = undefined; });

const draft = (frameId: string) => ({ frameId, frameRevision: 0, durationMs: 100, name: `Frame ${frameId}` });

describe('sprite timeline visit state', () => {
  it.each([
    { label: 'selected frame deletion', before: ['a', 'b'], selected: 'b', after: ['a'], next: undefined, expected: 'a' },
    { label: 'new frame selection', before: ['a', 'b'], selected: 'b', after: ['a', 'b', 'c'], next: 'c', expected: 'c' },
    { label: 'replacement fallback', before: ['a', 'b'], selected: 'b', after: ['c', 'a'], next: undefined, expected: 'c' },
    { label: 'reordered empty choice', before: ['a', 'b'], selected: undefined, after: ['b', 'a'], next: undefined, expected: 'b' },
    { label: 'timeline becomes empty', before: ['a', 'b'], selected: 'b', after: [], next: undefined, expected: undefined },
  ])('keeps a retained live frame reader current after $label', ({ before, selected, after, next, expected }) => {
    const retained = useSpriteTimeline('sprite', before); retained.update({ frameId: selected });
    const revised = useSpriteTimeline('sprite', after); if (next !== undefined) revised.update({ frameId: next });
    expect(revised.readFrameId()).toBe(expected); expect(retained.readFrameId()).toBe(expected);
  });

  it('exposes immediate frame choices and the rendered fallback after deletion', () => {
    const timeline = useSpriteTimeline('sprite', ['a', 'b']);
    expect(timeline.readFrameId()).toBe('a'); timeline.update({ frameId: 'b' }); expect(timeline.readFrameId()).toBe('b');
    timeline.update({ playing: true }); expect(timeline.readFrameId()).toBe('b');
    const removed = useSpriteTimeline('sprite', ['a']); expect(removed.readFrameId()).toBe('a');
    removed.update({ frameId: undefined }); expect(removed.readFrameId()).toBe('a');
  });

  it('retires frame readers on a scope switch, return and unmount', () => {
    const old = useSpriteTimeline('sprite-a', ['a', 'b']); old.update({ frameId: 'b' });
    const other = useSpriteTimeline('sprite-b', ['a', 'b']); expect(old.readFrameId()).toBeUndefined();
    const returned = useSpriteTimeline('sprite-a', ['a', 'b']); expect(returned.readFrameId()).toBe('a');
    expect(old.readFrameId()).toBeUndefined(); expect(other.readFrameId()).toBeUndefined();
    hooks.layout.cleanup(); expect(returned.readFrameId()).toBeUndefined();
  });
  it('starts paused and retains the current frame and dialog through ordinary revisions', () => {
    const first = useSpriteTimeline('document-a/sprite-a', ['frame-a', 'frame-b', 'frame-c']);
    expect(first).toMatchObject({ frameId: 'frame-a', playing: false, playDirection: 1 });
    first.update({ frameId: 'frame-b', playing: true, playDirection: -1, propertiesDraft: draft('frame-b') });
    const revised = useSpriteTimeline('document-a/sprite-a', ['different-first-frame', 'frame-b']);
    expect(revised).toMatchObject({ frameId: 'frame-b', playing: true, playDirection: -1, propertiesDraft: draft('frame-b') });
  });

  it('clears playback and duration state on an asset switch even when frame IDs collide', () => {
    const old = useSpriteTimeline('document-a/sprite-a', ['shared-frame']);
    old.update({ playing: true, playDirection: -1, propertiesDraft: draft('shared-frame') });
    const next = useSpriteTimeline('document-a/sprite-b', ['shared-frame']);
    expect(next).toMatchObject({ frameId: 'shared-frame', playing: false, playDirection: 1 });
    expect(next.propertiesDraft).toBeUndefined();
    old.update({ playing: true, propertiesDraft: draft('shared-frame') });
    expect(useSpriteTimeline('document-a/sprite-b', ['shared-frame'])).toMatchObject({ playing: false });
    expect(useSpriteTimeline('document-a/sprite-b', ['shared-frame']).propertiesDraft).toBeUndefined();
  });

  it('does not revive an old timer or edit callback after returning to the same asset', () => {
    const old = useSpriteTimeline('document-a/sprite-a', ['frame-a', 'frame-b', 'frame-c']);
    useSpriteTimeline('document-a/sprite-b', ['frame-b']);
    const returned = useSpriteTimeline('document-a/sprite-a', ['frame-a', 'frame-b', 'frame-c']);
    returned.update({ frameId: 'frame-c' });
    old.update({ frameId: 'frame-b', playing: true });
    expect(useSpriteTimeline('document-a/sprite-a', ['frame-a', 'frame-b', 'frame-c'])).toMatchObject({ frameId: 'frame-c', playing: false });
  });

  it('resets when the document or preview source changes and supports an asset without a sprite', () => {
    let timeline = useSpriteTimeline('document-a/tileset/source-a', ['frame-a']);
    timeline.update({ playing: true, propertiesDraft: draft('frame-a') });
    timeline = useSpriteTimeline('document-a/tileset/source-b', ['frame-b']);
    expect(timeline).toMatchObject({ frameId: 'frame-b', playing: false });
    expect(timeline.propertiesDraft).toBeUndefined();
    timeline.update({ playing: true });
    expect(useSpriteTimeline('document-b/tileset/source-b', ['frame-b']).playing).toBe(false);
    expect(useSpriteTimeline('document-b/map', []).frameId).toBeUndefined();
  });

  it('dismisses a removed duration target without reopening it when Undo restores the frame', () => {
    const timeline = useSpriteTimeline('document-a/sprite-a', ['a', 'b']);
    timeline.update({ propertiesDraft: draft('b') });
    expect(useSpriteTimeline('document-a/sprite-a', ['a', 'b']).propertiesDraft?.frameId).toBe('b');
    expect(useSpriteTimeline('document-a/sprite-a', ['a']).propertiesDraft).toBeUndefined();
    expect(useSpriteTimeline('document-a/sprite-a', ['a', 'b']).propertiesDraft).toBeUndefined();
  });

  it('exposes immediate transport intent and retires commands on unmount', () => {
    const timeline = useSpriteTimeline('document-a/sprite-a', ['a', 'b']);
    expect(timeline.readPlaying()).toBe(false); timeline.update({ playing: true }); expect(timeline.readPlaying()).toBe(true);
    timeline.update({ playing: false }); expect(timeline.readPlaying()).toBe(false);
    const paused = useSpriteTimeline('document-a/sprite-a', ['a', 'b']);
    expect(paused.playbackIntent).not.toBe(timeline.playbackIntent);
    paused.update({ frameId: 'b' }); expect(useSpriteTimeline('document-a/sprite-a', ['a', 'b']).playbackIntent).toBe(paused.playbackIntent);
    hooks.layout.cleanup(); const stored = hooks.stored;
    expect(paused.readPlaying()).toBeUndefined(); paused.update({ playing: true }); expect(hooks.stored).toBe(stored);
  });
});
