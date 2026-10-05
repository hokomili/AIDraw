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
function fixture(count = 7) {
  const props: Parameters<typeof TileAnimationFrameManager>[0] = { tileId: 300, animation: Array.from({ length: count }, (_, index) => ({ tileId: index % 3, durationMs: 100 + index })), tileCount: 301, preview: null, canDropFrame: () => false, canNavigate: () => true, onChange: vi.fn(), onDropFrame: vi.fn(), onDraggedFrameIndexChange: vi.fn(), onDropFrameIndexChange: vi.fn() };
  const body = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) };
  const sources = new Map<number, any>(); let native: any[] = [];
  const list: any = { isConnected: true, ownerDocument: dom, querySelectorAll: () => native };
  const browse: any = { isConnected: true, ownerDocument: dom };
  const render = (beforeEffects?: (native: any[]) => void) => {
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
    beforeEffects?.(native); hooks.effects.splice(0).forEach(effect => effect());
    return { all, cards, list: frameList.props, entry: entry?.props, button: (name: string) => all.find(element => element.props['aria-label'] === name)?.props };
  };
  const first = render();
  const focus = (index: number) => { dom.activeElement = sources.get(index); sources.forEach(source => { source.focus.mockClear(); source.scrollIntoView.mockClear(); }); };
  const key = (index: number, name: string, options: any = {}) => { const source = sources.get(index); return { currentTarget: source, target: source, key: name, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...options }; };
  const page = (start: number) => { if (start) { first.button(start === 64 ? 'Next tile animation page' : 'Last tile animation page')!.onClick(); return render(); } return first; };
  const idle = (before: typeof props.animation) => { expect(props.animation).toEqual(before); expect(props.onChange).not.toHaveBeenCalled(); expect(props.onDropFrame).not.toHaveBeenCalled(); expect(props.onDraggedFrameIndexChange).not.toHaveBeenCalled(); expect(props.onDropFrameIndexChange).not.toHaveBeenCalled(); };
  return { props, dom, body, sources, list, browse, first, render, focus, key, page, idle };
}

