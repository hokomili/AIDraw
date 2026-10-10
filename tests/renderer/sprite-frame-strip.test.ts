import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPixelDocument, createPixelSprite, pixelAnimationTagSpans } from '@aidraw/core';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';
import { animationFrameNavigationIndex } from '../../src/renderer/frame-navigation';
import { animationTagMembershipsForFrames, type AnimationTagFrameMembership } from '../../src/renderer/animation-tag-timeline';

const hooks = vi.hoisted(() => ({ refs: [] as Array<{ current: any }>, cursor: 0, effects: [] as Array<() => void | (() => void)> }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useId: () => 'frame-help',
  useRef: (value: unknown) => hooks.refs[hooks.cursor++] ?? (hooks.refs[hooks.cursor - 1] = { current: value }),
  useState: (initial: unknown) => {
    const index = hooks.cursor++; const slot = hooks.refs[index] ?? (hooks.refs[index] = { current: initial });
    return [slot.current, (value: unknown) => { slot.current = value; }];
  },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.refs = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });

function fixture() {
  const sprite = createPixelSprite('Walk', 16, 16);
  const frame = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = ['a', 'b', 'c'];
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...frame, id, name: `Frame ${index + 1}`, durationMs: 100 + index * 50 }]));
  return { sprite, palette: createPixelDocument().palette, activeFrameId: 'b', memberships: [] as AnimationTagFrameMembership[], onSelect: vi.fn(), onEditProperties: vi.fn(), onAdd: vi.fn() };
}

type ButtonProps = { ref?(node: any): void; onKeyDown(event: any): void; onFocus(event: any): void; onBlur(event: any): void; onClick(event?: any): void; onDoubleClick(event?: any): void; tabIndex: number; 'aria-label': string };
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function render(props: ReturnType<typeof fixture> & { addButtonRef?: { current: HTMLButtonElement | null }; editPending?: boolean }) {
  hooks.cursor = 0; hooks.effects = [];
  const element = SpriteFrameStrip(props);
  const elements = descendants(element);
  return { root: element, frames: elements.filter((child) => child.type === 'button' && child.props.onKeyDown).map((child) => child.props as ButtonProps), add: elements.find((child) => child.props['aria-label'] === 'Add frame')!.props as ButtonProps,
    pages: elements.find((child) => child.props['aria-label'] === 'Animation frame pages')?.props,
    previous: elements.find((child) => child.props['aria-label'] === 'Previous animation frames')?.props,
    next: elements.find((child) => child.props['aria-label'] === 'Next animation frames')?.props };
}
function pointer(button: ButtonProps, kind: 'onClick' | 'onDoubleClick') { const source = { isConnected: true }; button.ref?.(source); button[kind]({ currentTarget: source, target: source }); }
function key(value: string, modifiers = {}) {
  const source = (modifiers as { currentTarget?: any }).currentTarget;
  if (source) {
    const dom: any = typeof document === 'undefined' ? { body: {}, activeElement: source, hasFocus: () => true } : document;
    if (typeof document === 'undefined') vi.stubGlobal('document', dom);
    source.ownerDocument ??= dom; source.ownerDocument.activeElement = source;
  }
  return { key: value, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...modifiers };
}

