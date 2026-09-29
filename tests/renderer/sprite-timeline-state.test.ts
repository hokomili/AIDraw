import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSpriteTimeline } from '../../src/renderer/use-sprite-timeline';

const hooks = vi.hoisted(() => ({ stored: undefined as any }));
vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
  useState: (initialize: () => unknown) => {
    hooks.stored ??= initialize();
    return [hooks.stored, (value: any) => { hooks.stored = typeof value === 'function' ? value(hooks.stored) : value; }];
  },
}));
afterEach(() => { hooks.stored = undefined; });

const draft = (frameId: string) => ({ frameId, frameRevision: 0, durationMs: 100, name: `Frame ${frameId}` });

describe('sprite timeline visit state', () => {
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
});
