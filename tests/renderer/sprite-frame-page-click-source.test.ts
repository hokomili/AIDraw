import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteFrameStrip } from '../../src/renderer/components/SpriteFrameStrip';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, effects: [] as (() => void)[], cleanups: new Map<number, () => void>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'frame-click-help',
  useRef: (value: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: value }); },
  useState: (value: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof value === 'function' ? value() : value; return [hooks.values[index], (next: any) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous && previous.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous[i]))) return; hooks.values[index] = dependencies; hooks.effects.push(() => { hooks.cleanups.get(index)?.(); const cleanup = setup(); if (cleanup) hooks.cleanups.set(index, cleanup); else hooks.cleanups.delete(index); }); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.cleanups.clear(); vi.unstubAllGlobals(); });
function elements(value: any): ReactElement<any>[] { return Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : []; }

function fixture(index: number, editPending = false) {
  const sprite = createPixelSprite('Long sprite', 4, 4), first = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = Array.from({ length: 130 }, (_, ordinal) => `frame-${ordinal}`);
  sprite.frames = Object.fromEntries(sprite.frameIds.map((id, ordinal) => [id, { ...structuredClone(first), id, name: `Frame ${ordinal + 1}`, durationMs: 100 + ordinal }]));
  const before = structuredClone(sprite), dom = { body: {}, activeElement: undefined as unknown, hasFocus: () => true };
  const source = { isConnected: true, ownerDocument: dom }; dom.activeElement = source; vi.stubGlobal('document', dom);
  const props = { sprite, palette: createPixelDocument().palette, activeFrameId: sprite.frameIds[index], memberships: [], editPending,
    onSelect: vi.fn((id: string) => { props.activeFrameId = id; }), onEditProperties: vi.fn(), onAdd: vi.fn() };
  const render = () => {
    hooks.cursor = 0; const all = elements(SpriteFrameStrip(props)); hooks.effects.splice(0).forEach(effect => effect());
    return { all, button: (direction: string) => all.find(element => element.props['aria-label'] === `${direction} animation frames`)!.props };
  };
  const view = render();
  const event = (handled = false) => ({ currentTarget: source, target: source, defaultPrevented: handled, preventDefault: vi.fn(), stopPropagation: vi.fn() });
  const unchanged = () => { expect(props.sprite).toEqual(before); expect(props.onEditProperties).not.toHaveBeenCalled(); expect(props.onAdd).not.toHaveBeenCalled(); expect(dom.activeElement).toBe(source); };
  return { props, view, render, event, unchanged };
}

const routes = [[5, 'Next', 'frame-64'], [70, 'Previous', 'frame-0'], [70, 'Next', 'frame-128'], [129, 'Previous', 'frame-64']] as const;
describe('sprite native page click ownership', () => {
  it.each(routes)('keeps handled frame %s → %s intent with its current owner', (index, direction) => {
    const f = fixture(index), event = f.event(true); f.view.button(direction).onClick(event);
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.activeFrameId).toBe(`frame-${index}`);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); f.unchanged();
  });

  it.each(routes)('selects exact %s → %s destination %s for an ordinary click', (index, direction, destination) => {
    const f = fixture(index), event = f.event(); f.view.button(direction).onClick(event);
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(destination); expect(f.props.activeFrameId).toBe(destination);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); f.unchanged();
  });

  it.each(routes)('preserves ordinary %s → %s selection %s while an edit is pending', (index, direction, destination) => {
    const f = fixture(index, true); f.view.button(direction).onClick(f.event());
    expect(f.props.onSelect).toHaveBeenCalledExactlyOnceWith(destination); expect(f.props.activeFrameId).toBe(destination); f.unchanged();
  });

  it.each([[5, 'Previous'], [129, 'Next']] as const)('keeps frame %s at the %s boundary without selecting', (index, direction) => {
    const f = fixture(index); f.view.button(direction).onClick(f.event());
    expect(f.props.onSelect).not.toHaveBeenCalled(); expect(f.props.activeFrameId).toBe(`frame-${index}`); f.unchanged();
  });
});
