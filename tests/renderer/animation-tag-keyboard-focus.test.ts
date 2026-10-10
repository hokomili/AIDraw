import { createPixelDocument, pixelAnimationTagSpans, type PixelSprite } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'tag-focus-help',
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; const slot = hooks.values[index] ?? (hooks.values[index] = { value: typeof initial === 'function' ? initial() : initial }); return [slot.value, (value: any) => { slot.value = typeof value === 'function' ? value(slot.value) : value; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_TAG_KEYBOARD_FOCUS_SUBJECT === 'parent';
const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'F2', 'i', 'Z', 'x', 'PageUp', 'PageDown'] as const;
const owners = ['background document', 'another control', 'document body'] as const;
type Key = typeof keys[number];
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const destinations: Partial<Record<Key, string>> = { ArrowLeft: 'tag-62', ArrowRight: 'tag-64', Home: 'tag-0', End: 'tag-129', i: 'tag-64', Z: 'tag-66', PageDown: 'tag-127' };
function fixture() {
  const document = createPixelDocument('sprite', 'Tag focus ownership'), sprite = document.pixelAssets[document.activeAssetId] as PixelSprite, first = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = Array.from({ length: 130 }, (_, index) => 'frame-' + index);
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...structuredClone(first), id, name: 'Frame ' + (index + 1), durationMs: 100 + index }]));
  sprite.tags = Array.from({ length: 130 }, (_, index) => ({ id: 'tag-' + index, name: index === 64 ? 'Idle' : index === 65 ? 'Impact' : index === 66 ? 'Zoom' : 'Tag ' + (index + 1), fromFrameId: sprite.frameIds[index % 64], toFrameId: sprite.frameIds[index % 64 + 65], direction: (['forward', 'reverse', 'ping-pong'] as const)[index % 3], color: '#123456' }));
  const props = { spans: pixelAnimationTagSpans(sprite), activeFrameIndex: 63, selectedTagId: 'tag-63', onSelect: vi.fn(), onEdit: vi.fn() };
  const body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const nodes = new Map<string, any>(); let published = new Map<string, any>();
  const makeNode = (id: string) => { const node: any = { isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; node.focus.mockImplementation(() => { dom.activeElement = node; published.get(id)?.onFocus({ currentTarget: node }); }); return node; };
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const tree = AnimationTagStrip(props), next = new Map<string, any>();
    for (const child of elements(tree)) if (child.type === 'button' && child.props.onKeyDown) next.set(String(child.key), child.props);
    for (const [id, button] of published) if (!next.has(id)) { const source = nodes.get(id); source.isConnected = false; button.ref(null); if (dom.activeElement === source) dom.activeElement = body; }
    published = next; for (const [id, button] of published) { if (!nodes.get(id)?.isConnected) nodes.set(id, makeNode(id)); button.ref(nodes.get(id)); }
    hooks.effects.splice(0).forEach(effect => effect()); return tree;
  };
  render(); const source = nodes.get('tag-63'); dom.activeElement = source; published.get('tag-63').onFocus({ currentTarget: source });
  const roving = hooks.values.find(value => value?.value === 'tag-63');
  nodes.forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); });
  const press = (key: Key) => { const event = { key, currentTarget: source, target: source, nativeEvent: { isComposing: false }, defaultPrevented: false, shiftKey: key === 'Z', ctrlKey: false, altKey: false, metaKey: false, timeStamp: 1000, preventDefault: vi.fn(), stopPropagation: vi.fn() }; published.get('tag-63').onKeyDown(event); return event; };
  const local = () => ({ selectedTagId: props.selectedTagId, activeFrameIndex: props.activeFrameIndex, spans: props.spans, rovingTagId: roving.value });
  const query = () => hooks.values.find(value => typeof value?.current?.query === 'string')?.current;
  return { document, props, dom, body, other, nodes, source, press, render, local, query };
}
function verify(f: ReturnType<typeof fixture>, key: Key, accepted: boolean, event: ReturnType<ReturnType<typeof fixture>['press']>, before: ReturnType<ReturnType<typeof fixture>['local']>, query: unknown) {
  const id = accepted ? destinations[key] : undefined;
  expect(event.preventDefault.mock.calls.length).toBe(accepted ? 1 : 0); expect(event.stopPropagation.mock.calls.length).toBe(accepted ? 1 : 0);
  expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit.mock.calls).toEqual(accepted && key === 'F2' ? [['tag-63']] : []);
  expect(f.props.spans).toEqual(before.spans); expect(f.props.selectedTagId).toBe(before.selectedTagId); expect(f.props.activeFrameIndex).toBe(before.activeFrameIndex);
  expect(f.local().rovingTagId).toBe(id ?? before.rovingTagId);
  if (!accepted) { expect(f.local()).toEqual(before); expect(f.query()).toEqual(query); expect([...f.nodes.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true); }
  if (accepted && id && f.nodes.get(id)?.isConnected) { expect(f.nodes.get(id).focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.nodes.get(id).scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); }
}
describe('animation tag keyboard focus ownership', () => {
  for (const key of keys) {
    it.each(owners)('refuses ' + key + ' after %s loses source ownership', owner => {
      const f = fixture(), before = structuredClone(f.local()), document = structuredClone(f.document), query = structuredClone(f.query());
      if (owner === 'background document') f.dom.hasFocus.mockReturnValue(false); else f.dom.activeElement = owner === 'another control' ? f.other : f.body;
      const active = f.dom.activeElement, accepted = parentSubject && key !== 'PageUp' && key !== 'PageDown';
      const event = f.press(key); verify(f, key, accepted, event, before, query); if (!accepted) expect(f.dom.activeElement).toBe(active); expect(f.document).toEqual(document);
      if (!accepted) { f.dom.hasFocus.mockReturnValue(true); f.dom.activeElement = f.body; f.render(); expect(f.local()).toEqual(before); expect([...f.nodes.values()].every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true); }
      expect(f.document).toEqual(document);
    });
    it('keeps foreground ' + key + ' on the current source', () => {
      const f = fixture(), before = structuredClone(f.local()), document = structuredClone(f.document), query = structuredClone(f.query());
      const event = f.press(key); verify(f, key, true, event, before, query);
      if (destinations[key] && !f.nodes.get(destinations[key]!)?.isConnected) { f.render(); const target = f.nodes.get(destinations[key]!); expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' }); expect(f.dom.activeElement).toBe(target); }
      expect(f.document).toEqual(document);
    });
  }
});
