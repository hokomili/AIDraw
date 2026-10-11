import { readFileSync } from 'node:fs';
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

const source = readFileSync(new URL('../../src/renderer/components/TileAnimationEditor.tsx', import.meta.url), 'utf8');
const guarded = source.includes('if (!isCurrent() || event.defaultPrevented || pending || !canDropFrame() || !fieldsAreClear())');
const reasons = ['unmounted', 'animation refreshed', 'unmounted then rendered'] as const;
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) {
  if (reason === 'animation refreshed') { f.props.animation = f.props.animation.map(frame => ({ ...frame })); f.render(); }
  else { hooks.cleanups.forEach(cleanup => cleanup()); if (reason === 'unmounted then rendered') f.render(); }
}
function probe(f: ReturnType<typeof fixture>, throwing: boolean) {
  let reads = 0; const event = f.key(1, 'unused');
  Object.defineProperty(event, 'defaultPrevented', { get: () => { reads++; if (throwing) throw new Error('frame drop prevented read'); return false; } });
  return { event, reads: () => reads };
}
describe('tile animation drop current read admission', () => {
  it.each(reasons.flatMap(reason => [false, true].map(throwing => ({ reason, throwing }))))('declines retired $reason throwing=$throwing before prevented fields', ({ reason, throwing }) => {
    const f = fixture(), before = structuredClone(f.props.animation); retire(f, reason); const i = probe(f, throwing); let error: unknown;
    try { f.first.cards[1].props.onDrop?.(i.event); } catch (caught) { error = caught; }
    expect(i.reads()).toBe(guarded ? 0 : 1);
    expect(error instanceof Error ? error.message : error).toBe(guarded || !throwing ? undefined : 'frame drop prevented read');
    expect(i.event.preventDefault).not.toHaveBeenCalled(); expect(i.event.stopPropagation).not.toHaveBeenCalled(); f.idle(before);
  });
  it.each(reasons.flatMap(reason => [false, true].map(prevented => ({ reason, prevented }))))('quietly declines retired $reason prevented=$prevented without clearing current drag state', ({ reason, prevented }) => {
    const f = fixture(), before = structuredClone(f.props.animation); retire(f, reason); const event = f.key(1, 'unused', { defaultPrevented: prevented });
    f.first.cards[1].props.onDrop?.(event); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); f.idle(before);
  });
  it.each(['normal', 'prevented', 'pending', 'drop denied', 'draft'])('preserves current drop policy for %s', policy => {
    const f = fixture(), before = structuredClone(f.props.animation); f.props.canDropFrame = () => policy !== 'drop denied'; f.props.pending = policy === 'pending'; const view = f.render();
    if (policy === 'draft') elements(view.cards[2]).find(element => element.props.title === 'Duration (ms)')!.props.registerDraft(() => true);
    const event = f.key(1, 'unused', { defaultPrevented: policy === 'prevented' }); view.cards[1].props.onDrop?.(event);
    expect(vi.mocked(f.props.onDropFrame).mock.calls).toEqual(policy === 'normal' ? [[1]] : []);
    expect(event.preventDefault.mock.calls).toEqual(policy === 'normal' ? [[]] : []); expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(f.props.onDraggedFrameIndexChange).toHaveBeenCalledExactlyOnceWith(undefined); expect(f.props.onDropFrameIndexChange).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(f.props.animation).toEqual(before); expect(f.props.onChange).not.toHaveBeenCalled();
  });
  it('preserves a current prevented-field getter fault without clearing drag state', () => {
    const f = fixture(), i = probe(f, true); expect(() => f.first.cards[1].props.onDrop?.(i.event)).toThrow('frame drop prevented read'); expect(i.reads()).toBe(1); f.idle(structuredClone(f.props.animation));
  });
  it('restores a retained drop callback when the original animation identity returns', () => {
    const f = fixture(), original = f.props.animation; f.props.canDropFrame = () => true; const retained = f.render().cards[1].props.onDrop;
    f.props.animation = original.map(frame => ({ ...frame })); f.render(); f.props.animation = original; f.render();
    const i = probe(f, false); retained?.(i.event); expect(i.reads()).toBe(1); expect(f.props.onDropFrame).toHaveBeenCalledExactlyOnceWith(1); expect(i.event.preventDefault).toHaveBeenCalledOnce(); expect(f.props.animation).toBe(original); expect(f.props.onChange).not.toHaveBeenCalled();
  });
  it('preserves two immediate current drops when the existing drop policy permits both', () => {
    const f = fixture(); f.props.canDropFrame = () => true; const handler = f.render().cards[1].props.onDrop, first = probe(f, false), second = probe(f, false);
    handler?.(first.event); handler?.(second.event); expect([first.reads(), second.reads()]).toEqual([1, 1]); expect(vi.mocked(f.props.onDropFrame).mock.calls).toEqual([[1], [1]]);
    expect(vi.mocked(f.props.onDraggedFrameIndexChange).mock.calls).toEqual([[undefined], [undefined]]); expect(vi.mocked(f.props.onDropFrameIndexChange).mock.calls).toEqual([[undefined], [undefined]]); expect(f.props.onChange).not.toHaveBeenCalled();
  });
});
