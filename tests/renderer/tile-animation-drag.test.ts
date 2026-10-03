import type { ReactElement } from 'react';
import { createPixelDocument, createPixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileAnimationEditor, TileAnimationFrameManager } from '../../src/renderer/components/TileAnimationEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useEffect: (setup: () => (() => void) | undefined) => {
    const index = hooks.cursor++; if (hooks.values[index]) return;
    hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup };
    if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  if (!value?.props) return [];
  return [value, ...descendants(value.props.children)];
}
function fixture() {
  const document = createPixelDocument('project'); const tileset = createPixelTileset('Tiles', document.activeAssetId, 16, 16, 4, 4);
  const animation = [{ tileId: 0, durationMs: 80 }, { tileId: 1, durationMs: 120 }, { tileId: 2, durationMs: 160 }];
  const tile = { id: 0, sourceX: 0, sourceY: 0, probability: 1, animation, collisions: [], properties: {} }; tileset.tiles[0] = tile;
  const onChange = vi.fn(async () => true); const props: Parameters<typeof TileAnimationEditor>[0] & { pending?: boolean } = { document, tileset, tile, tileCount: 16, onChange };
  const values = new Map<string, string>();
  const transfer = { effectAllowed: '', dropEffect: '', getData: (type: string) => values.get(type) ?? '', setData: (type: string, value: string) => values.set(type, value) };
  const event = () => ({ preventDefault: vi.fn(), dataTransfer: transfer });
  const render = () => {
    hooks.cursor = 0; const manager = TileAnimationEditor(props); const tree = TileAnimationFrameManager(manager.props); const elements = descendants(tree);
    return { change: manager.props.onChange, button: (label: string) => elements.find((entry) => entry.props['aria-label'] === label)!.props, error: elements.find((entry) => entry.props.role === 'alert')?.props.children, cards: elements.filter((entry) => entry.type === 'article').map((entry) => entry.props), handles: elements.filter((entry) => entry.type === 'button' && entry.props.draggable).map((entry) => entry.props) };
  };
  return { props, animation, onChange, values, event, render };
}

describe('tile-animation drag ownership', () => {
  it('ignores a foreign text drag instead of reordering an arbitrary numbered frame', () => {
    const f = fixture(); f.values.set('text/plain', '0'); const view = f.render(); const over = f.event(); const drop = f.event();
    view.cards[2].onDragOver(over); view.cards[2].onDrop(drop);
    expect(f.onChange).not.toHaveBeenCalled(); expect(over.preventDefault).not.toHaveBeenCalled(); expect(drop.preventDefault).not.toHaveBeenCalled();
  });

  it('uses the exact initiating frame before repaint, ignores payload tampering and consumes the drag once', () => {
    const f = fixture(); const view = f.render(); view.handles[1].onDragStart(f.event()); f.values.set('text/plain', '0');
    const over = f.event(); view.cards[2].onDragOver(over); expect(over.preventDefault).toHaveBeenCalledOnce();
    view.cards[2].onDrop(f.event()); view.cards[0].onDrop(f.event());
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith([f.animation[0], f.animation[2], f.animation[1]], 'Reorder animated tile frames');
    expect(f.animation.map((frame) => frame.tileId)).toEqual([0, 1, 2]);
  });

  it.each(['document', 'tileset'] as const)('refuses a drag after its %s revision changes', (kind) => {
    const f = fixture(); f.render().handles[0].onDragStart(f.event());
    if (kind === 'document') f.props.document = { ...f.props.document, revision: f.props.document.revision + 1 };
    else f.props.tileset = { ...f.props.tileset, revision: f.props.tileset.revision + 1 };
    f.render().cards[2].onDrop(f.event()); expect(f.onChange).not.toHaveBeenCalled();
  });

  it('retires drag cancellation and an unmounted tile editor, including its old callbacks', () => {
    const f = fixture(); const view = f.render(); view.handles[0].onDragStart(f.event()); view.handles[0].onDragEnd(); view.cards[2].onDrop(f.event()); expect(f.onChange).not.toHaveBeenCalled();
    view.handles[1].onDragStart(f.event()); hooks.cleanups.forEach((cleanup) => cleanup()); view.cards[2].onDrop(f.event()); expect(f.onChange).not.toHaveBeenCalled();
  });
});


