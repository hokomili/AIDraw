import { pixelAnimationFrames, type PixelSprite } from '@aidraw/core';
import { animationAdvisoryDirection } from './animation-tag-timeline';

/** Resolve elapsed preview time in at most one authored loop, including bounces. */
export function spritePlaybackPositionAt(
  sprite: PixelSprite,
  tagId: string | undefined,
  frameId: string | undefined,
  pingPong: boolean,
  playDirection: 1 | -1,
  elapsedMs: number,
): { frameId: string; playDirection: 1 | -1; remainingMs: number } | undefined {
  const frames = pixelAnimationFrames(sprite, tagId);
  if (!frames.length) return;
  const direction = animationAdvisoryDirection(sprite.tags.find((tag) => tag.id === tagId)?.direction, pingPong);
  const sequence = direction === 'reverse' ? [...frames].reverse()
    : direction === 'ping-pong' && frames.length > 2 ? [...frames, ...frames.slice(1, -1).reverse()] : frames;
  let start = sequence.indexOf(frameId ?? frames[0]);
  const entering = start < 0;
  if (entering) { start = 0; playDirection = direction === 'reverse' ? -1 : 1; }
  else if (direction === 'ping-pong' && playDirection === -1 && start > 0 && start < frames.length - 1) start = sequence.length - start;
  const durations = sequence.map((id) => sprite.frames[id]?.durationMs ?? 100);
  const period = durations.reduce((total, duration) => total + duration, 0);
  const elapsed = Math.max(0, elapsedMs);
  let offset = (durations.slice(0, start).reduce((total, duration) => total + duration, 0) + elapsed) % period;
  for (let index = 0; index < sequence.length; index++) {
    if (offset < durations[index]) {
      const phase = direction !== 'ping-pong' || frames.length < 2 || elapsed < durations[start] ? playDirection
        : index === 0 || index >= frames.length ? -1 : 1;
      return { frameId: sequence[index], playDirection: phase, remainingMs: durations[index] - offset };
    }
    offset -= durations[index];
  }
}
