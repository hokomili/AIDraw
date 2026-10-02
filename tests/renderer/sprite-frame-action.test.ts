import { describe, expect, it, vi } from 'vitest';
import { createSpriteFrameActionGuard } from '../../src/renderer/sprite-frame-action';

function pendingCommit(accept: () => boolean, select: () => void) {
  let resolve!: (committed: boolean) => void;
  const result = new Promise<boolean>((complete) => { resolve = complete; });
  const completed = result.then((committed) => { if (committed && accept()) select(); return committed; });
  return { resolve, completed };
}

describe('sprite frame action completion authority', () => {
  it('follows a successful current edit once, while a refused edit leaves selection alone', async () => {
    const guard = createSpriteFrameActionGuard(() => true); guard.attach();
    const select = vi.fn(); const accept = guard.begin(); const first = pendingCommit(accept, select);
    first.resolve(true); expect(await first.completed).toBe(true); expect(select).toHaveBeenCalledOnce();
    expect(accept()).toBe(false);
    const refused = pendingCommit(guard.begin(), select); refused.resolve(false); expect(await refused.completed).toBe(false);
    expect(select).toHaveBeenCalledOnce();
  });

  it('retains a newer manual choice even when the preceding transaction later commits', async () => {
    const guard = createSpriteFrameActionGuard(() => true); guard.attach();
    let selection = 'frame-a';
    const oldEdit = pendingCommit(guard.begin(), () => { selection = 'new-frame'; });
    guard.supersede(); selection = 'frame-c';
    oldEdit.resolve(true); expect(await oldEdit.completed).toBe(true);
    expect(selection).toBe('frame-c');
  });

  it('lets only the newest action choose a frame when completion replies arrive out of order', async () => {
    const guard = createSpriteFrameActionGuard(() => true); guard.attach();
    const selected: string[] = [];
    const first = pendingCommit(guard.begin(), () => selected.push('first'));
    const second = pendingCommit(guard.begin(), () => selected.push('second'));
    second.resolve(true); await second.completed; first.resolve(true); await first.completed;
    expect(selected).toEqual(['second']);
  });

  it('refuses a changed live scope before a renderer lifecycle callback has arrived', async () => {
    let currentScope = true;
    const guard = createSpriteFrameActionGuard(() => currentScope); guard.attach();
    const select = vi.fn(); const accept = guard.begin(); const result = pendingCommit(accept, select);
    currentScope = false; result.resolve(true); await result.completed;
    currentScope = true;
    expect(select).not.toHaveBeenCalled(); expect(accept()).toBe(false);
  });

  it('does not revive pending work after leaving and returning to the same scope', async () => {
    const guard = createSpriteFrameActionGuard(() => true); guard.attach();
    const select = vi.fn(); const old = pendingCommit(guard.begin(), select);
    guard.detach(); guard.attach(); old.resolve(true); await old.completed;
    expect(select).not.toHaveBeenCalled(); expect(guard.begin()()).toBe(true);
  });

  it('rejects completions after unmount and before attachment', () => {
    const guard = createSpriteFrameActionGuard(() => true);
    expect(guard.begin()()).toBe(false);
    guard.attach(); const accept = guard.begin(); guard.detach();
    expect(accept()).toBe(false);
  });
});


describe('sprite frame publication focus authority', () => {
  it.each(['manual selection', 'later edit', 'detach', 'new visit'])('retires delayed focus after %s', async (change) => {
    const guard = createSpriteFrameActionGuard(() => true); guard.attach();
    const accepted = guard.begin(); expect(accepted()).toBe(true); expect(accepted()).toBe(false);
    const owns = guard.captureCurrentAction(); const focus = vi.fn();
    await Promise.resolve().then(() => { if (owns()) focus(); }); expect(focus).toHaveBeenCalledOnce();
    const publication = Promise.resolve().then(() => { if (owns()) focus(); });
    if (change === 'manual selection') guard.supersede();
    else if (change === 'later edit') guard.begin();
    else if (change === 'detach') guard.detach();
    else guard.attach();
    await publication; expect(focus).toHaveBeenCalledOnce();
  });
});
