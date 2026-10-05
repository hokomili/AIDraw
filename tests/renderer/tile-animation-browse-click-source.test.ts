import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TileAnimationFrameManager } from '../../src/renderer/components/TileAnimationEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous?.length === deps.length && previous.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; hooks.values[index] = deps; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); });
function elements(value: any): ReactElement<any>[] { return Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : []; }

function fixture(start: number) {
  const animation = Array.from({ length: 130 }, (_, index) => ({ tileId: index % 3, durationMs: 100 + index }));
  const props: Parameters<typeof TileAnimationFrameManager>[0] = { tileId: 300, animation, tileCount: 301, preview: null, canDropFrame: () => false, canNavigate: () => true, onChange: vi.fn(), onDropFrame: vi.fn(), onDraggedFrameIndexChange: vi.fn(), onDropFrameIndexChange: vi.fn() };
  const before = structuredClone(animation), body = {}, dom = { body, activeElement: body as unknown, hasFocus: () => true };
  let sources: any[] = [];
  const list = { isConnected: true, ownerDocument: dom, querySelectorAll: () => sources }, browse = { isConnected: true, ownerDocument: dom };
  const render = () => {
    hooks.cursor = 0; const all = elements(TileAnimationFrameManager(props)), cards = all.filter(element => element.type === 'article');
    sources = cards.map(card => {
      const source: any = { isConnected: true, ownerDocument: dom, dataset: { frameIndex: String(card.props['data-frame-index']) }, scrollIntoView: vi.fn() };
      source.focus = vi.fn(() => { dom.activeElement = source; }); return source;
    });
    all.find(element => element.props.className === 'tile-animation-frame-list')!.props.ref.current = list;
    const entry = all.find(element => element.props['aria-label'] === 'Browse animation frames for tile 300')!.props;
    entry.ref.current = browse; hooks.effects.splice(0).forEach(effect => effect());
    return { entry, cards, button: (name: string) => all.find(element => element.props['aria-label'] === name)!.props };
  };
  let view = render();
  if (start) { view.button(start === 64 ? 'Next tile animation page' : 'Last tile animation page').onClick(); view = render(); }
  dom.activeElement = browse;
  return { props, before, dom, browse, view, sources };
}

describe('tile animation Browse frames click ownership', () => {
  it.each([0, 64, 128])('keeps an already-handled click on page %s with its current owner', start => {
    const f = fixture(start), event = { currentTarget: f.browse, target: f.browse, defaultPrevented: true, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    expect(f.view.cards[0].props['data-frame-index']).toBe(start);
    f.view.entry.onClick(event);
    expect(f.dom.activeElement).toBe(f.browse);
    expect(f.sources.every(source => source.focus.mock.calls.length === 0 && source.scrollIntoView.mock.calls.length === 0)).toBe(true);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(f.props.animation).toEqual(f.before);
    for (const callback of [f.props.onChange, f.props.onDropFrame, f.props.onDraggedFrameIndexChange, f.props.onDropFrameIndexChange]) expect(callback).not.toHaveBeenCalled();
  });
});
