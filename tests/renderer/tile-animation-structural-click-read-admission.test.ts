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
const guarded = source.includes('onClick={(event) => { if (!isCurrent()) return; void moveFrame(frameIndex, frameIndex - 1, event.currentTarget); }}');
const actions = ['up', 'down', 'delete'] as const;
const reasons = ['unmounted', 'animation refreshed'] as const;
const probes = ['counting', 'throwing'] as const;
function action(f: ReturnType<typeof fixture>, kind: typeof actions[number], view = f.first) {
  const label = kind === 'delete' ? 'Delete animation frame 2, tile 1' : 'Move animation frame 2 ' + kind;
  return view.button(label)!.onClick;
}
function probe(kind: typeof probes[number]) {
  let reads = 0; const fault = new Error('structural click source getter');
  const button = { isConnected: true, ownerDocument: { activeElement: {} }, closest: () => ({ isConnected: true }) };
  return { event: { get currentTarget() { reads++; if (kind === 'throwing') throw fault; return button; } }, fault, reads: () => reads };
}
function retire(f: ReturnType<typeof fixture>, reason: typeof reasons[number]) {
  if (reason === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
  else { f.props.animation = [...f.props.animation]; f.render(); }
}
describe('tile-animation structural click read admission', () => {
  it.each(actions.flatMap(kind => reasons.flatMap(reason => probes.map(p => [kind, reason, p] as const))))('declines retired %s after %s before %s source arguments', (kind, reason, mode) => {
    const f = fixture(), held = action(f, kind), before = structuredClone(f.props.animation); retire(f, reason); const p = probe(mode);
    let thrown: unknown; try { held(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(guarded ? 0 : 1); expect(thrown).toBe(!guarded && mode === 'throwing' ? p.fault : undefined);
    expect(f.props.animation).toEqual(before); expect(f.props.onChange).not.toHaveBeenCalled();
  });
  it.each(actions.flatMap(kind => reasons.map(reason => [kind, reason] as const)))('keeps quiet retired %s inert after %s', (kind, reason) => {
    const f = fixture(), held = action(f, kind), before = structuredClone(f.props.animation); retire(f, reason);
    held({ currentTarget: {} }); expect(f.props.animation).toEqual(before); expect(f.props.onChange).not.toHaveBeenCalled();
  });
  it.each(actions)('preserves current %s synchronous source faults', kind => {
    const f = fixture(), p = probe('throwing'); expect(() => action(f, kind)(p.event)).toThrow(p.fault); expect(p.reads()).toBe(1); expect(f.props.onChange).not.toHaveBeenCalled();
  });
  it.each(actions.flatMap(kind => probes.map(p => [kind, p] as const)))('preserves current pending %s %s source admission', (kind, mode) => {
    const f = fixture(), before = structuredClone(f.props.animation); f.props.pending = true; const view = f.render(), p = probe(mode);
    let thrown: unknown; try { action(f, kind, view)(p.event); } catch (error) { thrown = error; }
    expect(p.reads()).toBe(1); expect(thrown).toBe(mode === 'throwing' ? p.fault : undefined); expect(f.props.animation).toEqual(before); expect(f.props.onChange).not.toHaveBeenCalled();
  });
  it.each(actions)('preserves current %s exact structural intent', async kind => {
    const f = fixture(), before = structuredClone(f.props.animation), p = probe('counting'); action(f, kind)(p.event); await Promise.resolve(); await Promise.resolve();
    const expected = kind === 'delete' ? before.filter((_, index) => index !== 1) : kind === 'up' ? [before[1], before[0], ...before.slice(2)] : [before[0], before[2], before[1], ...before.slice(3)];
    expect(p.reads()).toBe(1); expect(f.props.onChange).toHaveBeenCalledExactlyOnceWith(expected, kind === 'delete' ? 'Delete animated tile frame' : 'Reorder animated tile frames'); expect(f.props.animation).toEqual(before);
  });
});
