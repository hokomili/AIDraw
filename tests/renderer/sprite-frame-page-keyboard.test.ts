import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'frame-page-help',
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (value: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof value === 'function' ? value() : value; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous && previous.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = dependencies; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
function elements(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(elements); return value?.props ? [value, ...elements(value.props.children)] : []; }

function fixture(count = 130, index = 5, editPending = false) {
  const sprite = createPixelSprite('Long sprite', 4, 4), first = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = Array.from({ length: count }, (_, ordinal) => `frame-${ordinal}`);
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, ordinal) => [id, { ...structuredClone(first), id, name: `Frame ${ordinal + 1}`, durationMs: 100 + ordinal }]));
  const before = structuredClone(sprite);
  const dom = { body: {}, activeElement: undefined as unknown, hasFocus: vi.fn(() => true) }; dom.activeElement = dom.body; vi.stubGlobal('document', dom);
  const node = () => { const source: any = { isConnected: true, ownerDocument: dom, focus: vi.fn(() => { dom.activeElement = source; }), scrollIntoView: vi.fn() }; return source; };
  const sources = new Map<string, ReturnType<typeof node>>();
  const props = { sprite, palette: createPixelDocument().palette, activeFrameId: sprite.frameIds[index], memberships: [], editPending,
    onSelect: vi.fn((id: string) => { props.activeFrameId = id; }), onEditProperties: vi.fn(), onAdd: vi.fn() };
  let published: { root: ReactElement<any>; frames: Map<string, any> } | undefined;
  const flush = () => hooks.effects.splice(0).forEach(effect => effect());
  const render = (beforeEffects?: (view: { root: ReactElement<any>; frames: Map<string, any> }) => void) => {
    hooks.cursor = 0; const root = SpriteFrameStrip(props), frames = new Map<string, any>();
    for (const element of elements(root)) if (element.type === 'button' && element.props.onKeyDown) frames.set(String(element.key), element.props);
    for (const [id, button] of published?.frames ?? []) if (!frames.has(id)) { const source = sources.get(id)!; source.isConnected = false; button.ref(null); if (dom.activeElement === source) dom.activeElement = dom.body; }
    for (const [id, button] of frames) { if (!sources.get(id)?.isConnected) sources.set(id, node()); button.ref(sources.get(id)); }
    published = { root, frames }; beforeEffects?.(published); flush(); return published;
  };
  const view = render(), sourceId = sprite.frameIds[index], source = sources.get(sourceId)!;
  dom.activeElement = source; view.frames.get(sourceId).onFocus({ currentTarget: source });
  for (const value of sources.values()) { value.focus.mockClear(); value.scrollIntoView.mockClear(); }
  const press = (name: string, overrides: Record<string, any> = {}, button = view.frames.get(sourceId), currentTarget = source) => {
    const event = { key: name, currentTarget, target: currentTarget, defaultPrevented: false, nativeEvent: { isComposing: false }, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, timeStamp: 1000, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides };
    button.onKeyDown(event); return event;
  };
  return { props, before, dom, sources, source, sourceId, view, node, render, flush, press };
}

