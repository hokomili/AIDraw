import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'tag-click-help',
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (value: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof value === 'function' ? value() : value; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous && previous.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = dependencies; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
function elements(value: any): ReactElement<any>[] { return Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : []; }

function fixture(index: number) {
  const spans: PixelAnimationTagSpan[] = Array.from({ length: 130 }, (_, ordinal) => ({ tag: { id: `tag-${ordinal}`, name: `Tag ${ordinal + 1}`, fromFrameId: 'frame-0', toFrameId: 'frame-0', direction: 'forward', color: '#123456' }, order: ordinal, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const before = structuredClone(spans), dom = { body: {}, activeElement: undefined as unknown, hasFocus: () => true };
  const source = { isConnected: true, ownerDocument: dom }; dom.activeElement = source; vi.stubGlobal('document', dom);
  const props = { spans, activeFrameIndex: 0, selectedTagId: `tag-${index}`, onSelect: vi.fn(), onEdit: vi.fn() };
  const render = () => {
    hooks.cursor = 0; const all = elements(AnimationTagStrip(props)); hooks.effects.splice(0).forEach(effect => effect());
    return { tags: all.filter(element => element.type === 'button' && element.props.onKeyDown), button: (direction: string) => all.find(element => element.props['aria-label'] === `${direction} animation tags`)!.props };
  };
  const view = render();
  const event = (handled = false) => ({ currentTarget: source, target: source, defaultPrevented: handled, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const unchangedPreview = () => { expect(props.selectedTagId).toBe(`tag-${index}`); expect(props.activeFrameIndex).toBe(0); expect(props.spans).toEqual(before); expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onEdit).not.toHaveBeenCalled(); expect(dom.activeElement).toBe(source); };
  return { view, render, event, unchangedPreview };
}

const routes = [[5, 'Next', 64, 'tag-64'], [70, 'Previous', 0, 'tag-0'], [70, 'Next', 128, 'tag-128'], [129, 'Previous', 64, 'tag-64']] as const;
describe('animation tag native page click ownership', () => {
  it.each(routes)('keeps handled tag %s → %s intent on its original page', (index, direction) => {
    const f = fixture(index), event = f.event(true); f.view.button(direction).onClick(event); const current = f.render();
    expect(current.tags[0].key).toBe(`tag-${Math.floor(index / 64) * 64}`);
    expect(current.tags.find(tag => tag.props.tabIndex === 0)!.key).toBe(`tag-${index}`);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); f.unchangedPreview();
  });

  it.each(routes)('browses %s → %s to exact page %s and tag %s without changing preview', (index, direction, page, id) => {
    const f = fixture(index), event = f.event(); f.view.button(direction).onClick(event); const current = f.render();
    expect(current.tags[0].key).toBe(`tag-${page}`);
    expect(current.tags.find(tag => tag.props.tabIndex === 0)!.key).toBe(id);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); f.unchangedPreview();
  });

  it.each([[5, 'Previous'], [129, 'Next']] as const)('keeps tag %s at the %s page boundary', (index, direction) => {
    const f = fixture(index); f.view.button(direction).onClick(f.event()); const current = f.render();
    expect(current.tags[0].key).toBe(`tag-${Math.floor(index / 64) * 64}`);
    expect(current.tags.find(tag => tag.props.tabIndex === 0)!.key).toBe(`tag-${index}`); f.unchangedPreview();
  });
});
