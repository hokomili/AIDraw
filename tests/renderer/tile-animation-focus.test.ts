import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileAnimationFrameManager } from '../../src/renderer/components/TileAnimationEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (value: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = value; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.every((value: unknown, i: number) => value === deps[i])) return;
    hooks.values[index] = { deps };
    hooks.effects.push(() => { const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); });
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups = []; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
function fixture() {
  const dom = { activeElement: {} as unknown, foreground: true, hasFocus: () => dom.foreground }; const onChange = vi.fn();
  const props: Parameters<typeof TileAnimationFrameManager>[0] = { tileId: 0, animation: [0, 1, 2, 3].map((tileId) => ({ tileId, durationMs: 100 })), tileCount: 4, preview: null, pending: false,
    canDropFrame: () => false, onDropFrame: vi.fn(), onDraggedFrameIndexChange: vi.fn(), onDropFrameIndexChange: vi.fn(), onChange };
  const node = () => { const value = { isConnected: true, disabled: false, focus: vi.fn(() => { dom.activeElement = value; }), scrollIntoView: vi.fn(), ownerDocument: dom }; return value; };
  const cards = props.animation.map(() => {
    const up = { ...node(), closest: () => list }; const down = { ...node(), closest: () => list };
    up.focus = vi.fn(() => { dom.activeElement = up; }); down.focus = vi.fn(() => { dom.activeElement = down; });
    return { ...node(), up, down, querySelector: (selector: string) => selector.includes('"up"') ? up : down };
  });
  const list = { isConnected: true, querySelectorAll: () => cards };
  for (const card of cards) card.focus = vi.fn(() => { dom.activeElement = card; });
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const render = () => {
    hooks.cursor = 0; const elements = descendants(TileAnimationFrameManager(props)); const articles = elements.filter((entry) => entry.type === 'article');
    const controls = articles.map((entry, index) => {
      const buttons = descendants(entry).filter((button) => button.props['data-frame-move']);
      const up = buttons.find((button) => button.props['data-frame-move'] === 'up')!.props; const down = buttons.find((button) => button.props['data-frame-move'] === 'down')!.props;
      cards[index].up.disabled = up.disabled; cards[index].down.disabled = down.disabled; return { up, down, card: entry.props };
    }); flush(); return controls;
  };
  onChange.mockImplementation((animation) => { props.animation = animation; return true; });
  const click = async (index: number, direction: 'up' | 'down') => { const view = render(); const button = cards[index][direction]; dom.activeElement = button; view[index][direction].onClick({ currentTarget: button }); await settle(); render(); };
  return { props, dom, cards, list, onChange, render, click };
}

describe('confirmed tile-frame reorder focus', () => {
  for (const direction of ['up', 'down'] as const) it.each(['render first', 'reply first'] as const)(`retires pending ${direction} focus after a deliberate blur round trip with %s`, async order => {
    const f = fixture(); const index = direction === 'up' ? 2 : 1; const targetIndex = direction === 'up' ? 1 : 2; const before = [...f.props.animation]; const after = [before[0], before[2], before[1], before[3]]; let resolve!: (applied: boolean) => void; f.onChange.mockImplementation(() => new Promise<boolean>(done => { resolve = done; }));
    await f.click(index, direction); f.props.pending = true; const pending = f.render(); const source = f.cards[index][direction]; f.dom.activeElement = {}; pending[index][direction].onBlur({ currentTarget: source }); f.dom.activeElement = source;
    if (order === 'render first') { f.props.animation = after; f.render(); } resolve(true); await settle(); f.props.animation = after; f.props.pending = false; f.render(); expect(f.onChange).toHaveBeenCalledExactlyOnceWith(after, 'Reorder animated tile frames'); expect(f.cards[targetIndex][direction].focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(source);
  });

  it.each(['up', 'down'] as const)('follows a moved frame through its %s action', async (direction) => {
    const f = fixture(); await f.click(direction === 'up' ? 2 : 1, direction); const target = f.cards[direction === 'up' ? 1 : 2][direction];
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(target.scrollIntoView).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(target);
    f.render(); expect(target.focus).toHaveBeenCalledOnce();
  });
  it('moves the same frame repeatedly and ends on its card without focusing the opposite action', async () => {
    const f = fixture(); await f.click(0, 'down'); expect(f.props.animation.map((frame) => frame.tileId)).toEqual([1, 0, 2, 3]);
    const view = f.render(); expect(f.dom.activeElement).toBe(f.cards[1].down); view[1].down.onClick({ currentTarget: f.cards[1].down }); await settle(); f.render();
    expect(f.props.animation.map((frame) => frame.tileId)).toEqual([1, 2, 0, 3]); expect(f.dom.activeElement).toBe(f.cards[2].down);
    await f.click(2, 'down'); expect(f.props.animation.map((frame) => frame.tileId)).toEqual([1, 2, 3, 0]); expect(f.dom.activeElement).toBe(f.cards[3]); expect(f.cards[3].up.focus).not.toHaveBeenCalled();
  });
  it('keeps a pending move control focusable, refuses repeated pending input and waits for confirmation', async () => {
    const f = fixture(); let resolve!: (applied: boolean) => void; f.onChange.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; }));
    await f.click(1, 'down'); f.props.pending = true; const view = f.render(); expect(view[1].down.disabled).toBe(false); expect(view[1].down['aria-disabled']).toBe(true);
    view[1].down.onClick({ currentTarget: f.cards[1].down }); expect(f.onChange).toHaveBeenCalledOnce(); expect(f.cards[2].down.focus).not.toHaveBeenCalled();
    f.props.animation = [f.props.animation[0], f.props.animation[2], f.props.animation[1], f.props.animation[3]]; f.props.pending = false; resolve(true); await settle(); f.render(); expect(f.dom.activeElement).toBe(f.cards[2].down);
  });
  it('waits for the matching committed order when the reply precedes the render', async () => {
    const f = fixture(); f.onChange.mockReturnValue(true); const before = [...f.props.animation]; await f.click(1, 'down'); expect(f.cards[2].down.focus).not.toHaveBeenCalled();
    f.props.animation = [before[0], before[2], before[1], before[3]]; f.render(); expect(f.cards[2].down.focus).toHaveBeenCalledOnce();
  });
  it.each(['refused', 'other focus', 'unmounted', 'detached list', 'different order'])('does not follow a %s completion', async (condition) => {
    const f = fixture(); const before = [...f.props.animation]; let resolve!: (value: boolean) => void;
    f.onChange.mockImplementation(() => new Promise<boolean>((done) => { resolve = done; })); await f.click(1, 'down');
    f.props.animation = [before[0], before[2], before[1], before[3]];
    if (condition === 'other focus') f.dom.activeElement = {};
    if (condition === 'unmounted') hooks.cleanups.forEach((cleanup) => cleanup());
    if (condition === 'detached list') f.list.isConnected = false;
    if (condition === 'different order') f.props.animation = [...before].reverse();
    resolve(condition !== 'refused'); await settle(); f.render(); expect(f.cards[2].down.focus).not.toHaveBeenCalled();
    if (condition === 'different order') { f.props.animation = [before[0], before[2], before[1], before[3]]; f.render(); expect(f.cards[2].down.focus).not.toHaveBeenCalled(); }
  });
});

