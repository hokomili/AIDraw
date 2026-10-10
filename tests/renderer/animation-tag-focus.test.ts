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
function pointer(button: any, kind: 'onClick' | 'onDoubleClick', source: any = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }) { button.ref(source); button[kind]({ currentTarget: source, target: source }); }
function fixture() {
  const body = {}; const dom = { body, activeElement: body as unknown, hasFocus: () => true }; vi.stubGlobal('document', dom);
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
  function key(name: string, currentTarget: unknown) { const source = currentTarget as any; if (source) { source.ownerDocument ??= document; source.ownerDocument.activeElement = source; } return { key: name, currentTarget, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() }; }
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
    pointer(view.buttons[0], 'onDoubleClick'); expect(f.props.onEdit).toHaveBeenLastCalledWith('tag-64');
    view.next.onClick(); view = f.render(); f.flush(); expect(view.buttons).toHaveLength(2); expect(view.next['aria-disabled']).toBe(true);
    const editSource = node(); view.buttons[1].ref(editSource); view.buttons[1].onKeyDown(key('F2', editSource)); expect(f.props.onEdit).toHaveBeenLastCalledWith('tag-129');
    view.next.onClick(); expect(f.render().buttons).toHaveLength(2); f.flush();
    view.previous.onClick(); view = f.render(); f.flush(); expect(view.buttons[0]['aria-label']).toContain('tag 65 of 130');
    expect(f.props.onSelect).not.toHaveBeenCalled(); pointer(view.buttons[0], 'onClick'); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('tag-64');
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
    const act = (old: typeof view) => { old.next.onClick(); old.buttons[0].onClick({ currentTarget: f.source }); old.buttons[0].onDoubleClick({ currentTarget: f.source }); old.buttons[0].onKeyDown(key('End', f.source)); };
    act(f.first); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
    expect(f.render().buttons[0]['aria-label']).toContain('tag 1 of 130'); f.flush();
    view = f.render(); f.flush(); hooks.cleanups.forEach((cleanup) => cleanup()); act(view);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });

  it('omits page controls for a single page and retains selected-tag toggling', () => {
    const f = fixture(); expect(f.first.previous).toBeUndefined(); expect(f.first.next).toBeUndefined();
    pointer(f.first.buttons[1], 'onClick', f.removed); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('reveals the exact mounted keyboard target in the horizontal scroller without selecting', () => {
    const f = fixture(); const target = node(); f.first.buttons[2].ref(target);
    f.first.buttons[1].onKeyDown(key('ArrowRight', f.removed));
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(f.props.onSelect).not.toHaveBeenCalled();
  });
});


