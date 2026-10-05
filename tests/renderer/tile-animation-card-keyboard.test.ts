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
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const guide = 'Browse frames focuses the first frame on this page. Up/Down and Home/End browse frames; Page Up/Down change pages. Tab reaches their controls.';
function fixture(count = 7) {
  const props: Parameters<typeof TileAnimationFrameManager>[0] = { tileId: 300, animation: Array.from({ length: count }, (_, index) => ({ tileId: index % 3, durationMs: 100 + index })), tileCount: 301, preview: null, canDropFrame: () => false, canNavigate: () => true, onChange: vi.fn(), onDropFrame: vi.fn(), onDraggedFrameIndexChange: vi.fn(), onDropFrameIndexChange: vi.fn() };
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) };
  const sources = new Map<number, any>(); let native: any[] = [];
  const list: any = { isConnected: true, ownerDocument: dom, querySelectorAll: () => native };
  const browse: any = { isConnected: true, ownerDocument: dom };
  const render = () => {
    hooks.cursor = 0; const tree = TileAnimationFrameManager(props), all = elements(tree), cards = all.filter(element => element.type === 'article');
    const visible = cards.map(card => Number(card.key));
    for (const [index, source] of sources) if (!visible.includes(index)) { source.isConnected = false; if (dom.activeElement === source) dom.activeElement = body; }
    native = cards.map(card => {
      const index = Number(card.key); let source = sources.get(index);
      if (!source) { source = { isConnected: true, dataset: {}, ownerDocument: dom, scrollIntoView: vi.fn() }; source.focus = vi.fn(() => { dom.activeElement = source; }); sources.set(index, source); }
      source.isConnected = true; source.dataset.frameIndex = card.props['data-frame-index'] === undefined ? undefined : String(card.props['data-frame-index']); return source;
    });
    const frameList = all.find(element => element.props.className === 'tile-animation-frame-list')!;
    if (frameList.props.ref) frameList.props.ref.current = list;
    const entry = all.find(element => element.props['aria-label'] === 'Browse animation frames for tile 300');
    if (entry?.props.ref) entry.props.ref.current = browse;
    hooks.effects.splice(0).forEach(effect => effect());
    return { all, cards, list: frameList.props, entry: entry?.props, button: (name: string) => all.find(element => element.props['aria-label'] === name)?.props };
  };
  const first = render();
  const focus = (index: number) => { dom.activeElement = sources.get(index); sources.forEach(source => { source.focus.mockClear(); source.scrollIntoView.mockClear(); }); };
  const key = (index: number, name: string, options: any = {}) => { const source = sources.get(index); return { currentTarget: source, target: source, key: name, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...options }; };
  const page = (start: number) => { if (start) { first.button(start === 64 ? 'Next tile animation page' : 'Last tile animation page')!.onClick(); return render(); } return first; };
  const idle = (before: typeof props.animation) => { expect(props.animation).toEqual(before); expect(props.onChange).not.toHaveBeenCalled(); expect(props.onDropFrame).not.toHaveBeenCalled(); expect(props.onDraggedFrameIndexChange).not.toHaveBeenCalled(); expect(props.onDropFrameIndexChange).not.toHaveBeenCalled(); };
  return { props, dom, body, sources, list, browse, first, render, focus, key, page, idle };
}

