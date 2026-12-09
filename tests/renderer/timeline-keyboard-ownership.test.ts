import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';
import { CelExposureGrid } from '../../src/renderer/components/CelExposureGrid';

vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useId: () => 'timeline-help',
  useRef: (current: unknown) => ({ current }),
  useState: (value: unknown) => [typeof value === 'function' ? value() : value, vi.fn()],
  useMemo: (callback: () => unknown) => callback(),
  useLayoutEffect: () => undefined,
}));

function elements(node: ReactNode): ReactElement<Record<string, any>>[] {
  const result: ReactElement<Record<string, any>>[] = [];
  Children.forEach(node, (child) => {
    if (isValidElement<Record<string, any>>(child)) { result.push(child); result.push(...elements(child.props.children)); }
  });
  return result;
}
function key(key: string, overrides: Record<string, unknown> = {}) {
  return { key, defaultPrevented: false, nativeEvent: { isComposing: false }, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
}
function bindSource(button: ReactElement<Record<string, any>>): ReactElement<Record<string, any>> {
  const props = button.props;
  let source: any = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
  // The strip only acts on keys from the focused button in a focused document.
  source.ownerDocument = { hasFocus: () => true, get activeElement() { return source; } };
  props.ref?.(source);
  return { ...button, props: { ...props,
    ref: (node: any) => { source = node; props.ref?.(node); },
    onClick: props.onClick ? (event: Record<string, any> = {}) => props.onClick({ ...event, currentTarget: event.currentTarget ?? source }) : undefined,
    onKeyDown: (event: Record<string, any>) => props.onKeyDown({ ...event, currentTarget: event.currentTarget ?? source }),
  } };
}
function fixture() {
  const sprite = createPixelSprite('Walk', 16, 16);
  const firstFrame = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = ['a', 'b']; sprite.frames = Object.fromEntries(sprite.frameIds.map((id) => [id, { ...firstFrame, id }]));
  const onSelect = vi.fn(); const onEdit = vi.fn(); const onClose = vi.fn();
  const frames = elements(SpriteFrameStrip({ sprite, palette: createPixelDocument().palette, activeFrameId: 'a', memberships: [], onSelect, onEditProperties: onEdit, onAdd: vi.fn() })).filter((entry) => entry.type === 'button' && entry.props.onKeyDown);
  const tags = elements(AnimationTagStrip({ spans: ['tag-a', 'tag-b'].map((id, order) => ({ tag: { id, name: 'Loop', fromFrameId: 'a', toFrameId: 'b', direction: 'forward', color: '#123456' }, order, fromIndex: 0, toIndex: 1, frameCount: 2 })), activeFrameIndex: 0, onSelect, onEdit })).filter((entry) => entry.type === 'button');
  const grid = CelExposureGrid({ sprite, activeFrameId: 'a', onSelect, onToggleLink: vi.fn(), onClose });
  const cells = elements(grid).filter((entry) => entry.props.role === 'gridcell');
  return { frames: frames.map(bindSource), tags: tags.map(bindSource), grid, cells: cells.map(bindSource), onSelect, onEdit, onClose };
}

describe('timeline keyboard event ownership', () => {
  it.each(['frames', 'tags', 'cells'] as const)('%s leaves handled and composing navigation/edit keys untouched', (control) => {
    const f = fixture(); const button = f[control][0];
    for (const overrides of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }]) {
      for (const name of ['ArrowRight', 'Home', 'End', 'F2']) {
        const event = key(name, overrides); button.props.onKeyDown(event);
        expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
      }
    }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEdit).not.toHaveBeenCalled();
  });
  it('leaves composing Escape to the input method instead of closing the cel panel', () => {
    const f = fixture(); const event = key('Escape', { nativeEvent: { isComposing: true } }); f.grid.props.onKeyDown(event as any);
    expect(f.onClose).not.toHaveBeenCalled(); expect(event.preventDefault).not.toHaveBeenCalled();
  });
  it('preserves modified tag/frame keys and ordinary native button activation', () => {
    const f = fixture();
    for (const group of [f.frames, f.tags]) for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey']) for (const name of ['ArrowRight', 'Home', 'F2']) {
      const event = key(name, { [modifier]: true }); group[0].props.onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    for (const group of [f.frames, f.tags, f.cells]) for (const name of ['Enter', ' ', 'Tab']) {
      const event = key(name); group[0].props.onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(f.onSelect).not.toHaveBeenCalled(); expect(f.onEdit).not.toHaveBeenCalled();
  });
  it('consumes ordinary tag navigation/edit without selecting during focus-only movement', () => {
    const f = fixture(); const focus = vi.fn(); const next: any = { focus, scrollIntoView: vi.fn(), isConnected: true };
    next.ownerDocument = { hasFocus: () => true, get activeElement() { return next; } }; f.tags[1].props.ref(next);
    const move = key('ArrowRight'); f.tags[0].props.onKeyDown(move);
    expect(focus).toHaveBeenCalledOnce(); expect(f.onSelect).not.toHaveBeenCalled();
    expect(move.preventDefault).toHaveBeenCalledOnce(); expect(move.stopPropagation).toHaveBeenCalledOnce();
    const edit = key('F2'); f.tags[1].props.onKeyDown(edit);
    expect(f.onEdit).toHaveBeenCalledExactlyOnceWith('tag-b'); expect(edit.stopPropagation).toHaveBeenCalledOnce();
    f.tags[0].props.onClick(); expect(f.onSelect).toHaveBeenCalledExactlyOnceWith('tag-a');
  });
  it('retains exact ordinary frame and whole-grid Control/Command navigation', () => {
    const f = fixture(); f.frames[0].props.onKeyDown(key('ArrowRight')); expect(f.onSelect).toHaveBeenLastCalledWith('b');
    f.frames[0].props.onKeyDown(key('F2')); expect(f.onEdit).toHaveBeenCalledExactlyOnceWith('a');
    for (const modifier of ['ctrlKey', 'metaKey']) {
      const event = key('End', { [modifier]: true }); f.cells[0].props.onKeyDown(event); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(f.onSelect).toHaveBeenLastCalledWith('b', expect.any(String));
      const arrow = key('ArrowRight', { [modifier]: true }); f.cells[0].props.onKeyDown(arrow); expect(arrow.preventDefault).not.toHaveBeenCalled();
    }
    const close = key('Escape'); f.grid.props.onKeyDown(close as any); expect(f.onClose).toHaveBeenCalledOnce(); expect(close.stopPropagation).toHaveBeenCalledOnce();
  });
  it('leaves combined Control+Command grid navigation and shifted Escape unclaimed', () => {
    const f = fixture();
    for (const name of ['Home', 'End']) {
      const event = key(name, { ctrlKey: true, metaKey: true }); f.cells[0].props.onKeyDown(event);
      expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    }
    expect(f.onSelect).not.toHaveBeenCalled();
    const close = key('Escape', { shiftKey: true }); f.grid.props.onKeyDown(close as any);
    expect(f.onClose).not.toHaveBeenCalled(); expect(close.preventDefault).not.toHaveBeenCalled();
  });
});