describe('sprite frame strip source interactions', () => {
  it('finds named frames with a prefix and cycles repeated letters', () => {
    const props = fixture(); props.activeFrameId = 'a'; props.sprite.frames.b.name = 'Idle'; props.sprite.frames.c.name = 'Impact';
    const view = render(props); const nodes = view.frames.map(() => ({ isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }));
    view.frames.forEach((frame, index) => frame.ref?.(nodes[index])); hooks.effects.forEach((effect) => effect());
    const first = key('i', { timeStamp: 1000, currentTarget: nodes[0] }); view.frames[0].onKeyDown(first);
    expect(props.onSelect).toHaveBeenLastCalledWith('b'); expect(first.preventDefault).toHaveBeenCalledOnce();
    view.frames[1].onKeyDown(key('d', { timeStamp: 1100, currentTarget: nodes[1] })); expect(props.onSelect).toHaveBeenLastCalledWith('b');
    view.frames[1].onKeyDown(key('i', { timeStamp: 2000, currentTarget: nodes[1] })); expect(props.onSelect).toHaveBeenLastCalledWith('c');
    view.frames[2].onKeyDown(key('i', { timeStamp: 2100, currentTarget: nodes[2] })); expect(props.onSelect).toHaveBeenLastCalledWith('b');
    expect(nodes[1].focus).toHaveBeenCalledTimes(3); expect(nodes[2].focus).toHaveBeenCalledOnce();
  });
  it('allows uppercase names and consumes unmatched letters without selecting or editing', () => {
    const props = fixture(); props.sprite.frames.c.name = 'Zoom'; const view = render(props);
    const source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; view.frames[1].ref?.(source);
    const target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; view.frames[2].ref?.(target); hooks.effects.forEach((effect) => effect());
    const upper = key('Z', { shiftKey: true, timeStamp: 1000, currentTarget: source }); view.frames[1].onKeyDown(upper);
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('c'); expect(upper.preventDefault).toHaveBeenCalledOnce();
    const miss = key('x', { timeStamp: 2000, currentTarget: target }); view.frames[2].onKeyDown(miss);
    expect(miss.preventDefault).toHaveBeenCalledOnce(); expect(miss.stopPropagation).toHaveBeenCalledOnce();
    expect(props.onSelect).toHaveBeenCalledOnce(); expect(props.onEditProperties).not.toHaveBeenCalled();
  });
  it('restarts a name search after focus leaves the toolbar', () => {
    const props = fixture(); props.sprite.frames.a.name = 'Delta'; props.sprite.frames.b.name = 'Idle'; const view = render(props);
    const source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; const target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; view.frames[1].ref?.(target); view.frames[0].ref?.(source); hooks.effects.forEach((effect) => effect());
    view.frames[0].onKeyDown(key('i', { timeStamp: 1000, currentTarget: source }));
    view.root.props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: {} });
    view.frames[1].onKeyDown(key('d', { timeStamp: 1100, currentTarget: target })); expect(props.onSelect).toHaveBeenLastCalledWith('a');
  });
  it('restarts a prefix after navigation or the shared search timeout', () => {
    const props = fixture(); props.sprite.frames.a.name = 'Move'; props.sprite.frames.b.name = 'Idle'; props.sprite.frames.c.name = 'Impact'; const view = render(props);
    const nodes = view.frames.map(() => ({ isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() })); view.frames.forEach((frame, index) => frame.ref?.(nodes[index])); hooks.effects.forEach((effect) => effect());
    view.frames[0].onKeyDown(key('i', { timeStamp: 1000, currentTarget: nodes[0] })); view.frames[1].onKeyDown(key('m', { timeStamp: 1801, currentTarget: nodes[1] })); expect(props.onSelect).toHaveBeenLastCalledWith('a');
    view.frames[0].onKeyDown(key('i', { timeStamp: 2000, currentTarget: nodes[0] })); view.frames[1].onKeyDown(key('Home', { timeStamp: 2050, currentTarget: nodes[1] })); view.frames[0].onKeyDown(key('m', { timeStamp: 2100, currentTarget: nodes[0] }));
    expect(props.onSelect).toHaveBeenLastCalledWith('a');
  });
  it('leaves handled, composing and modified letters to their current owner', () => {
    const props = fixture(); props.sprite.frames.b.name = 'Idle'; const view = render(props); const source = { isConnected: true }; view.frames[0].ref?.(source); hooks.effects.forEach((effect) => effect());
    for (const change of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      const event = key('i', { timeStamp: 1000, currentTarget: source, ...change }); view.frames[0].onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(props.onSelect).not.toHaveBeenCalled();
  });
  it('matches default ordinal frame names', () => {
    const props = fixture(); const view = render(props);
    const source = { isConnected: true }; view.frames[0].ref?.(source);
    const target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; view.frames[1].ref?.(target); hooks.effects.forEach((effect) => effect());
    view.frames[0].onKeyDown(key('f', { timeStamp: 1000, currentTarget: source })); expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('b');
  });
  it.each([
    ['ArrowRight', 'disconnected'], ['i', 'disconnected'], ['F2', 'disconnected'],
    ['ArrowRight', 'replaced ref'], ['i', 'replaced ref'], ['F2', 'replaced ref'],
  ])('ignores %s from a %s frame button and preserves the current query', (name, condition) => {
    const props = fixture(); props.activeFrameId = 'a'; props.sprite.frames.b.name = 'Idle'; const before = structuredClone(props.sprite); const view = render(props);
    const nodes = view.frames.map(() => ({ isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() })); view.frames.forEach((frame, index) => frame.ref?.(nodes[index])); hooks.effects.forEach((effect) => effect());
    view.frames[0].onKeyDown(key('i', { timeStamp: 1000, currentTarget: nodes[0] }));
    const search = hooks.refs.find((ref) => typeof ref.current?.query === 'string')!; const query = { ...search.current };
    props.onSelect.mockClear(); nodes.forEach((node) => { node.focus.mockClear(); node.scrollIntoView.mockClear(); });
    if (condition === 'disconnected') nodes[0].isConnected = false; else view.frames[0].ref?.({ isConnected: true });
    const event = key(name, { timeStamp: 1100, currentTarget: nodes[0] }); view.frames[0].onKeyDown(event);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onEditProperties).not.toHaveBeenCalled();
    expect(search.current).toEqual(query); expect(props.sprite).toEqual(before); expect(nodes.every((node) => !node.focus.mock.calls.length && !node.scrollIntoView.mock.calls.length)).toBe(true);
  });
  it('keeps pending Add focusable while retaining frame selection', () => {
    const props = { ...fixture(), editPending: true }; const view = render(props);
    expect(view.add).toMatchObject({ 'aria-disabled': true, 'aria-busy': true });
    expect(view.add).not.toHaveProperty('disabled', true);
    view.add.onClick({ altKey: true }); expect(props.onAdd).not.toHaveBeenCalled();
    pointer(view.frames[0], 'onClick'); expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('a');
    props.editPending = false; const addSource = { isConnected: true }; render(props).add.onClick({ altKey: true, currentTarget: addSource }); expect(props.onAdd).toHaveBeenCalledExactlyOnceWith(true, addSource);
  });
  it('preserves deliberate timeline scrolling through artwork refreshes but reveals a newly selected frame', () => {
    const props = fixture(); let view = render(props); const selected = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    view.frames[1].ref?.(selected); hooks.effects.forEach((effect) => effect()); expect(selected.scrollIntoView).toHaveBeenCalledOnce(); selected.scrollIntoView.mockClear();
    props.sprite = structuredClone(props.sprite); props.sprite.revision += 1; props.sprite.frames.b.name = 'Updated artwork';
    view = render(props); hooks.effects.forEach((effect) => effect()); expect(selected.scrollIntoView).not.toHaveBeenCalled(); expect(props.onSelect).not.toHaveBeenCalled();
    props.activeFrameId = 'c'; view = render(props); const next = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    view.frames[2].ref?.(next); hooks.effects.forEach((effect) => effect()); expect(next.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    props.sprite = { ...props.sprite, id: 'another-sprite' }; render(props); hooks.effects.forEach((effect) => effect()); expect(next.scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it('reveals an already-selected boundary frame on explicit keyboard navigation', () => {
    const props = fixture(); props.activeFrameId = 'a'; const view = render(props);
    const node = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; view.frames[0].ref?.(node);
    hooks.effects.forEach((effect) => effect()); node.scrollIntoView.mockClear();
    view.frames[0].onKeyDown(key('Home', { currentTarget: node }));
    expect(node.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
  });

  it('has one current-frame tab stop plus Add, and exposes duration editing without a pointer', () => {
    const props = fixture();
    const markup = renderToStaticMarkup(createElement(SpriteFrameStrip, props));
    expect(markup).toContain('aria-label="Animation frames"');
    expect((markup.match(/tabindex="0"/gu) ?? [])).toHaveLength(1);
    expect((markup.match(/tabindex="-1"/gu) ?? [])).toHaveLength(2);
    expect(markup).toContain('Frame 2, 150 milliseconds.');
    expect(markup).toContain('F2 edits the focused frame name and duration');
    expect(markup).toContain('Selecting a frame pauses preview');
    expect(markup).toContain('aria-label="Add frame"');
  });

  it('navigates bounded frames, selects exact IDs and leaves modified keys/native activation alone', () => {
    const props = fixture(); const view = render(props);
    const source = { isConnected: true }; view.frames[1].ref?.(source);
    const focus = vi.fn(); view.frames[2].ref?.({ focus, isConnected: true });
    const event = key('ArrowRight', { currentTarget: source }); view.frames[1].onKeyDown(event);
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('c');
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    for (const event of [key('Home', { ctrlKey: true, currentTarget: source }), key('End', { shiftKey: true, currentTarget: source }), key('Enter', { currentTarget: source }), key(' ', { currentTarget: source })]) {
      view.frames[1].onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    view.frames[1].onKeyDown(key('F2', { currentTarget: source })); expect(props.onEditProperties).toHaveBeenCalledExactlyOnceWith('b');
    pointer(view.frames[0], 'onClick'); expect(props.onSelect).toHaveBeenLastCalledWith('a');
    const addSource = { isConnected: true }; view.add.onClick({ altKey: true, currentTarget: addSource }); expect(props.onAdd).toHaveBeenCalledExactlyOnceWith(true, addSource);
  });

  it('exposes an authored name in the frame label and tooltip while keeping ordinal defaults concise', () => {
    const props = fixture(); props.sprite.frames.b.name = '呼吸 / Idle';
    const markup = renderToStaticMarkup(createElement(SpriteFrameStrip, props));
    expect(markup).toContain('aria-label="Frame 2: 呼吸 / Idle, 150 milliseconds.');
    expect(markup).toContain('title="Frame 2: 呼吸 / Idle.');
    expect(markup).toContain('aria-label="Frame 1, 100 milliseconds.');
    expect(markup).not.toContain('Frame 1: Frame 1');
  });

  it('recovers focus after a focused frame is removed without stealing it from another control', () => {
    const props = fixture(); const first = render(props);
    const body = {}; const otherControl = {}; const dom = { body, activeElement: body, hasFocus: () => true };
    vi.stubGlobal('document', dom);
    const removed = { isConnected: true }; first.frames[1].ref?.(removed); first.frames[1].onFocus({ currentTarget: removed });
    removed.isConnected = false;
    props.sprite.frameIds = ['a', 'c']; props.activeFrameId = 'c';
    const next = render(props); const replacement = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    next.frames[1].ref?.(replacement);
    for (const effect of hooks.effects) effect();
    expect(replacement.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    replacement.focus.mockClear(); dom.activeElement = otherControl;
    for (const effect of hooks.effects) effect();
    expect(replacement.focus).not.toHaveBeenCalled();
  });

  it('clamps ordered navigation, handles a deleted selection, and never addresses an empty frame list', () => {
    expect(animationFrameNavigationIndex('ArrowLeft', 0, 3)).toBe(0);
    expect(animationFrameNavigationIndex('ArrowRight', 2, 3)).toBe(2);
    expect(animationFrameNavigationIndex('Home', 2, 3)).toBe(0);
    expect(animationFrameNavigationIndex('End', 0, 3)).toBe(2);
    expect(animationFrameNavigationIndex('ArrowRight', -1, 3)).toBe(1);
    expect(animationFrameNavigationIndex('ArrowLeft', -1, 3)).toBe(0);
    expect(animationFrameNavigationIndex('End', 0, 0)).toBeUndefined();
    expect(animationFrameNavigationIndex('Enter', 0, 3)).toBeUndefined();
  });
  it('retires recovery before another control later releases focus', () => {
    const props = fixture(); const first = render(props); const body = {}; const dom = { body, activeElement: {}, hasFocus: () => true }; vi.stubGlobal('document', dom);
    const removed = { isConnected: true }; first.frames[1].ref?.(removed); first.frames[1].onFocus({ currentTarget: removed }); removed.isConnected = false;
    props.sprite.frameIds = ['a', 'c']; props.activeFrameId = 'c'; const next = render(props);
    const replacement = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; next.frames[1].ref?.(replacement); hooks.effects.forEach((effect) => effect());
    dom.activeElement = body; props.sprite.frameIds = [...props.sprite.frameIds]; render(props); hooks.effects.forEach((effect) => effect()); expect(replacement.focus).not.toHaveBeenCalled();
  });
});

describe('bounded animation frame pages', () => {
  function longFixture(count = 130) {
    const props = fixture(); const frame = props.sprite.frames.a;
    props.sprite.frameIds = Array.from({ length: count }, (_, i) => `frame-${i}`);
    props.sprite.frames = Object.fromEntries(props.sprite.frameIds.map((id, index) => [id, { ...frame, id, name: `Frame ${index + 1}`, durationMs: 100 + index }]));
    props.activeFrameId = 'frame-0'; props.onSelect = vi.fn((id: string) => { props.activeFrameId = id; });
    return props;
  }
  function focusFixture(index: number) {
    const props = longFixture(); props.activeFrameId = `frame-${index}`;
    const body = {}; const dom = { body, activeElement: body as unknown, hasFocus: () => true }; vi.stubGlobal('document', dom);
    const first = render(props); const source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    first.frames[index % 64].ref?.(source); first.frames[index % 64].onFocus({ currentTarget: source }); dom.activeElement = source;
    hooks.effects.forEach((effect) => effect());
    return { props, dom, first, source, detach: () => { source.isConnected = false; first.frames[index % 64].ref?.(null); dom.activeElement = body; } };
  }
  it('mounts at most 64 frame controls around the current frame of a long animation', () => {
    const props = longFixture(4097); props.activeFrameId = 'frame-3000';
    const view = render(props); expect(view.frames).toHaveLength(64);
    expect(view.frames.filter((frame) => frame.tabIndex === 0)).toHaveLength(1);
    expect(view.frames[56].tabIndex).toBe(0); expect(view.previous).toBeDefined(); expect(view.next).toBeDefined();
  });

  it('selects neighboring pages and retains global ordinals, properties editing and Add', () => {
    const props = longFixture(); let view = render(props); expect(view.previous['aria-disabled']).toBe(true); expect(view.previous.disabled).not.toBe(true); view.previous.onClick(); expect(props.onSelect).not.toHaveBeenCalled();
    view.next.onClick(); expect(props.activeFrameId).toBe('frame-64'); view = render(props);
    expect(view.frames[0]['aria-label']).toContain('Frame 65, 164 milliseconds'); pointer(view.frames[0], 'onDoubleClick'); expect(props.onEditProperties).toHaveBeenCalledWith('frame-64');
    view.next.onClick(); view = render(props); expect(view.frames).toHaveLength(2); expect(view.next['aria-disabled']).toBe(true); expect(view.next.disabled).not.toBe(true); expect(view.frames[1]['aria-label']).toContain('Frame 130, 229 milliseconds');
    const addSource = { isConnected: true }; view.add.onClick({ altKey: true, currentTarget: addSource }); expect(props.onAdd).toHaveBeenCalledWith(true, addSource); view.previous.onClick(); expect(props.activeFrameId).toBe('frame-64');
  });

  it.each(['focus', 'browse', 'unused'])('preserves page controls after %s when the sprite shrinks to one page', (use) => {
    const props = longFixture(); const before = render(props);
    if (use === 'focus') before.pages.onFocus();
    if (use === 'browse') before.next.onClick();
    props.onSelect.mockClear();
    props.sprite = { ...props.sprite, frameIds: props.sprite.frameIds.slice(0, 1) }; props.activeFrameId = props.sprite.frameIds[0];
    const after = render(props); hooks.effects.forEach((effect) => effect());
    if (use === 'unused') { expect(after.pages).toBeUndefined(); return; }
    expect(after.previous).toMatchObject({ 'aria-disabled': true }); expect(after.previous.disabled).not.toBe(true);
    expect(after.next).toMatchObject({ 'aria-disabled': true }); expect(after.next.disabled).not.toBe(true);
    after.previous.onClick(); after.next.onClick(); expect(props.onSelect).not.toHaveBeenCalled();
    expect(after.frames).toHaveLength(1);
  });

  it.each([{ index: 63, key: 'ArrowRight', target: 64 }, { index: 64, key: 'ArrowLeft', target: 63 }, { index: 64, key: 'Home', target: 0 }, { index: 63, key: 'End', target: 129 }])('keeps $key focus across pages from frame $index', ({ index, key: name, target }) => {
    const f = focusFixture(index); const event = key(name, { currentTarget: f.source }); f.first.frames[index % 64].onKeyDown(event);
    expect(f.props.activeFrameId).toBe(`frame-${target}`); f.detach(); const next = render(f.props);
    const node = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; next.frames[target % 64].ref?.(node);
    hooks.effects.forEach((effect) => effect()); expect(node.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(node.scrollIntoView).toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });

  it.each(['focus moved', 'selection changed', 'sprite refreshed'])('retires a page focus request after %s', (reason) => {
    const f = focusFixture(63); f.first.frames[63].onKeyDown(key('ArrowRight', { currentTarget: f.source }));
    if (reason === 'focus moved') f.first.frames[63].onBlur({ currentTarget: f.source });
    f.detach();
    if (reason === 'focus moved') f.dom.activeElement = {};
    if (reason === 'selection changed') f.props.activeFrameId = 'frame-65';
    if (reason === 'sprite refreshed') f.props.sprite = structuredClone(f.props.sprite);
    const next = render(f.props); const node = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    next.frames[reason === 'selection changed' ? 1 : 0].ref?.(node); hooks.effects.forEach((effect) => effect()); expect(node.focus).not.toHaveBeenCalled();
    f.dom.activeElement = f.dom.body; f.props.sprite = structuredClone(f.props.sprite); render(f.props); hooks.effects.forEach((effect) => effect()); expect(node.focus).not.toHaveBeenCalled();
  });

  it('retires old-source and unmounted navigation, edit, page and Add controls', () => {
    const props = longFixture(); const first = render(props); const source = { isConnected: true, scrollIntoView: vi.fn() }; first.frames[0].ref?.(source); hooks.effects.forEach((effect) => effect()); props.sprite = structuredClone(props.sprite);
    const next = render(props); const cleanups = hooks.effects.map((effect) => effect());
    first.frames[0].onClick({ currentTarget: source }); first.frames[0].onDoubleClick({ currentTarget: source }); first.next.onClick(); first.add.onClick({ altKey: true });
    expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onEditProperties).not.toHaveBeenCalled(); expect(props.onAdd).not.toHaveBeenCalled();
    for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup();
    next.frames[0].onKeyDown(key('End')); next.next.onClick(); next.add.onClick({ altKey: true }); expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onAdd).not.toHaveBeenCalled();
  });

  it('omits paging controls for a single complete page', () => {
    const view = render(longFixture(64)); expect(view.frames).toHaveLength(64); expect(view.previous).toBeUndefined(); expect(view.next).toBeUndefined();
  });

  it('keeps global tag membership aligned on later pages', () => {
    const props = longFixture(); props.activeFrameId = 'frame-64';
    props.sprite.tags = [{ id: 'jump', name: 'Jump', fromFrameId: 'frame-64', toFrameId: 'frame-64', direction: 'forward', color: '#123456' }];
    props.memberships = animationTagMembershipsForFrames(pixelAnimationTagSpans(props.sprite), props.sprite.frameIds.length);
    const view = render(props); expect(view.frames[0]['aria-label']).toContain('Jump (tag 1, F65–F65)'); expect(view.frames[1]['aria-label']).toContain('No animation tag membership.');
  });
});


describe('frame duration deletion focus fallback', () => {
  it('exposes a stable Add frame ref and binds duration fallback to the exact sprite strip', () => {
    const addButtonRef = { current: null }; const view = render({ ...fixture(), addButtonRef });
    expect(view.add.ref).toBe(addButtonRef);
    const canvas = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
    expect(canvas.includes('key={JSON.stringify([\'frames\', document.id, sprite.id])}')).toBe(true);
    expect(canvas.includes('addButtonRef={addFrameRef}')).toBe(true);
    const duration = canvas.slice(canvas.indexOf('{propertiesFrame && propertiesDraft && <SpriteFramePropertiesDialog'), canvas.indexOf('{tagDraft && sprite && <EditorDialog'));
    expect(duration.includes('returnFocusRef={addFrameRef}')).toBe(true);
  });
});


describe('frame pointer exact mounted source', () => {
  it.each(['disconnected', 'replaced', 'unregistered'].flatMap(condition => ['onClick', 'onDoubleClick'].map(delivery => ({ condition, delivery }))))('refuses $delivery from a $condition frame button', ({ condition, delivery }) => {
    const props = fixture(), before = structuredClone(props.sprite), view = render(props), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    view.frames[0].ref?.(source); hooks.effects.forEach(effect => effect());
    if (condition === 'disconnected') source.isConnected = false;
    else view.frames[0].ref?.(condition === 'replaced' ? { isConnected: true } : null);
    view.frames[0][delivery as 'onClick' | 'onDoubleClick']({ currentTarget: source, target: source });
    expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onEditProperties).not.toHaveBeenCalled(); expect(props.onAdd).not.toHaveBeenCalled(); expect(props.sprite).toEqual(before); expect(source.focus).not.toHaveBeenCalled();
  });
  it.each(['current', 'surviving'].flatMap(lifetime => ['onClick', 'onDoubleClick'].map(delivery => ({ lifetime, delivery }))))('admits $delivery from the exact $lifetime frame button', ({ lifetime, delivery }) => {
    const props = fixture(), view = render(props), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, before = structuredClone(props.sprite);
    view.frames[0].ref?.(source); hooks.effects.forEach(effect => effect());
    if (lifetime === 'surviving') { props.activeFrameId = 'c'; const current = render(props); current.frames[0].ref?.(source); hooks.effects.forEach(effect => effect()); }
    view.frames[0][delivery as 'onClick' | 'onDoubleClick']({ currentTarget: source, target: source });
    expect(delivery === 'onClick' ? props.onSelect : props.onEditProperties).toHaveBeenCalledExactlyOnceWith('a'); expect(delivery === 'onClick' ? props.onEditProperties : props.onSelect).not.toHaveBeenCalled(); expect(props.onAdd).not.toHaveBeenCalled(); expect(props.sprite).toEqual(before); expect(source.focus).not.toHaveBeenCalled();
  });
});

describe('frame focus exact mounted source', () => {
  it.each(['disconnected', 'replaced', 'unregistered', 'sprite refreshed'])('refuses recovery from a %s frame focus callback', (condition) => {
    const props = fixture(), before = structuredClone(props.sprite), body = {}, dom = { body, activeElement: body, hasFocus: () => true }; vi.stubGlobal('document', dom);
    const view = render(props), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    view.frames[0].ref?.(source); view.frames[1].ref?.(target); hooks.effects.forEach(effect => effect());
    if (condition === 'disconnected') source.isConnected = false;
    else if (condition === 'replaced') view.frames[0].ref?.({ isConnected: true });
    else if (condition === 'unregistered') view.frames[0].ref?.(null);
    else { props.sprite = structuredClone(props.sprite); const current = render(props); current.frames[0].ref?.(source); current.frames[1].ref?.(target); hooks.effects.forEach(effect => effect()); }
    view.frames[0].onFocus({ currentTarget: source }); source.isConnected = false;
    props.sprite = structuredClone(props.sprite); const current = render(props); current.frames[1].ref?.(target); hooks.effects.forEach(effect => effect());
    expect(target.focus).not.toHaveBeenCalled(); expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onEditProperties).not.toHaveBeenCalled(); expect(props.onAdd).not.toHaveBeenCalled(); expect(props.sprite).toEqual(before); expect(props.activeFrameId).toBe('b'); expect(dom.activeElement).toBe(body);
  });
  it.each(['current', 'surviving'])('recovers after the exact %s focused frame is retired', (lifetime) => {
    const props = fixture(), before = structuredClone(props.sprite), body = {}, dom = { body, activeElement: body as unknown, hasFocus: () => true }; vi.stubGlobal('document', dom);
    const view = render(props), source = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }, target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
    view.frames[0].ref?.(source); hooks.effects.forEach(effect => effect());
    if (lifetime === 'surviving') { props.activeFrameId = 'c'; const current = render(props); current.frames[0].ref?.(source); hooks.effects.forEach(effect => effect()); }
    dom.activeElement = source; view.frames[0].onFocus({ currentTarget: source }); source.isConnected = false; dom.activeElement = body;
    props.sprite = structuredClone(props.sprite); const current = render(props); current.frames[lifetime === 'surviving' ? 2 : 1].ref?.(target); hooks.effects.forEach(effect => effect());
    expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onEditProperties).not.toHaveBeenCalled(); expect(props.onAdd).not.toHaveBeenCalled(); expect(props.sprite).toEqual(before); expect(props.activeFrameId).toBe(lifetime === 'surviving' ? 'c' : 'b');
  });
});

