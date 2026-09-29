import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(), useId: () => 'tag-help',
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useLayoutEffect: (effect: () => void) => { hooks.effects.push(effect); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture() {
  const body = {}; const dom = { body, activeElement: body as unknown }; vi.stubGlobal('document', dom);
  const spans: PixelAnimationTagSpan[] = ['a', 'b', 'c'].map((id, order) => ({ tag: { id, name: `Tag ${id}`, fromFrameId: 'frame', toFrameId: 'frame', direction: 'forward', color: '#123456' }, order, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const add = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn() };
  const props = { spans, activeFrameIndex: 0, selectedTagId: 'b', onSelect: vi.fn(), onEdit: vi.fn(), emptyFocusRef: { current: add as unknown as HTMLButtonElement } };
  const render = () => { hooks.cursor = 0; hooks.effects = []; const root = AnimationTagStrip(props); return { root, buttons: descendants(root).filter((entry) => entry.type === 'button').map((entry) => entry.props) }; };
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
});
