import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'frame-ref-help',
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = [...dependencies]; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
function elements(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(elements); return value?.props ? [value, ...elements(value.props.children)] : []; }
const deliveries = ['click', 'double click', 'F2', 'ArrowRight'] as const;
const lifetimes = ['selection refresh', 'canonical refresh', 'shared-ID sprite replacement'] as const;
type Delivery = typeof deliveries[number];
function fixture() {
  const sprite = createPixelSprite('Frame refs', 4, 4), first = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = ['a', 'b', 'c']; sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...first, id, name: `Frame ${index + 1}` }]));
  const onSelect = vi.fn<(id: string) => void>(), onEditProperties = vi.fn<(id: string) => void>(), onAdd = vi.fn();
  const props = { sprite, palette: createPixelDocument().palette, activeFrameId: 'a', memberships: [], onSelect, onEditProperties, onAdd };
  onSelect.mockImplementation(id => { props.activeFrameId = id; });
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: () => true }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const node = () => { const source = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; return source; };
  const sources = new Map(sprite.frameIds.map(id => [id, node()]));
  const render = () => { hooks.cursor = 0; const root = SpriteFrameStrip(props), frames = new Map<string, any>(); for (const element of elements(root)) { if (element.type === 'button' && element.props.onKeyDown) { const id = String(element.key); frames.set(id, element.props); element.props.ref?.(sources.get(id)); } } return { root, frames }; };
  const flush = () => { hooks.effects.splice(0).forEach(effect => effect()); };
  const invoke = (view: ReturnType<typeof render>, id: string, delivery: Delivery, source = sources.get(id)!) => { dom.activeElement = source; const event = { key: delivery, currentTarget: source, target: source, defaultPrevented: false, nativeEvent: { isComposing: false }, timeStamp: 1000, preventDefault: vi.fn(), stopPropagation: vi.fn() }; const button = view.frames.get(id); if (delivery === 'click') button.onClick(event); else if (delivery === 'double click') button.onDoubleClick(event); else button.onKeyDown(event); return event; };
  const refresh = (lifetime: typeof lifetimes[number]) => { if (lifetime === 'selection refresh') props.activeFrameId = 'c'; else props.sprite = { ...structuredClone(props.sprite), revision: props.sprite.revision + 1, ...(lifetime === 'shared-ID sprite replacement' ? { id: 'new-sprite-with-shared-frame-ids' } : {}) }; };
  const replace = (id: string, detach = false) => { if (detach) sources.get(id)!.isConnected = false; const next = node(); sources.set(id, next); return next; };
  return { props, sources, dom, render, flush, invoke, refresh, replace, onSelect, onEditProperties, onAdd };
}

describe('sprite frame registered ref cleanup ownership', () => {
  for (const delivery of deliveries) {
    for (const source of ['surviving button', 'connected replacement'] as const) {
      it.each(lifetimes)(`keeps current ${delivery} after older null cleanup on a ${source} during %s`, lifetime => {
        const f = fixture(), old = f.render(); f.flush(); f.refresh(lifetime); if (source === 'connected replacement') f.replace('a'); const current = f.render(); f.flush(); old.frames.get('a').ref(null);
        const event = f.invoke(current, 'a', delivery);
        if (delivery === 'click' || delivery === 'ArrowRight') { expect(f.onSelect).toHaveBeenCalledExactlyOnceWith(delivery === 'click' ? 'a' : 'b'); expect(f.onEditProperties).not.toHaveBeenCalled(); }
        else { expect(f.onEditProperties).toHaveBeenCalledExactlyOnceWith('a'); expect(f.onSelect).not.toHaveBeenCalled(); }
        if (delivery === 'F2' || delivery === 'ArrowRight') { expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); }
        else { expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
        expect(f.onAdd).not.toHaveBeenCalled();
      });
    }
  }

  it('recovers a removed focused frame onto its current replacement after older null cleanup', () => {
    const f = fixture(), old = f.render(); f.flush(); const source = f.sources.get('a')!; f.dom.activeElement = source; old.frames.get('a').onFocus({ currentTarget: source });
    const replacement = f.replace('a', true); f.dom.activeElement = f.dom.body; f.refresh('canonical refresh'); f.render(); old.frames.get('a').ref(null); f.flush();
    expect(replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.dom.activeElement).toBe(replacement); expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEditProperties).not.toHaveBeenCalled();
  });

  it('lets current null cleanup retire the current frame registration', () => {
    const f = fixture(), current = f.render(); f.flush(); current.frames.get('a').ref(null);
    for (const delivery of deliveries) { const event = f.invoke(current, 'a', delivery); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEditProperties).not.toHaveBeenCalled();
  });

  it('keeps another frame registered when current cleanup retires its neighbor', () => {
    const f = fixture(), current = f.render(); f.flush(); current.frames.get('a').ref(null); const event = f.invoke(current, 'b', 'F2');
    expect(f.onEditProperties).toHaveBeenCalledExactlyOnceWith('b'); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); expect(f.onSelect).not.toHaveBeenCalled();
  });

  it('refuses a still-connected older button after physical replacement', () => {
    const f = fixture(), old = f.render(); f.flush(); const source = f.sources.get('a')!; f.replace('a'); f.render(); f.flush();
    for (const delivery of deliveries) { const event = f.invoke(old, 'a', delivery, source); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEditProperties).not.toHaveBeenCalled();
  });

  it('leaves registered frame callbacks inert after unmount and older cleanup', () => {
    const f = fixture(), old = f.render(), current = f.render(); f.flush(); hooks.cleanups.forEach(cleanup => cleanup()); old.frames.get('a').ref(null);
    for (const delivery of deliveries) { const event = f.invoke(current, 'a', delivery); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEditProperties).not.toHaveBeenCalled(); expect(f.onAdd).not.toHaveBeenCalled();
  });
});