describe('tile-frame reorder foreground ownership', () => {
  for (const direction of ['up', 'down'] as const) it.each(['render first', 'reply first'] as const)(`retires background ${direction} completion with %s`, async order => {
    const f = fixture(), from = direction === 'up' ? 2 : 1, to = direction === 'up' ? 1 : 2, before = [...f.props.animation], after = [before[0], before[2], before[1], before[3]]; let reply!: (value: boolean) => void;
    f.onChange.mockImplementation(() => new Promise<boolean>(resolve => { reply = resolve; })); await f.click(from, direction); const source = f.cards[from][direction]; f.dom.foreground = false;
    if (order === 'render first') { f.props.animation = after; f.render(); } reply(true); await settle(); f.props.animation = after; f.render();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith(after, 'Reorder animated tile frames'); expect(f.props.animation).toEqual(after); expect(f.cards[to][direction].focus).not.toHaveBeenCalled(); expect(f.cards[to][direction].scrollIntoView).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(source);
    f.dom.foreground = true; f.props.pending = true; f.render(); f.props.pending = false; f.render(); expect(f.cards[to][direction].focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(source);
  });
  it.each(['up', 'down'] as const)('retires %s focus when the matching order arrives in background after a foreground reply', async direction => {
    const f = fixture(), from = direction === 'up' ? 2 : 1, to = direction === 'up' ? 1 : 2, before = [...f.props.animation], after = [before[0], before[2], before[1], before[3]];
    f.onChange.mockReturnValue(true); await f.click(from, direction); const source = f.cards[from][direction]; expect(f.cards[to][direction].focus).not.toHaveBeenCalled();
    f.dom.foreground = false; f.props.animation = after; f.render(); expect(f.cards[to][direction].focus).not.toHaveBeenCalled(); expect(f.cards[to][direction].scrollIntoView).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(source);
    f.dom.foreground = true; f.props.pending = true; f.render(); f.props.pending = false; f.render(); expect(f.cards[to][direction].focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(source);
  });
  for (const direction of ['up', 'down'] as const) it.each(['render first', 'reply first'] as const)(`keeps foreground ${direction} completion available with %s`, async order => {
    const f = fixture(), from = direction === 'up' ? 2 : 1, to = direction === 'up' ? 1 : 2, before = [...f.props.animation], after = [before[0], before[2], before[1], before[3]]; let reply!: (value: boolean) => void;
    f.onChange.mockImplementation(() => new Promise<boolean>(resolve => { reply = resolve; })); await f.click(from, direction);
    if (order === 'render first') { f.props.animation = after; f.render(); } reply(true); await settle(); f.props.animation = after; f.render();
    expect(f.onChange).toHaveBeenCalledExactlyOnceWith(after, 'Reorder animated tile frames'); expect(f.props.animation).toEqual(after); expect(f.cards[to][direction].focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.cards[to][direction].scrollIntoView).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.cards[to][direction]);
  });
});
