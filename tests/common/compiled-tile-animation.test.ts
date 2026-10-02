import { describe, expect, it } from 'vitest';
import { compileTileAnimation, tileAnimationFrameAt } from '../../src/common/tile-animation';

const animation = () => [{ tileId: 3, durationMs: 80 }, { tileId: 7, durationMs: 120 }];

describe('compiled tile animation sampling', () => {
  it.each([
    [0, 3, 0, 80], [79, 3, 0, 1], [80, 7, 1, 120], [199, 7, 1, 1],
    [200, 3, 0, 80], [201, 3, 0, 79], [1000, 3, 0, 80], [Number.MAX_SAFE_INTEGER, 7, 1, 9],
  ])('samples exact boundary/loop time %d', (time, tileId, frameIndex, remainingMs) => {
    expect(compileTileAnimation(animation())(time)).toEqual({ tileId, frameIndex, remainingMs });
  });

  it('keeps periods above safe Number range exact', () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const sample = compileTileAnimation([{ tileId: 3, durationMs: maximum }, { tileId: 7, durationMs: maximum }]);
    expect(sample(maximum - 1)).toEqual({ tileId: 3, frameIndex: 0, remainingMs: 1 });
    expect(sample(maximum)).toEqual({ tileId: 7, frameIndex: 1, remainingMs: maximum });
    expect(compileTileAnimation([{ tileId: 3, durationMs: maximum - 10 }, { tileId: 7, durationMs: 20 }])(maximum)).toEqual({ tileId: 7, frameIndex: 1, remainingMs: 10 });
  });

  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid tile ID %s while compiling', (tileId) => {
    expect(() => compileTileAnimation([{ tileId, durationMs: 20 }])).toThrow(/tile IDs/);
  });
  it.each([0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid duration %s while compiling', (durationMs) => {
    expect(() => compileTileAnimation([{ tileId: 3, durationMs }])).toThrow(/durations/);
  });
  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])('rejects invalid time %s even for an empty snapshot', (time) => {
    expect(() => compileTileAnimation([])(time)).toThrow(/time/);
  });
  it('samples an empty snapshot without a frame', () => {
    expect(compileTileAnimation([])(0)).toBeUndefined();
  });
  it('owns its input snapshot while the existing live sampler reads later edits', () => {
    const source = animation(), sample = compileTileAnimation(source);
    source[0].tileId = 99; source[0].durationMs = 1000; source.push({ tileId: 10, durationMs: 30 });
    expect(sample(80)).toEqual({ tileId: 7, frameIndex: 1, remainingMs: 120 });
    expect(tileAnimationFrameAt(source, 80)).toEqual({ tileId: 99, frameIndex: 0, remainingMs: 920 });
  });
  it('keeps returned sample edits out of later samples', () => {
    const sample = compileTileAnimation(animation()), first = sample(0)!; first.tileId = 99;
    expect(sample(0)).toEqual({ tileId: 3, frameIndex: 0, remainingMs: 80 });
  });
});
