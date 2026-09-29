import { describe, expect, it, vi } from 'vitest';
import { createThumbnailRenderQueue } from '../../src/renderer/thumbnail-render-queue';

function fixture() {
  let next = 0; const frames = new Map<number, () => void>(); const cancel = vi.fn((id: number) => { frames.delete(id); });
  const queue = createThumbnailRenderQueue((callback) => { frames.set(++next, callback); return next; }, cancel);
  const tick = () => { const entry = frames.entries().next().value!; frames.delete(entry[0]); entry[1](); };
  return { queue, frames, cancel, tick };
}
describe('bounded thumbnail paint scheduling', () => {
  it('paints only one canvas per animation frame in authored queue order', () => {
    const f = fixture(); const calls: number[] = []; for (let i = 0; i < 100; i++) f.queue.enqueue({}, () => calls.push(i));
    expect(f.frames.size).toBe(1); f.tick(); expect(calls).toEqual([0]); expect(f.frames.size).toBe(1); f.tick(); expect(calls).toEqual([0, 1]);
    for (let i = 2; i < 100; i++) f.tick(); expect(calls).toHaveLength(100); expect(f.frames.size).toBe(0);
  });
  it('replaces a queued source while old cancellation cannot remove the newer job', () => {
    const f = fixture(); const key = {}; const old = vi.fn(); const current = vi.fn(); const cancelOld = f.queue.enqueue(key, old); f.queue.enqueue(key, current); cancelOld(); f.tick(); expect(old).not.toHaveBeenCalled(); expect(current).toHaveBeenCalledOnce(); expect(f.frames.size).toBe(0);
  });
  it('retires offscreen and unmounted work and cancels an empty animation frame', () => {
    const f = fixture(); const hidden = vi.fn(); const visible = vi.fn(); const cancelHidden = f.queue.enqueue({}, hidden); const cancelVisible = f.queue.enqueue({}, visible); cancelHidden(); f.tick(); expect(hidden).not.toHaveBeenCalled(); expect(visible).toHaveBeenCalledOnce(); cancelVisible();
    const cancel = f.queue.enqueue({}, hidden); cancel(); expect(f.frames.size).toBe(0); expect(f.cancel).toHaveBeenCalledOnce();
  });
  it('keeps later canvases scheduled if one draw fails', () => {
    const f = fixture(); const next = vi.fn(); f.queue.enqueue({}, () => { throw new Error('canvas failed'); }); f.queue.enqueue({}, next); expect(() => f.tick()).toThrow('canvas failed'); expect(f.frames.size).toBe(1); f.tick(); expect(next).toHaveBeenCalledOnce();
  });
});
