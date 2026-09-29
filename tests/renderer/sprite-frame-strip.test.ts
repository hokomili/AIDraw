import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';
import { animationFrameNavigationIndex } from '../../src/renderer/frame-navigation';

const hooks = vi.hoisted(() => ({ refs: [] as Array<{ current: any }>, cursor: 0, effects: [] as Array<() => void> }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useId: () => 'frame-help',
  useRef: (value: unknown) => hooks.refs[hooks.cursor++] ?? (hooks.refs[hooks.cursor - 1] = { current: value }),
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.refs = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });

function fixture() {
  const sprite = createPixelSprite('Walk', 16, 16);
  const frame = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = ['a', 'b', 'c'];
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...frame, id, name: `Frame ${index + 1}`, durationMs: 100 + index * 50 }]));
  return { sprite, palette: createPixelDocument().palette, activeFrameId: 'b', memberships: [], onSelect: vi.fn(), onEditProperties: vi.fn(), onAdd: vi.fn() };
}

type ButtonProps = { ref?(node: any): void; onKeyDown(event: any): void; onFocus(event: any): void; onClick(event?: any): void; onDoubleClick(): void; tabIndex: number };
function render(props: ReturnType<typeof fixture> & { addButtonRef?: { current: HTMLButtonElement | null } }) {
  hooks.cursor = 0; hooks.effects = [];
  const element = SpriteFrameStrip(props);
  const children = element.props.children;
  return { frames: (children[1] as ReactElement<ButtonProps>[]).map((child) => child.props), add: (children[2] as ReactElement<ButtonProps>).props };
}
function key(value: string, modifiers = {}) { return { key: value, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...modifiers }; }

describe('sprite frame strip source interactions', () => {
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
    const focus = vi.fn(); view.frames[2].ref?.({ focus });
    const event = key('ArrowRight'); view.frames[1].onKeyDown(event);
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('c');
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    for (const event of [key('Home', { ctrlKey: true }), key('End', { shiftKey: true }), key('Enter'), key(' ')]) {
      view.frames[1].onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    view.frames[1].onKeyDown(key('F2')); expect(props.onEditProperties).toHaveBeenCalledExactlyOnceWith('b');
    view.frames[0].onClick(); expect(props.onSelect).toHaveBeenLastCalledWith('a');
    view.add.onClick({ altKey: true }); expect(props.onAdd).toHaveBeenCalledExactlyOnceWith(true);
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
    const body = {}; const otherControl = {}; const dom = { body, activeElement: body };
    vi.stubGlobal('document', dom);
    const removed = { isConnected: true }; first.frames[1].onFocus({ currentTarget: removed });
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
    const props = fixture(); const first = render(props); const body = {}; const dom = { body, activeElement: {} }; vi.stubGlobal('document', dom);
    const removed = { isConnected: true }; first.frames[1].onFocus({ currentTarget: removed }); removed.isConnected = false;
    props.sprite.frameIds = ['a', 'c']; props.activeFrameId = 'c'; const next = render(props);
    const replacement = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() }; next.frames[1].ref?.(replacement); hooks.effects.forEach((effect) => effect());
    dom.activeElement = body; props.sprite.frameIds = [...props.sprite.frameIds]; render(props); hooks.effects.forEach((effect) => effect()); expect(replacement.focus).not.toHaveBeenCalled();
  });
});


describe('frame duration deletion focus fallback', () => {
  it('exposes a stable Add frame ref and binds duration fallback to the exact sprite strip', () => {
    const addButtonRef = { current: null }; const view = render({ ...fixture(), addButtonRef });
    expect(view.add.ref).toBe(addButtonRef);
    const canvas = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
    expect(canvas.includes('key={JSON.stringify([document.id, sprite.id])}')).toBe(true);
    expect(canvas.includes('addButtonRef={addFrameRef}')).toBe(true);
    const duration = canvas.slice(canvas.indexOf('{propertiesFrame && propertiesDraft && <SpriteFramePropertiesDialog'), canvas.indexOf('{tagDraft && sprite && <EditorDialog'));
    expect(duration.includes('returnFocusRef={addFrameRef}')).toBe(true);
  });
});