describe('sprite frame page keyboard selection', () => {
  it.each([
    [1, 0, 'PageUp', 0], [64, 63, 'PageDown', 63], [65, 0, 'PageDown', 64], [65, 63, 'PageDown', 64],
    [130, 5, 'PageDown', 69], [130, 70, 'PageDown', 129], [130, 128, 'PageUp', 64], [130, 129, 'PageUp', 65],
    [130, 65, 'PageUp', 1], [320, 197, 'PageUp', 133], [320, 197, 'PageDown', 261],
  ] as const)('selects the bounded destination for %s frames, index %s, %s → %s', (count, index, key, destination) => {
    const f = fixture(count, index), event = f.press(key);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    if (destination === index) {
      expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.source);
      expect(f.source.focus).not.toHaveBeenCalled(); expect(f.source.scrollIntoView).not.toHaveBeenCalled();
    } else {
      expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(`frame-${destination}`);
      f.render(); const target = f.sources.get(`frame-${destination}`)!;
      expect(target.focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true }); expect(f.dom.activeElement).toBe(target);
    }
    expect(f.props.sprite).toEqual(f.before); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled();
  });

  it('keeps frame selection available while a frame edit is pending', () => {
    const f = fixture(130, 5, true); f.press('PageDown');
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('frame-69');
    f.render(); expect(f.dom.activeElement).toBe(f.sources.get('frame-69')); expect(f.props.onAdd).not.toHaveBeenCalled();
  });

  it('holds one transfer before paint and continues from its published destination', () => {
    const f = fixture(); f.press('PageDown'); const repeated = f.press('PageDown', { repeat: true });
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('frame-69'); expect(repeated.preventDefault).toHaveBeenCalledOnce();
    const current = f.render(), source = f.sources.get('frame-69'); current.frames.get('frame-69').onFocus({ currentTarget: source });
    f.press('PageDown', {}, current.frames.get('frame-69'), source);
    expect(f.props.onSelect).toHaveBeenCalledTimes(2); expect(f.props.onSelect).toHaveBeenLastCalledWith('frame-129');
    f.render(); expect(f.dom.activeElement).toBe(f.sources.get('frame-129')); expect(f.props.sprite).toEqual(f.before);
  });

  it('names page keys in the frame guide and native shortcut attributes', () => {
    const f = fixture();
    const help = elements(f.view.root).find(element => element.props.id === 'frame-page-help')!;
    expect(help.props.children).toContain('Page Up/Down select a frame on the adjacent page.');
    expect([...f.view.frames.values()].every(button => button['aria-keyshortcuts'] === 'ArrowLeft ArrowRight Home End PageUp PageDown F2')).toBe(true);
    expect([...f.view.frames.values()].filter(button => button.tabIndex === 0)).toHaveLength(1);
  });

  it.each(['ctrlKey', 'altKey', 'metaKey', 'shiftKey', 'handled', 'composing'] as const)('leaves %s page keys with their current owner', (condition) => {
    const f = fixture(), changes = condition === 'handled' ? { defaultPrevented: true } : condition === 'composing' ? { nativeEvent: { isComposing: true } } : { [condition]: true };
    const event = f.press('PageDown', changes);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.source);
  });

  it.each(['background', 'body focus', 'outside focus', 'nested target', 'foreign document', 'detached', 'replaced', 'unregistered', 'sprite refresh', 'unmounted'] as const)('refuses page intent from %s delivery', (condition) => {
    const f = fixture();
    if (condition === 'background') f.dom.hasFocus.mockReturnValue(false);
    if (condition === 'body focus') f.dom.activeElement = f.dom.body;
    if (condition === 'outside focus') f.dom.activeElement = {};
    if (condition === 'foreign document') f.source.ownerDocument = { activeElement: f.source, hasFocus: () => true };
    if (condition === 'detached') f.source.isConnected = false;
    if (condition === 'replaced') f.view.frames.get(f.sourceId).ref(f.node());
    if (condition === 'unregistered') f.view.frames.get(f.sourceId).ref(null);
    if (condition === 'sprite refresh') { f.props.sprite = structuredClone(f.props.sprite); f.render(); }
    if (condition === 'unmounted') { hooks.cleanups.forEach(cleanup => cleanup()); hooks.cleanups.clear(); }
    const event = f.press('PageDown', condition === 'nested target' ? { target: {} } : {});
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.onEditProperties).not.toHaveBeenCalled(); expect(f.props.onAdd).not.toHaveBeenCalled();
    expect(f.props.sprite).toEqual(f.before); expect(f.source.focus).not.toHaveBeenCalled();
  });

  it.each(['background', 'outside focus', 'sprite refresh', 'foreign destination', 'detached destination', 'missing destination', 'deliberate blur'] as const)('retires deferred page focus after %s without a later revival', (condition) => {
    const f = fixture(); f.press('PageDown'); expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith('frame-69');
    if (condition === 'background') f.dom.hasFocus.mockReturnValue(false);
    if (condition === 'outside focus') f.dom.activeElement = {};
    if (condition === 'sprite refresh') f.props.sprite = structuredClone(f.props.sprite);
    if (condition === 'deliberate blur') f.view.frames.get(f.sourceId).onBlur({ currentTarget: f.source });
    f.render(view => {
      const target = f.sources.get('frame-69');
      if (condition === 'foreign destination') target.ownerDocument = {};
      if (condition === 'detached destination') target.isConnected = false;
      if (condition === 'missing destination') view.frames.get('frame-69').ref(null);
    });
    const target = f.sources.get('frame-69'); expect(target.focus).not.toHaveBeenCalled();
    f.dom.hasFocus.mockReturnValue(true); f.dom.activeElement = f.dom.body; target.ownerDocument = f.dom; target.isConnected = true;
    f.props.sprite = structuredClone(f.props.sprite); f.render();
    expect(target.focus).not.toHaveBeenCalled(); expect(f.dom.activeElement).toBe(f.dom.body); expect(f.props.onSelect).toHaveBeenCalledOnce(); expect(f.props.sprite).toEqual(f.before);
  });
});
