import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'tag-ref-help',
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = [...dependencies]; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
function elements(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(elements); return value?.props ? [value, ...elements(value.props.children)] : []; }
const deliveries = ['click', 'double click', 'F2', 'ArrowRight'] as const;
const lifetimes = ['selection refresh', 'spans refresh', 'tag reorder'] as const;
type Delivery = typeof deliveries[number];
function fixture() {
  const spans: PixelAnimationTagSpan[] = ['a', 'b', 'c'].map((id, order) => ({ tag: { id, name: `Tag ${id}`, fromFrameId: 'frame', toFrameId: 'frame', direction: 'forward', color: '#123456' }, order, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const onSelect = vi.fn<(id?: string) => void>(), onEdit = vi.fn<(id: string) => void>();
  const props = { spans, activeFrameIndex: 0, selectedTagId: 'b' as string | undefined, onSelect, onEdit };
  onSelect.mockImplementation(id => { props.selectedTagId = id; });
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: () => true }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const node = () => { const source = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; return source; };
  const sources = new Map(spans.map(span => [span.tag.id, node()]));
  const render = () => { hooks.cursor = 0; const root = AnimationTagStrip(props), buttons = new Map<string, any>(); for (const element of elements(root)) { if (element.type === 'button' && element.props.onKeyDown) { const id = String(element.key); buttons.set(id, element.props); element.props.ref?.(sources.get(id)); } } return { root, buttons }; };
  const flush = () => { hooks.effects.splice(0).forEach(effect => effect()); };
  const invoke = (view: ReturnType<typeof render>, id: string, delivery: Delivery, source = sources.get(id)!) => { dom.activeElement = source; const event = { key: delivery, currentTarget: source, target: source, defaultPrevented: false, nativeEvent: { isComposing: false }, timeStamp: 1000, preventDefault: vi.fn(), stopPropagation: vi.fn() }; const button = view.buttons.get(id); if (delivery === 'click') button.onClick(event); else if (delivery === 'double click') button.onDoubleClick(event); else button.onKeyDown(event); return event; };
  const refresh = (lifetime: typeof lifetimes[number]) => { if (lifetime === 'selection refresh') props.selectedTagId = 'a'; else if (lifetime === 'spans refresh') props.spans = structuredClone(props.spans); else props.spans = [...props.spans].reverse().map((span, order) => ({ ...span, order })); };
  const replace = (id: string, detach = false) => { if (detach) sources.get(id)!.isConnected = false; const next = node(); sources.set(id, next); return next; };
  return { props, sources, dom, render, flush, invoke, refresh, replace, onSelect, onEdit };
}

describe('animation tag registered ref cleanup ownership', () => {
  for (const delivery of deliveries) {
    for (const source of ['surviving button', 'connected replacement'] as const) {
      it.each(lifetimes)(`keeps current ${delivery} after older null cleanup on a ${source} during %s`, lifetime => {
        const f = fixture(), old = f.render(); f.flush(); f.refresh(lifetime); if (source === 'connected replacement') f.replace('a'); const current = f.render(); f.flush(); old.buttons.get('a').ref(null);
        const selection = f.props.selectedTagId === 'a' ? undefined : 'a', index = f.props.spans.findIndex(span => span.tag.id === 'a'), destination = f.props.spans[(index + 1) % f.props.spans.length].tag.id;
        const event = f.invoke(current, 'a', delivery);
        if (delivery === 'click') { expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(selection); expect(f.onEdit).not.toHaveBeenCalled(); }
        else if (delivery === 'ArrowRight') { expect(f.sources.get(destination)!.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEdit).not.toHaveBeenCalled(); }
        else { expect(f.onEdit).toHaveBeenCalledExactlyOnceWith('a'); expect(f.onSelect).not.toHaveBeenCalled(); }
        if (delivery === 'F2' || delivery === 'ArrowRight') { expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); }
        else { expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
      });
    }
  }

  it('recovers a removed focused tag onto its current replacement after older null cleanup', () => {
    const f = fixture(), old = f.render(); f.flush(); const source = f.sources.get('a')!; f.dom.activeElement = source; old.buttons.get('a').onFocus({ currentTarget: source });
    const replacement = f.replace('a', true); f.dom.activeElement = f.dom.body; f.refresh('spans refresh'); f.render(); old.buttons.get('a').ref(null); f.flush();
    expect(replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.dom.activeElement).toBe(replacement); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEdit).not.toHaveBeenCalled();
  });

  it('lets current null cleanup retire the current tag registration', () => {
    const f = fixture(), current = f.render(); f.flush(); current.buttons.get('a').ref(null);
    for (const delivery of deliveries) { const event = f.invoke(current, 'a', delivery); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEdit).not.toHaveBeenCalled();
  });

  it('keeps another tag registered when current cleanup retires its neighbor', () => {
    const f = fixture(), current = f.render(); f.flush(); current.buttons.get('a').ref(null); const event = f.invoke(current, 'b', 'F2');
    expect(f.onEdit).toHaveBeenCalledExactlyOnceWith('b'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.onSelect).not.toHaveBeenCalled();
  });

  it('refuses a still-connected older button after physical replacement', () => {
    const f = fixture(), old = f.render(); f.flush(); const source = f.sources.get('a')!; f.replace('a'); f.render(); f.flush();
    for (const delivery of deliveries) { const event = f.invoke(old, 'a', delivery, source); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEdit).not.toHaveBeenCalled();
  });

  it('leaves registered tag callbacks inert after unmount and older cleanup', () => {
    const f = fixture(), old = f.render(), current = f.render(); f.flush(); hooks.cleanups.forEach(cleanup => cleanup()); old.buttons.get('a').ref(null);
    for (const delivery of deliveries) { const event = f.invoke(current, 'a', delivery); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEdit).not.toHaveBeenCalled();
  });
});
