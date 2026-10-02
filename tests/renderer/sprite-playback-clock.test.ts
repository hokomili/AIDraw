import { createPixelSprite } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { spritePlaybackPositionAt } from '../../src/renderer/sprite-playback-clock';

function sprite(direction: 'forward' | 'reverse' | 'ping-pong' = 'forward') {
  const value = createPixelSprite('Clock', 1, 1), original = value.frames[value.frameIds[0]];
  value.frameIds = ['a', 'b', 'c'];
  value.frames = Object.fromEntries(value.frameIds.map((id, index) => [id, { ...original, id, durationMs: [100, 200, 300][index] }]));
  value.tags = [{ id: 'tag', name: 'Range', fromFrameId: 'a', toFrameId: 'c', direction, color: '#ffffff' }];
  return value;
}

describe('sprite playback elapsed clock', () => {
  it.each([
    [0, 'a', 100], [99, 'a', 1], [100, 'b', 200], [299, 'b', 1],
    [300, 'c', 300], [450, 'c', 150], [599, 'c', 1], [600, 'a', 100],
    [1250, 'a', 50], [600_000_000_450, 'c', 150],
  ] as const)('resolves forward elapsed %d with exact remaining duration', (elapsed, frameId, remainingMs) => {
    expect(spritePlaybackPositionAt(sprite(), undefined, 'a', false, 1, elapsed)).toEqual({ frameId, playDirection: 1, remainingMs });
  });

  it.each([[0, 'a', 100], [100, 'c', 300], [400, 'b', 200], [450, 'b', 150], [600, 'a', 100]] as const)(
    'resolves reverse elapsed %d from the displayed frame', (elapsed, frameId, remainingMs) => {
      expect(spritePlaybackPositionAt(sprite('reverse'), 'tag', 'a', false, -1, elapsed)).toEqual({ frameId, playDirection: -1, remainingMs });
    },
  );

  it.each([
    [0, 'a', 1, 100], [100, 'b', 1, 200], [300, 'c', 1, 300],
    [600, 'b', -1, 200], [800, 'a', -1, 100], [900, 'b', 1, 200],
    [800_000_000_650, 'b', -1, 150],
  ] as const)('resolves ping-pong elapsed %d without repeated endpoints', (elapsed, frameId, playDirection, remainingMs) => {
    expect(spritePlaybackPositionAt(sprite('ping-pong'), 'tag', 'a', false, 1, elapsed)).toEqual({ frameId, playDirection, remainingMs });
  });

  it('keeps an interior descending occurrence and its next bounce', () => {
    const value = sprite('ping-pong');
    expect(spritePlaybackPositionAt(value, 'tag', 'b', false, -1, 100)).toEqual({ frameId: 'b', playDirection: -1, remainingMs: 100 });
    expect(spritePlaybackPositionAt(value, 'tag', 'b', false, -1, 200)).toEqual({ frameId: 'a', playDirection: -1, remainingMs: 100 });
    expect(spritePlaybackPositionAt(value, 'tag', 'b', false, -1, 300)).toEqual({ frameId: 'b', playDirection: 1, remainingMs: 200 });
  });

  it('enters only the selected subrange and respects its own loop period', () => {
    const value = sprite(); value.tags[0].fromFrameId = 'b';
    expect(spritePlaybackPositionAt(value, 'tag', 'a', false, -1, 0)).toEqual({ frameId: 'b', playDirection: 1, remainingMs: 200 });
    expect(spritePlaybackPositionAt(value, 'tag', 'a', false, -1, 650)).toEqual({ frameId: 'b', playDirection: 1, remainingMs: 50 });
    value.tags[0].direction = 'reverse';
    expect(spritePlaybackPositionAt(value, 'tag', 'a', false, 1, 0)).toEqual({ frameId: 'c', playDirection: -1, remainingMs: 300 });
  });

  it('applies untagged ping-pong and preserves a single-frame direction', () => {
    const value = sprite();
    expect(spritePlaybackPositionAt(value, undefined, 'a', true, 1, 650)).toEqual({ frameId: 'b', playDirection: -1, remainingMs: 150 });
    value.tags[0].fromFrameId = 'b'; value.tags[0].toFrameId = 'b'; value.tags[0].direction = 'ping-pong';
    expect(spritePlaybackPositionAt(value, 'tag', 'b', false, 1, 10_050)).toEqual({ frameId: 'b', playDirection: 1, remainingMs: 150 });
  });
});