describe('frame blur remembered source', () => {
  it.each(['different connected source', 'current source', 'different disconnected source'])('preserves removal recovery after blur from the %s', (condition) => {
    const props = fixture(), body = {}, dom = { body, activeElement: body, hasFocus: () => true }; vi.stubGlobal('document', dom);
    const view = render(props), source = { isConnected: true, scrollIntoView: vi.fn() }, other = { isConnected: condition !== 'different disconnected source' }; view.frames[0].ref?.(other); view.frames[1].ref?.(source); hooks.effects.forEach(effect => effect()); view.frames[1].onFocus({ currentTarget: source });
    view.frames[condition === 'current source' ? 1 : 0].onBlur({ currentTarget: condition === 'current source' ? source : other }); source.isConnected = false; view.frames[1].ref?.(null);
    props.sprite = structuredClone(props.sprite); props.sprite.frameIds = ['a', 'c']; props.activeFrameId = 'c';
    const current = render(props), target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; current.frames[1].ref?.(target); hooks.effects.forEach(effect => effect());
    if (condition === 'current source') expect(target.focus).not.toHaveBeenCalled(); else expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onEditProperties).not.toHaveBeenCalled(); expect(props.onAdd).not.toHaveBeenCalled(); expect(dom.activeElement).toBe(body);
  });
});
