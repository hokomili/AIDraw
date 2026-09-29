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
  const onChange = vi.fn(async () => true); const props = { document, tileset, tile, tileCount: 16, onChange };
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