describe('tile animation card keyboard browsing', () => {
  it.each([0, 1, 130])('names the focus entry and current-page guide for %s frames while preserving native controls', count => { const f = fixture(count), view = f.first; expect(view.entry).toBeDefined(); expect(view.entry?.children).toBe('Browse frames'); expect(view.entry?.['aria-disabled']).toBe(count === 0 ? true : undefined); expect(view.list['aria-description']).toBe(guide); expect(view.all.find(element => element.props.className === 'tile-animation-keyboard-note')?.props.children).toBe(guide); expect(view.cards.map(card => card.props['data-frame-index'])).toEqual(view.cards.map(card => Number(card.key))); expect(view.cards.every(card => card.props.tabIndex === -1)).toBe(true); expect(view.all.filter(element => element.type === 'button' || typeof element.props.onCommit === 'function').every(element => element.props.tabIndex !== -1)).toBe(true); f.idle(structuredClone(f.props.animation)); });
  it.each([0, 64, 128])('enters exact first frame %s on its current page without editing', start => { const f = fixture(130), view = f.page(start), before = structuredClone(f.props.animation); f.dom.activeElement = f.browse; view.entry?.onClick?.({ currentTarget: f.browse }); expect(f.sources.get(start).focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.sources.get(start).scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); expect(f.dom.activeElement).toBe(f.sources.get(start)); expect(view.cards[0].key).toBe(String(start)); f.idle(before); });
  const destinations = [
    [0, 'ArrowUp', 6], [0, 'ArrowDown', 1], [0, 'Home', 0], [0, 'End', 6],
    [1, 'ArrowUp', 0], [1, 'ArrowDown', 2], [1, 'Home', 0], [1, 'End', 6],
    [2, 'ArrowUp', 1], [2, 'ArrowDown', 3], [2, 'Home', 0], [2, 'End', 6],
    [3, 'ArrowUp', 2], [3, 'ArrowDown', 4], [3, 'Home', 0], [3, 'End', 6],
    [4, 'ArrowUp', 3], [4, 'ArrowDown', 5], [4, 'Home', 0], [4, 'End', 6],
    [5, 'ArrowUp', 4], [5, 'ArrowDown', 6], [5, 'Home', 0], [5, 'End', 6],
    [6, 'ArrowUp', 5], [6, 'ArrowDown', 0], [6, 'Home', 0], [6, 'End', 6],
  ] as const;
  it.each(destinations)('browses frame %s with %s to exact frame %s without editing', (from, name, to) => { const f = fixture(), before = structuredClone(f.props.animation); f.focus(from); const event = f.key(from, name); f.first.cards[from].props.onKeyDown?.(event); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources.get(to)); expect(f.sources.get(to).focus.mock.calls).toEqual(to === from ? [] : [[{ preventScroll: true }]]); expect(f.sources.get(to).scrollIntoView.mock.calls).toEqual(to === from ? [] : [[{ block: 'nearest', inline: 'nearest' }]]); expect([...f.sources.entries()].filter(([index]) => index !== to).every(([, source]) => source.focus.mock.calls.length === 0)).toBe(true); f.idle(before); });
  const pages = [
    [64, 'ArrowUp', 127], [64, 'ArrowDown', 65], [64, 'Home', 64], [64, 'End', 127],
    [128, 'ArrowUp', 129], [128, 'ArrowDown', 129], [128, 'Home', 128], [128, 'End', 129],
  ] as const;
  it.each(pages)('keeps page %s %s browsing within that page at exact frame %s', (start, name, to) => { const f = fixture(130), view = f.page(start), before = structuredClone(f.props.animation); f.focus(start); const event = f.key(start, name); view.cards[0].props.onKeyDown?.(event); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources.get(to)); expect(f.render().cards[0].key).toBe(String(start)); f.idle(before); });
  it.each(['ArrowLeft', 'ArrowRight', 'Tab', 'Enter', ' ', '?'])('leaves %s with its established owner', name => { const f = fixture(); f.focus(2); const event = f.key(2, name); f.first.cards[2].props.onKeyDown?.(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); f.idle(structuredClone(f.props.animation)); });
  it.each(['shift', 'alt', 'ctrl', 'meta', 'composing', 'handled'])('refuses %s frame navigation', mode => { const f = fixture(); f.focus(2); const options = mode === 'composing' ? { nativeEvent: { isComposing: true } } : mode === 'handled' ? { defaultPrevented: true } : { [mode + 'Key']: true }; const event = f.key(2, 'ArrowDown', options); f.first.cards[2].props.onKeyDown?.(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.sources.get(3).focus).not.toHaveBeenCalled(); f.idle(structuredClone(f.props.animation)); });
  it.each(['input', 'select', 'button'])('leaves a nested %s key delivery alone', tag => { const f = fixture(); f.focus(2); const event = f.key(2, 'ArrowDown', { target: { tagName: tag.toUpperCase() } }); f.first.cards[2].props.onKeyDown?.(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.sources.get(3).focus).not.toHaveBeenCalled(); f.idle(structuredClone(f.props.animation)); });
  it.each(['detached card', 'foreign clone', 'wrong index', 'detached list', 'foreign list document', 'not active', 'background'])('refuses an unowned source: %s', mode => { const f = fixture(); f.focus(2); const source = f.sources.get(2); let event = f.key(2, 'ArrowDown'); if (mode === 'detached card') source.isConnected = false; if (mode === 'foreign clone') { const clone = { ...source }; event = f.key(2, 'ArrowDown', { currentTarget: clone, target: clone }); f.dom.activeElement = clone; } if (mode === 'wrong index') source.dataset.frameIndex = '999'; if (mode === 'detached list') f.list.isConnected = false; if (mode === 'foreign list document') f.list.ownerDocument = {}; if (mode === 'not active') f.dom.activeElement = {}; if (mode === 'background') f.dom.hasFocus.mockReturnValue(false); f.first.cards[2].props.onKeyDown?.(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.sources.get(3).focus).not.toHaveBeenCalled(); f.idle(structuredClone(f.props.animation)); });
  it.each(['detached', 'wrong index', 'foreign document'])('refuses a %s navigation destination before consumption', mode => { const f = fixture(); f.focus(2); const target = f.sources.get(3); if (mode === 'detached') target.isConnected = false; if (mode === 'wrong index') target.dataset.frameIndex = '999'; if (mode === 'foreign document') target.ownerDocument = {}; const event = f.key(2, 'ArrowDown'); f.first.cards[2].props.onKeyDown?.(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(target.focus).not.toHaveBeenCalled(); f.idle(structuredClone(f.props.animation)); });
  it.each(['animation refresh', 'page refresh', 'unmount'])('retires retained frame navigation after %s', mode => { const f = fixture(130), original = f.first; f.focus(2); const event = f.key(2, 'ArrowDown'); if (mode === 'animation refresh') { f.props.animation = [...f.props.animation]; f.render(); } if (mode === 'page refresh') f.page(64); if (mode === 'unmount') hooks.cleanups.forEach(cleanup => cleanup()); original.cards[2].props.onKeyDown?.(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.sources.get(3).focus).not.toHaveBeenCalled(); f.idle(structuredClone(f.props.animation)); });
  it.each(['empty', 'unregistered', 'detached button', 'detached list', 'inactive button', 'background'])('refuses an unavailable Browse frames delivery: %s', mode => { const f = fixture(mode === 'empty' ? 0 : 7); let source = f.browse; f.dom.activeElement = source; if (mode === 'unregistered') { source = { ...source }; f.dom.activeElement = source; } if (mode === 'detached button') source.isConnected = false; if (mode === 'detached list') f.list.isConnected = false; if (mode === 'inactive button') f.dom.activeElement = {}; if (mode === 'background') f.dom.hasFocus.mockReturnValue(false); f.first.entry?.onClick?.({ currentTarget: source }); expect([...f.sources.values()].every(node => node.focus.mock.calls.length === 0)).toBe(true); f.idle(structuredClone(f.props.animation)); });
  it.each(['pending edit', 'unfinished draft'])('permits focus-only browsing without changing a %s', mode => { const f = fixture(); if (mode === 'pending edit') { f.props.pending = true; f.props.canNavigate = () => false; } const view = f.render(); if (mode === 'unfinished draft') elements(view.cards[2]).find(element => element.props.title === 'Duration (ms)')!.props.registerDraft(() => true); const before = structuredClone(f.props.animation); f.focus(2); const event = f.key(2, 'ArrowDown'); view.cards[2].props.onKeyDown?.(event); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources.get(3)); expect(f.render().cards[0].key).toBe('0'); f.idle(before); });
});