describe('animation-tag name search', () => {
  function named(names = ['Move', 'Idle', 'Impact']) {
    const f = fixture(); f.props.spans.forEach((span, index) => { span.tag.name = names[index]; });
    const nodes = f.first.buttons.map(() => ({ isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }));
    f.first.buttons.forEach((button, index) => button.ref(nodes[index]));
    f.first.buttons[0].onFocus({ currentTarget: nodes[0] }); f.dom.activeElement = nodes[0]; f.flush();
    return { ...f, nodes };
  }
  function key(name: string, timeStamp: number, currentTarget: unknown, extra = {}) {
    const source = currentTarget as any; if (source) { source.ownerDocument ??= document; source.ownerDocument.activeElement = source; }
    return { key: name, timeStamp, currentTarget, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra };
  }
  it('moves named focus with prefixes and repeated letters without selecting preview', () => {
    const f = named(); const first = key('i', 1000, f.nodes[0]); f.first.buttons[0].onKeyDown(first);
    f.first.buttons[1].onKeyDown(key('d', 1100, f.nodes[1]));
    f.first.buttons[1].onKeyDown(key('i', 2000, f.nodes[1])); f.first.buttons[2].onKeyDown(key('i', 2100, f.nodes[2]));
    expect(f.nodes[1].focus).toHaveBeenCalledTimes(3); expect(f.nodes[2].focus).toHaveBeenCalledOnce();
    expect(first.preventDefault).toHaveBeenCalledOnce(); expect(f.render().buttons[1].tabIndex).toBe(0);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  });
  it('accepts uppercase names but consumes misses without choosing a preview range', () => {
    const f = named(['Move', 'Idle', 'Zoom']); const upper = key('Z', 1000, f.nodes[0], { shiftKey: true }); f.first.buttons[0].onKeyDown(upper);
    expect(f.nodes[2].focus).toHaveBeenCalledOnce(); expect(upper.preventDefault).toHaveBeenCalledOnce();
    const miss = key('x', 2000, f.nodes[2]); f.first.buttons[2].onKeyDown(miss);
    expect(miss.preventDefault).toHaveBeenCalledOnce(); expect(miss.stopPropagation).toHaveBeenCalledOnce();
    expect(f.render().buttons[2].tabIndex).toBe(0); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('restarts its prefix after focus leaves the tag toolbar', () => {
    const f = named(['Delta', 'Idle', 'Impact']); f.first.buttons[0].onKeyDown(key('i', 1000, f.nodes[0]));
    f.first.root!.props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: {} });
    f.first.buttons[1].onKeyDown(key('d', 1100, f.nodes[1]));
    expect(f.nodes[0].focus).toHaveBeenCalledOnce(); expect(f.render().buttons[0].tabIndex).toBe(0); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('restarts after the shared timeout or explicit arrow navigation', () => {
    const f = named(); f.first.buttons[0].onKeyDown(key('i', 1000, f.nodes[0])); f.first.buttons[1].onKeyDown(key('m', 1801, f.nodes[1]));
    expect(f.render().buttons[0].tabIndex).toBe(0);
    f.first.buttons[0].onKeyDown(key('i', 2000, f.nodes[0])); f.first.buttons[1].onKeyDown(key('Home', 2050, f.nodes[1])); f.first.buttons[0].onKeyDown(key('m', 2100, f.nodes[0]));
    expect(f.nodes[0].focus).toHaveBeenCalledTimes(3); expect(f.render().buttons[0].tabIndex).toBe(0); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('retains handled, composing and modified-letter ownership', () => {
    const f = named();
    for (const extra of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      const event = key('i', 1000, f.nodes[0], extra); f.first.buttons[0].onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(f.nodes.every((node) => node.focus.mock.calls.length === 0)).toBe(true); expect(f.props.onSelect).not.toHaveBeenCalled();
  });
  it('keeps activation and F2 addressed to the exact typed tag', () => {
    const f = named(); f.first.buttons[1].onKeyDown(key('i', 1000, f.nodes[1]));
    expect(f.nodes[2].focus).toHaveBeenCalledOnce(); expect(f.props.onSelect).not.toHaveBeenCalled();
    pointer(f.first.buttons[2], 'onClick', f.nodes[2]); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('c');
    f.first.buttons[2].onKeyDown(key('F2', 1100, f.nodes[2])); expect(f.props.onEdit).toHaveBeenCalledExactlyOnceWith('c');
  });
  it.each([
    ['ArrowRight', 'disconnected'], ['i', 'disconnected'], ['F2', 'disconnected'],
    ['ArrowRight', 'replaced ref'], ['i', 'replaced ref'], ['F2', 'replaced ref'],
  ])('ignores %s from a %s tag button and preserves the current query', (name, condition) => {
    const f = named(); const before = structuredClone(f.props.spans); f.first.buttons[0].onKeyDown(key('i', 1000, f.nodes[0]));
    const search = hooks.values.find((slot) => typeof slot?.current?.query === 'string'); const query = { ...search.current };
    f.nodes.forEach((node) => { node.focus.mockClear(); node.scrollIntoView.mockClear(); });
    if (condition === 'disconnected') f.nodes[0].isConnected = false; else f.first.buttons[0].ref({ isConnected: true });
    const event = key(name, 1100, f.nodes[0]); f.first.buttons[0].onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
    expect(search.current).toEqual(query); expect(f.props.spans).toEqual(before); expect(f.nodes.every((node) => !node.focus.mock.calls.length && !node.scrollIntoView.mock.calls.length)).toBe(true);
  });
});


describe('tag pointer exact mounted source', () => {
  it.each(['disconnected', 'replaced', 'unregistered'].flatMap(condition => ['onClick', 'onDoubleClick'].map(delivery => ({ condition, delivery }))))('refuses $delivery from a $condition tag button', ({ condition, delivery }) => {
    const f = fixture(), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, before = structuredClone(f.props.spans);
    f.first.buttons[0].ref(source);
    if (condition === 'disconnected') source.isConnected = false;
    else f.first.buttons[0].ref(condition === 'replaced' ? { isConnected: true } : null);
    f.first.buttons[0][delivery]({ currentTarget: source, target: source });
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.spans).toEqual(before); expect(source.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.removed);
  });
  it.each(['current', 'surviving'].flatMap(lifetime => ['onClick', 'onDoubleClick'].map(delivery => ({ lifetime, delivery }))))('admits $delivery from the exact $lifetime tag button', ({ lifetime, delivery }) => {
    const f = fixture(), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, before = structuredClone(f.props.spans);
    f.first.buttons[0].ref(source);
    if (lifetime === 'surviving') { f.props.selectedTagId = 'c'; const current = f.render(); current.buttons[0].ref(source); f.flush(); }
    f.first.buttons[0][delivery]({ currentTarget: source, target: source });
    expect(delivery === 'onClick' ? f.props.onSelect : f.props.onEdit).toHaveBeenCalledExactlyOnceWith('a'); expect(delivery === 'onClick' ? f.props.onEdit : f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.spans).toEqual(before); expect(source.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.removed);
  });
});

describe('tag pointer latest committed selection', () => {
  const changes = [
    { change: 'selected', initial: undefined, latest: 'a' },
    { change: 'another tag selected', initial: 'a', latest: 'c' },
    { change: 'selection cleared', initial: 'a', latest: undefined },
  ];
  it.each(changes.flatMap(change => ['retained', 'current'].map(delivery => ({ ...change, delivery }))))('toggles the latest selection after $change through a $delivery callback', ({ initial, latest, delivery }) => {
    const f = fixture(), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, before = structuredClone(f.props.spans);
    Object.assign(f.props, { selectedTagId: initial }); const saved = f.render(); saved.buttons[0].ref(source); f.flush();
    Object.assign(f.props, { selectedTagId: latest }); const current = f.render(); current.buttons[0].ref(source); f.flush();
    (delivery === 'retained' ? saved : current).buttons[0].onClick({ currentTarget: source, target: source });
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(latest === 'a' ? undefined : 'a'); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.spans).toEqual(before); expect(source.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.removed);
  });
  it.each([undefined, 'a'])('retains the existing toggle when selection remains %s', (selectedTagId) => {
    const f = fixture(), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, before = structuredClone(f.props.spans);
    Object.assign(f.props, { selectedTagId }); const saved = f.render(); saved.buttons[0].ref(source); f.flush();
    const current = f.render(); current.buttons[0].ref(source); f.flush(); saved.buttons[0].onClick({ currentTarget: source, target: source });
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(selectedTagId === 'a' ? undefined : 'a'); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.spans).toEqual(before); expect(source.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.removed);
  });
});

describe('tag focus exact mounted source', () => {
  it.each(['disconnected', 'replaced', 'unregistered'])('refuses focus from a %s tag button', (condition) => {
    const f = fixture(), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, before = structuredClone(f.props.spans);
    f.first.buttons[0].ref(source);
    if (condition === 'disconnected') source.isConnected = false;
    else f.first.buttons[0].ref(condition === 'replaced' ? { isConnected: true } : null);
    f.first.buttons[0].onFocus({ currentTarget: source }); const current = f.render(); f.flush();
    expect(current.buttons[1].tabIndex).toBe(0); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.spans).toEqual(before); expect(source.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.removed);
  });
  it.each(['current', 'surviving'])('admits focus from the exact %s tag button without selecting', (lifetime) => {
    const f = fixture(), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, before = structuredClone(f.props.spans);
    f.first.buttons[0].ref(source);
    if (lifetime === 'surviving') { f.props.selectedTagId = 'c'; const current = f.render(); current.buttons[0].ref(source); f.flush(); }
    f.first.buttons[0].onFocus({ currentTarget: source }); const current = f.render(); f.flush();
    expect(current.buttons[0].tabIndex).toBe(0); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.spans).toEqual(before); expect(source.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.removed);
  });
  it.each(['spans refreshed', 'unmounted'])('retains focus refusal when the strip is %s', (change) => {
    const f = fixture(), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    f.first.buttons[0].ref(source);
    if (change === 'spans refreshed') { f.props.spans = structuredClone(f.props.spans); const current = f.render(); current.buttons[0].ref(source); f.flush(); }
    else hooks.cleanups.forEach(cleanup => cleanup());
    f.first.buttons[0].onFocus({ currentTarget: source }); const current = f.render(); f.flush();
    expect(current.buttons[1].tabIndex).toBe(0); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(source.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.removed);
  });
});

describe('tag blur remembered source', () => {
  it.each(['different connected source', 'current source', 'different disconnected source'])('preserves removal recovery after blur from the %s', (condition) => {
    const f = fixture(), other = { isConnected: condition !== 'different disconnected source' }; f.first.buttons[0].ref(other);
    f.first.buttons[condition === 'current source' ? 1 : 0].onBlur({ currentTarget: condition === 'current source' ? f.removed : other });
    f.remove(); f.props.spans = f.props.spans.filter(span => span.tag.id !== 'b'); f.props.selectedTagId = 'c';
    const current = f.render(), target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; current.buttons[1].ref(target); f.flush();
    if (condition === 'current source') expect(target.focus).not.toHaveBeenCalled(); else expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body);
  });
});
