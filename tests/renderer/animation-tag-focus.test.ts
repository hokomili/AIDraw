import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useId: () => 'tag-help',
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void | (() => void), dependencies: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (!previous || dependencies.some((value, i) => !Object.is(value, previous[i]))) {
      hooks.values[index] = dependencies;
      hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = effect(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); });
    }
  },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture() {
  const body = {}; const dom = { body, activeElement: body as unknown }; vi.stubGlobal('document', dom);
  const spans: PixelAnimationTagSpan[] = ['a', 'b', 'c'].map((id, order) => ({ tag: { id, name: `Tag ${id}`, fromFrameId: 'frame', toFrameId: 'frame', direction: 'forward', color: '#123456' }, order, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const add = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
  const props = { spans, activeFrameIndex: 0, selectedTagId: 'b', onSelect: vi.fn(), onEdit: vi.fn(), emptyFocusRef: { current: add as unknown as HTMLButtonElement } };
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const root = AnimationTagStrip(props); const elements = descendants(root);
    return { root, pages: elements.find((entry) => entry.props['aria-label'] === 'Animation tag pages'), buttons: elements.filter((entry) => entry.type === 'button' && entry.props.onKeyDown).map((entry) => entry.props),
      previous: elements.find((entry) => entry.props['aria-label'] === 'Previous animation tags')?.props,
      next: elements.find((entry) => entry.props['aria-label'] === 'Next animation tags')?.props };
  };
  const flush = () => hooks.effects.splice(0).forEach((effect) => effect());
  const first = render(); const removed = { isConnected: true }; first.buttons[1].ref(removed); first.buttons[1].onFocus({ currentTarget: removed }); dom.activeElement = removed; flush();
  const remove = () => { removed.isConnected = false; first.buttons[1].ref(null); dom.activeElement = body; };
  return { props, add, first, removed, dom, render, flush, remove };
}

describe('animation-tag removal focus', () => {
  it('recovers to the remaining tag tab stop without selecting a tag', () => {
    const f = fixture(); f.remove(); f.props.spans = f.props.spans.filter((span) => span.tag.id !== 'b'); f.props.selectedTagId = 'c';
    const next = f.render(); const target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; next.buttons[1].ref(target); f.flush();
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.add.focus).not.toHaveBeenCalled();
    expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
  });
  it('returns focus to Add tag when the last tag disappears, without an empty toolbar', () => {
    const f = fixture(); f.remove(); f.props.spans = []; const next = f.render(); f.flush();
    expect(f.add.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(next.root).toBeNull(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('preserves focus in another control when a tag disappears', () => {
    const f = fixture(); f.remove(); f.props.spans = []; f.dom.activeElement = {}; f.render(); f.flush(); expect(f.add.focus).not.toHaveBeenCalled();
  });
  it('retires recovery before another control later releases focus', () => {
    const f = fixture(); f.remove(); f.props.spans = []; f.dom.activeElement = {}; f.render(); f.flush();
    f.dom.activeElement = f.dom.body; f.props.spans = []; f.render(); f.flush(); expect(f.add.focus).not.toHaveBeenCalled();
  });
  it('does not reclaim focus after the user deliberately leaves the tag strip', () => {
    const f = fixture(); f.first.buttons[1].onBlur?.({ currentTarget: f.removed }); f.remove(); f.props.spans = []; f.render(); f.flush();
    expect(f.add.focus).not.toHaveBeenCalled();
  });

  it('mounts at most 64 tag buttons around the roving tag in a 10,000-tag library', () => {
    const f = fixture(); const span = f.props.spans[0];
    f.props.spans = Array.from({ length: 10_000 }, (_, order) => ({ ...span, order, tag: { ...span.tag, id: `tag-${order}`, name: `Tag ${order + 1}` } })); f.props.selectedTagId = 'tag-9000';
    const view = f.render(); expect(view.buttons.length).toBe(64); expect(view.buttons[40].tabIndex).toBe(0);
    expect(view.previous).toBeDefined(); expect(view.next).toBeDefined();
  });
});

describe('bounded animation-tag pages', () => {
  function longFixture(index = 0, count = 130) {
    const f = fixture(); f.first.buttons[1].onBlur({ currentTarget: f.removed }); f.remove();
    const span = f.props.spans[0];
    f.props.spans = Array.from({ length: count }, (_, order) => ({ ...span, order, tag: { ...span.tag, id: `tag-${order}`, name: `Tag ${order + 1}` } }));
    f.props.selectedTagId = `tag-${index}`;
    const first = f.render(); f.flush();
    const source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    first.buttons[index % 64].ref(source); first.buttons[index % 64].onFocus({ currentTarget: source }); f.dom.activeElement = source;
    return { ...f, first, source, detach: () => { source.isConnected = false; first.buttons[index % 64].ref(null); f.dom.activeElement = f.dom.body; } };
  }
  function key(name: string, currentTarget: unknown) { return { key: name, currentTarget, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() }; }
  function node() { return { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; }

  it.each(['Previous', 'Next'] as const)('keeps the %s tag page button focusable and inert at its reached boundary', (action) => {
    const f = longFixture(64); const first = f.render(); (action === 'Previous' ? first.previous : first.next).onClick(); const view = f.render(); f.flush(); const control = action === 'Previous' ? view.previous : view.next;
    expect(control.disabled).not.toBe(true); expect(control['aria-disabled']).toBe(true); const labels = view.buttons.map((button) => button['aria-label']); control.onClick(); expect(f.render().buttons.map((button) => button['aria-label'])).toEqual(labels); f.flush(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });

  it.each(['focus', 'navigation'])('retains used tag page controls after %s and source shrink', (use) => {
    const f = longFixture(); f.first.buttons[0].onBlur({ currentTarget: f.source }); f.dom.activeElement = {}; if (use === 'focus') f.first.pages?.props.onFocus?.(); else f.first.next.onClick();
    f.props.spans = f.props.spans.slice(0, 64); let view = f.render(); f.flush(); expect(view.pages).toBeDefined(); expect(view.buttons).toHaveLength(64); expect(view.previous['aria-disabled']).toBe(true); expect(view.next['aria-disabled']).toBe(true);
    f.props.spans = []; view = f.render(); f.flush(); expect(view.pages).toBeDefined(); expect(view.buttons).toHaveLength(0); expect(descendants(view.pages).find((entry) => entry.type === 'small')!.props.children.join('')).toBe('0–0 / 0'); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });

  it.each([0, 64])('omits unused tag page controls for %s tags', (count) => {
    const f = fixture(); f.first.buttons[1].onBlur({ currentTarget: f.removed }); f.remove(); const span = f.props.spans[0]; f.props.spans = Array.from({ length: count }, (_, order) => ({ ...span, order, tag: { ...span.tag, id: `tag-${order}` } })); const view = f.render(); f.flush(); expect(view.pages).toBeUndefined(); if (count === 0) expect(view.root).toBeNull(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });

  it.each(['source refresh', 'unmount'])('ignores retired tag page focus after %s', (change) => {
    const f = longFixture(); f.first.buttons[0].onBlur({ currentTarget: f.source }); if (change === 'source refresh') { f.props.spans = structuredClone(f.props.spans); f.render(); f.flush(); } else hooks.cleanups.forEach((cleanup) => cleanup()); f.first.pages?.props.onFocus?.(); f.props.spans = f.props.spans.slice(0, 64); const view = f.render(); f.flush(); expect(view.pages).toBeUndefined(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });

  it('browses every page without selecting, preserving exact global labels and edit targets', () => {
    const f = longFixture(); let view = f.first; expect(view.previous['aria-disabled']).toBe(true);
    view.previous.onClick(); expect(f.render().buttons[0]['aria-label']).toContain('tag 1 of 130'); f.flush();
    view.buttons[0].onBlur({ currentTarget: f.source }); f.dom.activeElement = {};
    view.next.onClick(); view = f.render(); f.flush();
    expect(view.buttons).toHaveLength(64); expect(view.buttons[0]['aria-label']).toContain('Tag 65, tag 65 of 130');
    expect(view.buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1);
    expect(view.buttons.every((button) => button['aria-pressed'] === false)).toBe(true);
    view.buttons[0].onDoubleClick(); expect(f.props.onEdit).toHaveBeenLastCalledWith('tag-64');
    view.next.onClick(); view = f.render(); f.flush(); expect(view.buttons).toHaveLength(2); expect(view.next['aria-disabled']).toBe(true);
    view.buttons[1].onKeyDown(key('F2', node())); expect(f.props.onEdit).toHaveBeenLastCalledWith('tag-129');
    view.next.onClick(); expect(f.render().buttons).toHaveLength(2); f.flush();
    view.previous.onClick(); view = f.render(); f.flush(); expect(view.buttons[0]['aria-label']).toContain('tag 65 of 130');
    expect(f.props.onSelect).not.toHaveBeenCalled(); view.buttons[0].onClick(); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('tag-64');
  });

  it.each([{ index: 63, key: 'ArrowRight', target: 64 }, { index: 64, key: 'ArrowLeft', target: 63 }, { index: 64, key: 'Home', target: 0 }, { index: 63, key: 'End', target: 129 }, { index: 0, key: 'ArrowLeft', target: 129 }, { index: 129, key: 'ArrowRight', target: 0 }])('keeps focus without selecting across $key from tag $index', ({ index, key: name, target }) => {
    const f = longFixture(index); const event = key(name, f.source); f.first.buttons[index % 64].onKeyDown(event);
    f.detach(); const next = f.render(); const targetNode = node(); next.buttons[target % 64].ref(targetNode); f.flush();
    expect(targetNode.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(targetNode.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(next.buttons[target % 64].tabIndex).toBe(0); expect(f.props.onSelect).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });

  it.each(['focus moved', 'source refreshed', 'page superseded'])('retires cross-page focus when %s without later reclaiming it', (reason) => {
    const f = longFixture(63); f.first.buttons[63].onKeyDown(key('ArrowRight', f.source));
    if (reason === 'focus moved') f.first.buttons[63].onBlur({ currentTarget: f.source });
    f.detach();
    if (reason === 'focus moved') f.dom.activeElement = {};
    if (reason === 'source refreshed') f.props.spans = structuredClone(f.props.spans);
    if (reason === 'page superseded') { f.dom.activeElement = {}; f.first.next.onClick(); }
    let view = f.render(); const target = node(); view.buttons[0].ref(target); f.flush(); expect(target.focus).not.toHaveBeenCalled();
    f.dom.activeElement = f.dom.body; f.props.spans = structuredClone(f.props.spans); view = f.render(); view.buttons[0].ref(target); f.flush();
    expect(target.focus).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled();
  });

  it('refuses controls retained across a source refresh or unmount', () => {
    const f = longFixture(); f.props.spans = structuredClone(f.props.spans); let view = f.render(); f.flush();
    const act = (old: typeof view) => { old.next.onClick(); old.buttons[0].onClick(); old.buttons[0].onDoubleClick(); old.buttons[0].onKeyDown(key('End', f.source)); };
    act(f.first); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
    expect(f.render().buttons[0]['aria-label']).toContain('tag 1 of 130'); f.flush();
    view = f.render(); f.flush(); hooks.cleanups.forEach((cleanup) => cleanup()); act(view);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });

  it('omits page controls for a single page and retains selected-tag toggling', () => {
    const f = fixture(); expect(f.first.previous).toBeUndefined(); expect(f.first.next).toBeUndefined();
    f.first.buttons[1].onClick(); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('reveals the exact mounted keyboard target in the horizontal scroller without selecting', () => {
    const f = fixture(); const target = node(); f.first.buttons[2].ref(target);
    f.first.buttons[1].onKeyDown(key('ArrowRight', f.removed));
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.props.onSelect).not.toHaveBeenCalled();
  });
});