function deferred() { let resolve!: (value: boolean) => void; const promise = new Promise<boolean>((yes) => { resolve = yes; }); return { promise, resolve }; }
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
describe('tile animation transaction ownership', () => {
  it('serializes add, delete, timing, ordering and drag while confirmation is pending', async () => {
    const f = fixture(); const pending = deferred(); f.onChange.mockImplementation(() => pending.promise); const view = f.render(); const add = view.button('Add animation frame for tile 0'); add.onClick(); add.onClick();
    view.button('Delete animation frame 1, tile 0').onClick({ currentTarget: { closest: () => null, ownerDocument: { activeElement: null } } }); view.button('Move animation frame 2 up').onClick({ currentTarget: { closest: () => null, ownerDocument: { activeElement: null } } }); view.button('Animation frame 1 duration in milliseconds').onCommit(250); view.handles[0].onDragStart(f.event()); view.cards[2].onDrop(f.event());
    expect(f.onChange).toHaveBeenCalledOnce(); const busy = f.render(); expect(busy.button('Add animation frame for tile 0').disabled).not.toBe(true); expect(busy.button('Add animation frame for tile 0')['aria-disabled']).toBe(true); expect(busy.button('Animation frame 1 duration in milliseconds').disabled).not.toBe(true); expect(busy.button('Animation frame 1 duration in milliseconds').pending).toBe(true);
    for (const index of [1, 2, 3]) { const handle = busy.button(`Drag animation frame ${index}`); expect(handle.disabled).not.toBe(true); expect(handle['aria-disabled']).toBe(true); expect(handle.draggable).toBe(false); }
    pending.resolve(false); await flush(); expect(f.render().error).toMatch(/not applied/i); expect(f.render().button('Add animation frame for tile 0')['aria-disabled']).toBe(false);
  });

  it('holds the same pending gate when a drag commits first', () => {
    const f = fixture(); const pending = deferred(); f.onChange.mockImplementation(() => pending.promise); const view = f.render(); view.handles[0].onDragStart(f.event()); view.cards[2].onDrop(f.event()); view.button('Add animation frame for tile 0').onClick(); expect(f.onChange).toHaveBeenCalledOnce();
  });

  it('retires old button and field callbacks when the document source changes', async () => {
    const f = fixture(); const old = f.render(); f.props.document = { ...f.props.document, revision: f.props.document.revision + 1 }; const current = f.render(); old.button('Add animation frame for tile 0').onClick(); await old.change(f.animation, 'Old edit'); expect(f.onChange).not.toHaveBeenCalled();
    await current.change([...f.animation, { tileId: 1, durationMs: 200 }], 'New edit'); expect(f.onChange).toHaveBeenCalledOnce();
  });

  it('contains uncertain confirmation and permits only an explicit retry', async () => {
    const f = fixture(); f.onChange.mockRejectedValue(new Error('Reply lost')); const view = f.render(); await expect(view.change(f.animation, 'Edit timing')).resolves.toBe(false); expect(f.render().error).toMatch(/could not be confirmed/i); expect(f.onChange).toHaveBeenCalledOnce();
    f.onChange.mockResolvedValue(true); await f.render().change(f.animation, 'Explicit retry'); expect(f.onChange).toHaveBeenCalledTimes(2); expect(f.render().error).toBeUndefined();
  });

  it('retires controls and late failure feedback after unmount', async () => {
    const f = fixture(); const pending = deferred(); f.onChange.mockImplementation(() => pending.promise); const view = f.render(); view.button('Add animation frame for tile 0').onClick(); hooks.cleanups.forEach((cleanup) => cleanup()); pending.resolve(false); await flush(); view.button('Add animation frame for tile 0').onClick(); expect(f.onChange).toHaveBeenCalledOnce(); expect(f.render().error).toBeUndefined();
  });
});


describe('tile animation incoming structural admission', () => {
  const buttonNode = () => ({ closest: () => null, ownerDocument: { activeElement: null } });
  it.each(['add', 'delete', 'move', 'duration', 'tile ID'] as const)('blocks an old %s callback after incoming pending commits', async (action) => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.render();
    if (action === 'add') old.button('Add animation frame for tile 0').onClick();
    else if (action === 'delete') old.button('Delete animation frame 1, tile 0').onClick({ currentTarget: buttonNode() });
    else if (action === 'move') old.button('Move animation frame 2 up').onClick({ currentTarget: buttonNode() });
    else old.button(action === 'duration' ? 'Animation frame 1 duration in milliseconds' : 'Animation frame 1 tile ID').onCommit(action === 'duration' ? 250 : 2);
    await flush(); expect(f.onChange).not.toHaveBeenCalled(); expect(f.render().error).toBeUndefined();
  });
  it('exposes incoming busy state without removing field or action keyboard stops', () => {
    const f = fixture(); f.props.pending = true; const view = f.render();
    for (const label of ['Add animation frame for tile 0', 'Delete animation frame 1, tile 0', 'Move animation frame 2 up']) { expect(view.button(label).disabled).not.toBe(true); expect(view.button(label)['aria-disabled']).toBe(true); }
    for (const label of ['Animation frame 1 tile ID', 'Animation frame 1 duration in milliseconds']) { expect(view.button(label).disabled).not.toBe(true); expect(view.button(label).pending).toBe(true); }
    for (const index of [1, 2, 3]) { const handle = view.button(`Drag animation frame ${index}`); expect(handle.disabled).not.toBe(true); expect(handle['aria-disabled']).toBe(true); expect(handle.draggable).toBe(false); const start = f.event(); handle.onDragStart(start); expect(start.preventDefault).toHaveBeenCalledOnce(); expect(f.values.size).toBe(0); }
  });
  it('retires an admitted drag through incoming pending and never revives it on release', async () => {
    const f = fixture(); const old = f.render(); old.handles[1].onDragStart(f.event()); f.props.pending = true; f.render(); old.cards[2].onDrop(f.event()); expect(f.onChange).not.toHaveBeenCalled();
    f.props.pending = false; const current = f.render(); old.cards[2].onDrop(f.event()); expect(f.onChange).not.toHaveBeenCalled();
    current.handles[1].onDragStart(f.event()); current.cards[2].onDrop(f.event()); await flush(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith([f.animation[0], f.animation[2], f.animation[1]], 'Reorder animated tile frames');
  });
  it('blocks a new drag from an old handle after incoming pending commits', () => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.render(); const start = f.event(); old.handles[1].onDragStart(start);
    expect(start.preventDefault).toHaveBeenCalledOnce(); expect(f.values.size).toBe(0); f.props.pending = false; f.render(); old.cards[2].onDrop(f.event()); expect(f.onChange).not.toHaveBeenCalled();
  });
  it('keeps its own confirmation pending through incoming lock and release, then permits explicit retry', async () => {
    const f = fixture(); const reply = deferred(); f.onChange.mockImplementationOnce(() => reply.promise); const old = f.render(); const first = old.change(f.animation, 'Edit timing');
    f.props.pending = true; f.render(); f.props.pending = false; f.render(); expect(await old.change(f.animation, 'Repeated timing')).toBe(false); expect(f.onChange).toHaveBeenCalledOnce();
    reply.resolve(false); await first; expect(f.render().error).toMatch(/not applied/i); await f.render().change(f.animation, 'Explicit retry'); expect(f.onChange).toHaveBeenCalledTimes(2); expect(f.render().error).toBeUndefined();
  });
  it('keeps retired source callbacks unavailable after incoming release', async () => {
    const f = fixture(); const old = f.render(); f.props.pending = true; f.props.document = { ...f.props.document, revision: f.props.document.revision + 1 }; f.render(); f.props.pending = false; const current = f.render();
    expect(await old.change(f.animation, 'Old edit')).toBe(false); expect(f.onChange).not.toHaveBeenCalled(); expect(await current.change(f.animation, 'Fresh edit')).toBe(true); expect(f.onChange).toHaveBeenCalledExactlyOnceWith(f.animation, 'Fresh edit');
  });
});

