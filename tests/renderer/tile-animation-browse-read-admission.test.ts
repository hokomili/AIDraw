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
const guarded = ['browseFrames', 'navigateFrame'].every(name => source.includes(`const ${name} = (`) && source.slice(source.indexOf(`const ${name} = (`)).match(/^const [^\n]*=> \{\s*if \(!isCurrent\(\)\) return;/));
const reasons = ['unmounted', 'animation refreshed', 'unmounted then rendered'] as const;
const kinds = ['browse', 'card'] as const;
const modes = ['counting', 'currentTarget throws', 'ownerDocument throws'] as const;
function interaction(f: ReturnType<typeof fixture>, kind: typeof kinds[number], mode: typeof modes[number]) {
  const node = kind === 'browse' ? f.browse : f.sources.get(1);
  const handler = kind === 'browse' ? f.first.entry!.onClick : f.first.cards[1].props.onKeyDown;
  const event = f.key(1, 'ArrowDown');
  event.target = node; f.dom.activeElement = node;
  let targetReads = 0, documentReads = 0;
  Object.defineProperty(event, 'currentTarget', { get: () => { targetReads++; if (mode === 'currentTarget throws') throw new Error('frame target read'); return node; } });
  Object.defineProperty(node, 'ownerDocument', { configurable: true, get: () => { documentReads++; if (mode === 'ownerDocument throws') throw new Error('frame document read'); return f.dom; } });
  return { event, handler, reads: () => [targetReads, documentReads] };
}
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) {
  if (reason === 'animation refreshed') { f.props.animation = f.props.animation.map(frame => ({ ...frame })); f.render(); }
  else { hooks.cleanups.forEach(cleanup => cleanup()); if (reason === 'unmounted then rendered') f.render(); }
}
describe('tile animation browse committed read admission', () => {
  const retired = reasons.flatMap(reason => kinds.flatMap(kind => modes.map(mode => ({ reason, kind, mode }))));
  it.each(retired)('declines retired $reason $kind $mode before source fields', ({ reason, kind, mode }) => {
    const f = fixture(), before = structuredClone(f.props.animation); retire(f, reason);
    const i = interaction(f, kind, mode); let error: unknown;
    try { i.handler?.(i.event); } catch (caught) { error = caught; }
    expect(i.reads()).toEqual(guarded ? [0, 0] : [1, mode === 'currentTarget throws' ? 0 : 1]);
    expect(error instanceof Error ? error.message : error).toBe(guarded || mode === 'counting' ? undefined : mode === 'currentTarget throws' ? 'frame target read' : 'frame document read');
    expect(i.event.preventDefault).not.toHaveBeenCalled(); expect(i.event.stopPropagation).not.toHaveBeenCalled();
    expect([...f.sources.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
    f.idle(before);
  });
  it.each(reasons.flatMap(reason => kinds.map(kind => ({ reason, kind }))))('quietly declines retired $reason $kind without editing', ({ reason, kind }) => {
    const f = fixture(), before = structuredClone(f.props.animation); retire(f, reason);
    const event = f.key(1, 'ArrowDown', { currentTarget: kind === 'browse' ? f.browse : f.sources.get(1) });
    (kind === 'browse' ? f.first.entry?.onClick : f.first.cards[1].props.onKeyDown)?.(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    expect([...f.sources.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true); f.idle(before);
  });
  it.each(kinds.flatMap(kind => ['normal', 'pending', 'navigation denied'].map(policy => ({ kind, policy }))))('preserves current $kind focus under $policy', ({ kind, policy }) => {
    const f = fixture(), before = structuredClone(f.props.animation);
    if (policy !== 'normal') { f.props.pending = policy === 'pending'; f.props.canNavigate = () => false; }
    const view = f.render(), node = kind === 'browse' ? f.browse : f.sources.get(1), to = kind === 'browse' ? 0 : 2;
    f.dom.activeElement = node; const event = f.key(1, 'ArrowDown', { currentTarget: node, target: node });
    (kind === 'browse' ? view.entry?.onClick : view.cards[1].props.onKeyDown)?.(event);
    expect(f.dom.activeElement).toBe(f.sources.get(to)); expect(f.sources.get(to).focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.sources.get(to).scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); f.idle(before);
  });
  it.each(kinds.flatMap(kind => modes.slice(1).map(mode => ({ kind, mode }))))('preserves current $kind $mode fault', ({ kind, mode }) => {
    const f = fixture(), i = interaction(f, kind, mode);
    expect(() => i.handler?.(i.event)).toThrow(mode === 'currentTarget throws' ? 'frame target read' : 'frame document read');
    expect(i.reads()).toEqual([1, mode === 'currentTarget throws' ? 0 : 1]); f.idle(structuredClone(f.props.animation));
  });
  it.each(kinds)('restores retained %s when the original animation identity returns', kind => {
    const f = fixture(), before = f.props.animation;
    f.props.animation = before.map(frame => ({ ...frame })); f.render(); f.props.animation = before; f.render();
    const i = interaction(f, kind, 'counting'); i.handler?.(i.event);
    expect(i.reads()).toEqual([1, 1]); expect(f.dom.activeElement).toBe(f.sources.get(kind === 'browse' ? 0 : 2)); f.idle(structuredClone(before));
  });
  it.each(kinds)('retains %s source reads after the page changes on the same animation', kind => {
    const f = fixture(130); f.page(64); const i = interaction(f, kind, 'counting'); i.handler?.(i.event);
    expect(i.reads()).toEqual([1, 1]); f.idle(structuredClone(f.props.animation));
  });
});
