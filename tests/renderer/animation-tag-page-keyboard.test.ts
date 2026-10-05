import type { ReactElement } from 'react';
import type { PixelAnimationTagSpan } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnimationTagStrip } from '../../src/renderer/components/AnimationTagTimeline';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'tag-page-help',
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (value: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof value === 'function' ? value() : value; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous && previous.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = dependencies; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
function elements(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(elements); return value?.props ? [value, ...elements(value.props.children)] : []; }

function fixture(count = 130, index = 5) {
  const spans: PixelAnimationTagSpan[] = Array.from({ length: count }, (_, ordinal) => ({ tag: { id: `tag-${ordinal}`, name: `Tag ${ordinal + 1}`, fromFrameId: 'frame-0', toFrameId: 'frame-0', direction: 'forward', color: '#123456' }, order: ordinal, fromIndex: 0, toIndex: 0, frameCount: 1 }));
  const before = structuredClone(spans);
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const node = () => { const source: any = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; return source; };
  const sources = new Map<string, ReturnType<typeof node>>();
  const props = { spans, activeFrameIndex: 0, selectedTagId: `tag-${index}`, onSelect: vi.fn(), onEdit: vi.fn() };
  let published: { root: ReactElement<any>; buttons: Map<string, any> } | undefined;
  const flush = () => hooks.effects.splice(0).forEach(effect => effect());
  const render = (beforeEffects?: (view: { root: ReactElement<any>; buttons: Map<string, any> }) => void) => {
    hooks.cursor = 0; const root = AnimationTagStrip(props)!, buttons = new Map<string, any>();
    for (const element of elements(root)) if (element.type === 'button' && element.props.onKeyDown) buttons.set(String(element.key), element.props);
    for (const [id, button] of published?.buttons ?? []) if (!buttons.has(id)) { const source = sources.get(id)!; source.isConnected = false; button.ref(null); if (dom.activeElement === source) dom.activeElement = dom.body; }
    for (const [id, button] of buttons) { if (!sources.get(id)?.isConnected) sources.set(id, node()); button.ref(sources.get(id)); }
    published = { root, buttons }; beforeEffects?.(published); flush(); return published;
  };
  const view = render(), sourceId = `tag-${index}`, source = sources.get(sourceId)!;
  dom.activeElement = source; view.buttons.get(sourceId).onFocus({ currentTarget: source });
  for (const value of sources.values()) { value.focus.mockClear(); value.scrollIntoView.mockClear(); }
  const press = (name: string, overrides: Record<string, any> = {}, button = view.buttons.get(sourceId), currentTarget = source) => {
    const event = { key: name, currentTarget, target: currentTarget, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, timeStamp: 1000, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    button.onKeyDown(event); return event;
  };
  const unchangedPreview = () => { expect(props.selectedTagId).toBe(`tag-${index}`); expect(props.activeFrameIndex).toBe(0); expect(props.spans).toEqual(before); expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onEdit).not.toHaveBeenCalled(); };
  return { props, before, dom, sources, source, sourceId, view, node, render, press, unchangedPreview };
}

describe('animation tag page keyboard browsing', () => {
  it.each([
    [1, 0, 'PageUp', 0], [64, 63, 'PageDown', 63], [65, 0, 'PageDown', 64], [65, 63, 'PageDown', 64],
    [130, 5, 'PageDown', 69], [130, 70, 'PageDown', 129], [130, 128, 'PageUp', 64], [130, 129, 'PageUp', 65],
    [130, 65, 'PageUp', 1], [320, 197, 'PageUp', 133], [320, 197, 'PageDown', 261],
  ] as const)('browses the bounded destination for %s tags, index %s, %s → %s', (count, index, key, destination) => {
    const f = fixture(count, index), event = f.press(key);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    if (destination === index) {
      expect(f.dom.activeElement).toBe(f.source); expect(f.source.focus).not.toHaveBeenCalled(); expect(f.source.scrollIntoView).not.toHaveBeenCalled();
    } else {
      const current = f.render(), target = f.sources.get(`tag-${destination}`)!;
      expect(current.buttons.get(`tag-${destination}`).tabIndex).toBe(0); expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.dom.activeElement).toBe(target);
    }
    f.unchangedPreview();
  });

  it('keeps native activation available on the published destination', () => {
    const f = fixture(); f.press('PageDown'); const current = f.render();
    expect(current.buttons.get('tag-69')?.tabIndex).toBe(0); f.unchangedPreview();
    const source = f.sources.get('tag-69'); current.buttons.get('tag-69').onClick({ currentTarget: source, target: source });
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('tag-69'); expect(f.props.onEdit).not.toHaveBeenCalled(); expect(f.props.spans).toEqual(f.before);
  });

  it('holds one focus transfer before paint and continues from the published destination', () => {
    const f = fixture(); f.press('PageDown'); const repeated = f.press('PageDown', { repeat: true });
    expect(repeated.preventDefault).toHaveBeenCalledOnce(); const current = f.render(), source = f.sources.get('tag-69');
    expect(current.buttons.get('tag-69')?.tabIndex).toBe(0); expect(source.focus).toHaveBeenCalledOnce();
    current.buttons.get('tag-69').onFocus({ currentTarget: source }); f.press('PageDown', {}, current.buttons.get('tag-69'), source);
    const last = f.render(); expect(last.buttons.get('tag-129')?.tabIndex).toBe(0); expect(f.dom.activeElement).toBe(f.sources.get('tag-129')); f.unchangedPreview();
  });

  it('names page keys in the tag guide and native shortcut attributes', () => {
    const f = fixture(), help = elements(f.view.root).find(element => element.props.id === 'tag-page-help')!;
    expect(help.props.children).toContain('Page Up/Down moves focus to the adjacent page.');
    expect([...f.view.buttons.values()].every(button => button['aria-keyshortcuts'] === 'ArrowLeft ArrowRight Home End PageUp PageDown F2')).toBe(true);
    expect([...f.view.buttons.values()].filter(button => button.tabIndex === 0)).toHaveLength(1); f.unchangedPreview();
  });

  it.each(['ctrlKey', 'altKey', 'metaKey', 'shiftKey', 'handled', 'composing'] as const)('leaves %s page keys with their current owner', (condition) => {
    const f = fixture(), changes = condition === 'handled' ? { defaultPrevented: true } : condition === 'composing' ? { nativeEvent: { isComposing: true } } : { [condition]: true };
    const event = f.press('PageDown', changes);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.source); f.unchangedPreview();
  });

  it.each(['background', 'body focus', 'outside focus', 'nested target', 'foreign document', 'detached', 'replaced', 'unregistered', 'source refresh', 'unmounted'] as const)('refuses page intent from %s delivery', (condition) => {
    const f = fixture();
    if (condition === 'background') f.dom.hasFocus.mockReturnValue(false);
    if (condition === 'body focus') f.dom.activeElement = f.dom.body;
    if (condition === 'outside focus') f.dom.activeElement = {};
    if (condition === 'foreign document') f.source.ownerDocument = { activeElement: f.source, hasFocus: () => true };
    if (condition === 'detached') f.source.isConnected = false;
    if (condition === 'replaced') f.view.buttons.get(f.sourceId).ref(f.node());
    if (condition === 'unregistered') f.view.buttons.get(f.sourceId).ref(null);
    if (condition === 'source refresh') { f.props.spans = structuredClone(f.props.spans); f.render(); }
    if (condition === 'unmounted') { hooks.cleanups.forEach(cleanup => cleanup()); hooks.cleanups.clear(); }
    const event = f.press('PageDown', condition === 'nested target' ? { target: {} } : {});
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.source.focus).not.toHaveBeenCalled(); f.unchangedPreview();
  });

  it.each(['background', 'outside focus', 'source refresh', 'foreign destination', 'detached destination', 'missing destination', 'deliberate blur'] as const)('retires deferred page focus after %s without a later revival', (condition) => {
    const f = fixture(); f.press('PageDown');
    expect(f.view.buttons.get(f.sourceId)['aria-keyshortcuts']).toContain('PageDown');
    if (condition === 'background') f.dom.hasFocus.mockReturnValue(false);
    if (condition === 'outside focus') f.dom.activeElement = {};
    if (condition === 'source refresh') f.props.spans = structuredClone(f.props.spans);
    if (condition === 'deliberate blur') f.view.buttons.get(f.sourceId).onBlur({ currentTarget: f.source });
    const current = f.render(view => {
      const target = f.sources.get('tag-69');
      if (condition === 'foreign destination') target.ownerDocument = {};
      if (condition === 'detached destination') target.isConnected = false;
      if (condition === 'missing destination') view.buttons.get('tag-69').ref(null);
    });
    expect(current.buttons.get('tag-69')?.tabIndex).toBe(0);
    const target = f.sources.get('tag-69'); expect(target.focus).not.toHaveBeenCalled();
    f.dom.hasFocus.mockReturnValue(true); f.dom.activeElement = f.dom.body; target.ownerDocument = f.dom; target.isConnected = true;
    f.props.spans = structuredClone(f.props.spans); f.render();
    expect(target.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body); f.unchangedPreview();
  });
});