describe('tile animation keyboard page browsing', () => {
  const destinations = [
    [130, 0, 'PageDown', 64, 64], [130, 7, 'PageDown', 64, 71], [130, 63, 'PageDown', 64, 127],
    [130, 64, 'PageUp', 0, 0], [130, 127, 'PageUp', 0, 63],
    [130, 64, 'PageDown', 128, 128], [130, 65, 'PageDown', 128, 129], [130, 127, 'PageDown', 128, 129],
    [130, 128, 'PageUp', 64, 64], [130, 129, 'PageUp', 64, 65],
    [65, 63, 'PageDown', 64, 64], [65, 64, 'PageUp', 0, 0],
  ] as const;
  it.each(destinations)('moves %s-frame animation from %s with %s to page %s and exact frame %s', (count, from, name, pageStart, to) => {
    const f = fixture(count), view = f.page(Math.floor(from / 64) * 64), before = structuredClone(f.props.animation); f.focus(from);
    const event = f.key(from, name); view.cards[from % 64].props.onKeyDown(event);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    const current = f.render();
    expect(current.cards[0].key).toBe(String(pageStart)); expect(current.cards.length).toBeLessThanOrEqual(64);
    expect(f.dom.activeElement).toBe(f.sources.get(to));
    expect(f.sources.get(to).focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.sources.get(to).scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    f.idle(before);
  });
  it.each([[0, 'PageUp'], [63, 'PageUp'], [128, 'PageDown'], [129, 'PageDown']] as const)('consumes boundary frame %s %s without changing page or focus', (from, name) => {
    const f = fixture(130), start = Math.floor(from / 64) * 64, view = f.page(start); f.focus(from);
    const event = f.key(from, name); view.cards[from % 64].props.onKeyDown(event);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(f.render().cards[0].key).toBe(String(start)); expect(f.dom.activeElement).toBe(f.sources.get(from));
    expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true);
    f.idle(structuredClone(f.props.animation));
  });
  const gates = ['pending', 'permission', 'pending after retained render', 'permission after retained render'].flatMap(mode => ['PageUp', 'PageDown'].map(name => [mode, name]));
  it.each(gates)('refuses %s %s without leaving the current fields or consuming a key', (mode, name) => {
    const f = fixture(130), start = name === 'PageUp' ? 64 : 0, original = f.page(start); f.focus(start + 4);
    if (mode.startsWith('pending')) f.props.pending = true; else f.props.canNavigate = () => false;
    const current = f.render(), view = mode.includes('retained') ? original : current, event = f.key(start + 4, name);
    view.cards[4].props.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(f.render().cards[0].key).toBe(String(start)); expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true);
    f.idle(structuredClone(f.props.animation));
  });
  const drafts = ['Duration (ms)', 'Tile ID', 'Existing collection tile ID'].flatMap(title => ['PageUp', 'PageDown'].map(name => [title, name]));
  it.each(drafts)('retains an unfinished %s while refusing %s page changes', (title, name) => {
    const f = fixture(130); if (title === 'Existing collection tile ID') f.props.availableTileIds = Array.from({ length: 301 }, (_, id) => id);
    const start = name === 'PageUp' ? 64 : 0, view = start ? f.page(start) : f.render();
    elements(view.cards[4]).find(element => element.props.title === title)!.props.registerDraft(() => true);
    f.focus(start + 4); const event = f.key(start + 4, name); view.cards[4].props.onKeyDown(event);
    const current = f.render();
    expect(current.all.find(element => element.props.role === 'alert')?.props.children).toBe('Finish or reset the edited value before changing pages, adding, reordering or deleting frames.');
    expect(current.cards[0].key).toBe(String(start)); expect(event.preventDefault).not.toHaveBeenCalled();
    expect(f.dom.activeElement).toBe(f.sources.get(start + 4)); f.idle(structuredClone(f.props.animation));
  });
  it.each([[4, 'PageUp'], [128, 'PageDown']] as const)('keeps an unfinished value when %s %s is already at the page boundary', (from, name) => {
    const f = fixture(130), start = Math.floor(from / 64) * 64, view = f.page(start);
    elements(view.cards[from % 64]).find(element => element.props.title === 'Duration (ms)')!.props.registerDraft(() => true);
    f.focus(from); const event = f.key(from, name); view.cards[from % 64].props.onKeyDown(event); const current = f.render();
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(current.cards[0].key).toBe(String(start));
    expect(current.all.some(element => element.props.role === 'alert')).toBe(false);
    expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); f.idle(structuredClone(f.props.animation));
  });
  it.each(['shift', 'alt', 'ctrl', 'meta', 'composing', 'handled'])('leaves %s PageDown with its established owner', mode => {
    const f = fixture(130); f.focus(4); const options = mode === 'composing' ? { nativeEvent: { isComposing: true } } : mode === 'handled' ? { defaultPrevented: true } : { [mode + 'Key']: true };
    const event = f.key(4, 'PageDown', options); f.first.cards[4].props.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.render().cards[0].key).toBe('0');
    expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); f.idle(structuredClone(f.props.animation));
  });
  it.each(['input', 'select', 'button'])('leaves nested %s PageDown alone', tag => {
    const f = fixture(130); f.focus(4); const event = f.key(4, 'PageDown', { target: { tagName: tag.toUpperCase() } }); f.first.cards[4].props.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.render().cards[0].key).toBe('0'); f.idle(structuredClone(f.props.animation));
  });
  it.each(['detached card', 'foreign clone', 'wrong index', 'detached list', 'foreign list document', 'not active', 'background'])('refuses an unowned PageDown source: %s', mode => {
    const f = fixture(130); f.focus(4); const source = f.sources.get(4); let event = f.key(4, 'PageDown');
    if (mode === 'detached card') source.isConnected = false;
    if (mode === 'foreign clone') { const clone = { ...source }; event = f.key(4, 'PageDown', { currentTarget: clone, target: clone }); f.dom.activeElement = clone; }
    if (mode === 'wrong index') source.dataset.frameIndex = '999';
    if (mode === 'detached list') f.list.isConnected = false;
    if (mode === 'foreign list document') f.list.ownerDocument = {};
    if (mode === 'not active') f.dom.activeElement = {};
    if (mode === 'background') f.dom.hasFocus.mockReturnValue(false);
    f.first.cards[4].props.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(f.render().cards[0].key).toBe('0'); f.idle(structuredClone(f.props.animation));
  });
  it.each(['other focus', 'blur round trip', 'background', 'detached list', 'wrong frame index', 'foreign frame document', 'detached target', 'animation identity refresh', 'new permission', 'pending publication'])('retires deferred PageDown focus after %s', mode => {
    const f = fixture(130); f.focus(4); const source = f.sources.get(4), event = f.key(4, 'PageDown'); f.first.cards[4].props.onKeyDown(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    if (mode === 'other focus') f.dom.activeElement = {};
    if (mode === 'blur round trip') { f.first.cards[4].props.onBlur?.({ currentTarget: source, target: source }); f.dom.activeElement = source; }
    if (mode === 'background') f.dom.hasFocus.mockReturnValue(false);
    if (mode === 'detached list') f.list.isConnected = false;
    if (mode === 'animation identity refresh') f.props.animation = [...f.props.animation];
    if (mode === 'new permission') f.props.canNavigate = () => false;
    if (mode === 'pending publication') f.props.pending = true;
    f.render(native => { const target = native[4]; if (mode === 'wrong frame index') target.dataset.frameIndex = '999'; if (mode === 'foreign frame document') target.ownerDocument = {}; if (mode === 'detached target') target.isConnected = false; });
    expect([...f.sources.values()].every(node => node.focus.mock.calls.length === 0)).toBe(true); f.idle(structuredClone(f.props.animation));
  });
  it.each(['animation refresh', 'page refresh', 'unmount'])('refuses a retained PageDown handler after %s', mode => {
    const f = fixture(130); f.focus(4); const event = f.key(4, 'PageDown');
    if (mode === 'animation refresh') { f.props.animation = [...f.props.animation]; f.render(); }
    if (mode === 'page refresh') f.page(64);
    if (mode === 'unmount') hooks.cleanups.forEach(cleanup => cleanup());
    f.first.cards[4].props.onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect([...f.sources.values()].every(source => source.focus.mock.calls.length === 0)).toBe(true); f.idle(structuredClone(f.props.animation));
  });
  it('keeps one owned transfer through two PageDown deliveries before paint', () => {
    const f = fixture(130); f.focus(4); const first = f.key(4, 'PageDown'), second = f.key(4, 'PageDown'); f.first.cards[4].props.onKeyDown(first); f.first.cards[4].props.onKeyDown(second);
    expect(first.preventDefault).toHaveBeenCalledOnce(); expect(second.preventDefault).toHaveBeenCalledOnce();
    expect(f.render().cards[0].key).toBe('64'); expect(f.sources.get(68).focus).toHaveBeenCalledOnce(); expect(f.dom.activeElement).toBe(f.sources.get(68)); f.idle(structuredClone(f.props.animation));
  });
  it('continues from the published destination onto the final partial page', () => {
    const f = fixture(130); f.focus(7); const first = f.key(7, 'PageDown'); f.first.cards[7].props.onKeyDown(first); expect(first.preventDefault).toHaveBeenCalledOnce();
    const middle = f.render(); expect(f.dom.activeElement).toBe(f.sources.get(71)); f.focus(71);
    const second = f.key(71, 'PageDown'); middle.cards[7].props.onKeyDown(second); expect(second.preventDefault).toHaveBeenCalledOnce();
    expect(f.render().cards[0].key).toBe('128'); expect(f.dom.activeElement).toBe(f.sources.get(129)); expect(f.sources.get(129).focus).toHaveBeenCalledOnce(); f.idle(structuredClone(f.props.animation));
  });
});
