import { createPixelDocument, pixelAnimationTagSpans, type PixelSprite } from '@aidraw/core';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'tag-memory-help',
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; const slot = hooks.values[index] ?? (hooks.values[index] = { value: typeof initial === 'function' ? initial() : initial }); return [slot.value, (value: any) => { slot.value = typeof value === 'function' ? value(slot.value) : value; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; hooks.effects.push(() => { previous?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; }); },
}));
afterEach(() => { hooks.values.forEach(value => value?.cleanup?.()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.unstubAllGlobals(); });
const parentSubject = process.env.AIDRAW_TAG_NATIVE_FOCUS_SUBJECT === 'parent';
const sizes = [{ label: 'small', count: 3 }, { label: 'two page', count: 66 }, { label: 'three page', count: 130 }] as const;
const routes = ['selected sibling', 'surviving memory', 'empty recovery'] as const;
const owners = ['source', 'another control', 'document body'] as const;
const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
function fixture(count: number, route: typeof routes[number]) {
  const document = createPixelDocument('sprite', 'Tag background focus memory'), sprite = document.pixelAssets[document.activeAssetId] as PixelSprite, first = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = Array.from({ length: count }, (_, index) => 'frame-' + index);
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, index) => [id, { ...structuredClone(first), id, name: 'Frame ' + (index + 1), durationMs: 100 + index }]));
  sprite.tags = Array.from({ length: count }, (_, index) => ({ id: 'tag-' + index, name: 'Loop', fromFrameId: sprite.frameIds[0], toFrameId: sprite.frameIds[count - 1], direction: (['forward', 'reverse', 'ping-pong'] as const)[index % 3], color: '#123456' }));
  const sourceId = 'tag-' + (count - 1), targetId = 'tag-' + (count - 2);
  const body = {}, other = {}, dom = { body, activeElement: body as unknown, hasFocus: vi.fn(() => true) }; vi.stubGlobal('document', dom);
  const nodes = new Map<string, any>(); let published = new Map<string, any>();
  const makeNode = (id: string) => { const node: any = { isConnected: true, ownerDocument: dom, focus: vi.fn(), scrollIntoView: vi.fn() }; node.focus.mockImplementation(() => { dom.activeElement = node; published.get(id)?.onFocus({ currentTarget: node }); }); return node; };
  const add = makeNode('add');
  const props = { spans: pixelAnimationTagSpans(sprite), activeFrameIndex: Math.floor(count / 2), selectedTagId: targetId as string | undefined, emptyFocusRef: { current: add as HTMLButtonElement }, onSelect: vi.fn(), onEdit: vi.fn() };
  const render = () => {
    hooks.cursor = 0; hooks.effects = []; const tree = AnimationTagStrip(props), next = new Map<string, any>();
    for (const child of elements(tree)) if (child.type === 'button' && child.props.onKeyDown) next.set(String(child.key), child.props);
    for (const [id, button] of published) if (!next.has(id)) { const source = nodes.get(id); source.isConnected = false; button.ref(null); if (dom.activeElement === source) dom.activeElement = body; }
    published = next; for (const [id, button] of published) { if (!nodes.get(id)?.isConnected) nodes.set(id, makeNode(id)); button.ref(nodes.get(id)); }
    hooks.effects.splice(0).forEach(effect => effect()); return tree;
  };
  render(); const source = nodes.get(sourceId), target = nodes.get(targetId), roving = hooks.values.find(value => value?.value === targetId);
  if (route === 'surviving memory') { dom.activeElement = target; published.get(targetId).onFocus({ currentTarget: target }); }
  [...nodes.values(), add].forEach(node => { node.focus.mockClear(); node.scrollIntoView.mockClear(); });
  const data = () => ({ spans: props.spans, selectedTagId: props.selectedTagId, activeFrameIndex: props.activeFrameIndex });
  const rovingId = () => roving.value;
  const remembers = (node: unknown) => hooks.values.some(value => value?.current === node);
  const focus = () => published.get(sourceId).onFocus({ currentTarget: source });
  const retire = () => {
    props.spans = route === 'empty recovery' ? [] : props.spans.filter(span => span.tag.id !== sourceId);
    props.selectedTagId = route === 'empty recovery' ? undefined : targetId;
    dom.hasFocus.mockReturnValue(true); dom.activeElement = body; const expected = structuredClone(data()), tree = render();
    return { expected, tree, target: route === 'empty recovery' ? add : target };
  };
  return { document, props, dom, body, other, source, target, sourceId, targetId, add, nodes, route, data, rovingId, remembers, focus, retire, render };
}
function verify(f: ReturnType<typeof fixture>, accepted: boolean, result: ReturnType<ReturnType<typeof fixture>['retire']>) {
  expect(result.target.focus.mock.calls).toEqual(accepted ? [[{ preventScroll: true }]] : []);
  expect(result.target.scrollIntoView.mock.calls).toEqual(accepted ? [[{ block: 'nearest', inline: 'nearest' }]] : []);
  expect(f.dom.activeElement).toBe(accepted ? result.target : f.body); expect(f.data()).toEqual(result.expected);
  expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEdit).not.toHaveBeenCalled();
  expect([...f.nodes.values(), f.add].filter(node => node !== result.target).every(node => node.focus.mock.calls.length === 0 && node.scrollIntoView.mock.calls.length === 0)).toBe(true);
  expect(f.remembers(f.source)).toBe(false);
  expect(f.rovingId()).toBe(f.route === 'empty recovery' && accepted ? f.sourceId : f.targetId);
  const focuses = result.target.focus.mock.calls.length, scrolls = result.target.scrollIntoView.mock.calls.length;
  f.dom.activeElement = f.body; f.props.spans = [...f.props.spans]; f.render();
  expect(result.target.focus.mock.calls.length).toBe(focuses); expect(result.target.scrollIntoView.mock.calls.length).toBe(scrolls); expect(f.data()).toEqual(result.expected);
  if (f.route === 'empty recovery') expect(result.tree).toBeNull();
}
describe('animation tag background focus memory', () => {
  for (const size of sizes) for (const route of routes) {
    it.each(owners)('refuses late ' + size.label + ' ' + route + ' focus with %s active in a background document', owner => {
      const f = fixture(size.count, route), before = structuredClone(f.data()), document = structuredClone(f.document);
      f.dom.hasFocus.mockReturnValue(false); f.dom.activeElement = owner === 'source' ? f.source : owner === 'another control' ? f.other : f.body;
      const active = f.dom.activeElement; expect(f.focus()).toBeUndefined(); expect(f.dom.activeElement).toBe(active); expect(f.data()).toEqual(before);
      expect(f.remembers(f.source)).toBe(parentSubject); expect(f.rovingId()).toBe(parentSubject ? f.sourceId : f.targetId);
      if (route === 'surviving memory') expect(f.remembers(f.target)).toBe(!parentSubject);
      expect(f.document).toEqual(document); verify(f, parentSubject, f.retire()); expect(f.document).toEqual(document);
    });
    it('keeps foreground ' + size.label + ' ' + route + ' focus memory', () => {
      const f = fixture(size.count, route), before = structuredClone(f.data()), document = structuredClone(f.document); f.dom.activeElement = f.source;
      expect(f.focus()).toBeUndefined(); expect(f.remembers(f.source)).toBe(true); expect(f.rovingId()).toBe(f.sourceId); expect(f.data()).toEqual(before); expect(f.document).toEqual(document);
      verify(f, true, f.retire()); expect(f.document).toEqual(document);
    });
  }
});