describe('tile-animation drag cleanup owner', () => {
  it.each(['drag end', 'drag leave', 'refused drop'] as const)('retires saved %s cleanup after the animation projection refreshes', async cleanup => {
    const f = fixture(), old = f.render(); old.handles[0].onDragStart(f.event());
    const tile = { ...f.props.tile, animation: f.props.tile.animation.map(frame => ({ ...frame })) }; f.props.tile = tile; f.props.tileset = { ...f.props.tileset, tiles: { ...f.props.tileset.tiles, [tile.id]: tile } };
    const current = f.render(); current.handles[0].onDragEnd(); current.handles[1].onDragStart(f.event()); current.cards[2].onDragOver(f.event());
    expect(f.render().cards[2].className).toContain('is-drop-target'); const source = JSON.stringify(f.props), indexed = JSON.stringify(f.animation), payload = f.values.get('text/plain'); const retiredDrop = f.event();
    if (cleanup === 'drag end') old.handles[0].onDragEnd(); else if (cleanup === 'drag leave') old.cards[2].onDragLeave(); else old.cards[2].onDrop(retiredDrop);
    const after = f.render(); expect(after.cards[2].className).toContain('is-drop-target'); expect(f.onChange).not.toHaveBeenCalled(); expect(JSON.stringify(f.props)).toBe(source); expect(JSON.stringify(f.animation)).toBe(indexed); expect(f.values.get('text/plain')).toBe(payload); expect(retiredDrop.preventDefault).not.toHaveBeenCalled();
    after.cards[2].onDrop(f.event()); await flush(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith([f.animation[0], f.animation[2], f.animation[1]], 'Reorder animated tile frames'); expect(f.render().cards[2].className).not.toContain('is-drop-target');
  });
  it.each(['drag end', 'drag leave', 'drop'] as const)('keeps current %s cleanup available', async cleanup => {
    const f = fixture(), view = f.render(); view.handles[1].onDragStart(f.event()); view.cards[2].onDragOver(f.event()); expect(f.render().cards[2].className).toContain('is-drop-target');
    const current = f.render(); if (cleanup === 'drag end') current.handles[1].onDragEnd(); else if (cleanup === 'drag leave') current.cards[2].onDragLeave(); else current.cards[2].onDrop(f.event()); await flush();
    expect(f.render().cards[2].className).not.toContain('is-drop-target');
    if (cleanup === 'drag end') { f.render().cards[2].onDrop(f.event()); expect(f.onChange).not.toHaveBeenCalled(); }
    else if (cleanup === 'drag leave') { expect(f.onChange).not.toHaveBeenCalled(); f.render().cards[2].onDrop(f.event()); await flush(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith([f.animation[0], f.animation[2], f.animation[1]], 'Reorder animated tile frames'); }
    else expect(f.onChange).toHaveBeenCalledExactlyOnceWith([f.animation[0], f.animation[2], f.animation[1]], 'Reorder animated tile frames');
    expect(f.animation.map(frame => frame.tileId)).toEqual([0, 1, 2]);
  });
});
