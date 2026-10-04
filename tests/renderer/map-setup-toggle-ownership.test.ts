import type { ComponentProps, ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapSetupDisclosure } from '../../src/renderer/components/MapSetupDisclosure';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void), deps: unknown[]) => {
    const index = hooks.cursor++; const previous = hooks.values[index];
    if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return;
    previous?.cleanup?.(); hooks.values[index] = { deps: [...deps], cleanup: setup() };
  },
}));
const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
function unmount() { for (const value of hooks.values) value?.cleanup?.(); }
afterEach(() => {
  unmount(); hooks.values = []; hooks.cursor = 0;
  if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument); else Reflect.deleteProperty(globalThis, 'document');
});
function descendants(value: any): ReactElement<any>[] { return Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture(expanded = false) {
  const inside = {}; const active = { activeElement: {} as unknown }; const focus = vi.fn(); const trigger = { isConnected: true, focus };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: active });
  let props: ComponentProps<typeof MapSetupDisclosure> = { expanded, onExpandedChange: vi.fn(), summary: 'Finite map', children: 'Map controls' };
  const render = (patch: Partial<typeof props> = {}) => {
    props = { ...props, ...patch }; hooks.cursor = 0; const nodes = descendants(MapSetupDisclosure(props)); const button = nodes.find((node) => node.type === 'button')!; const content = nodes.find((node) => node.props.id === 'tilemap-map-setup-controls')!;
    button.props.ref.current = trigger; content.props.ref.current = { contains: (target: unknown) => target === inside };
    const click = button.props.onClick; return { ...button.props, onClick: () => click({ currentTarget: trigger, defaultPrevented: false }) };
  };
  return { render, props: () => props, focus, inside, active };
}

describe('map setup toggle committed ownership', () => {
  it.each([false, true])('preserves two immediate activations from expanded=%s before repaint', (expanded) => {
    const f = fixture(expanded); const held = f.render(); held.onClick(); held.onClick();
    expect((f.props().onExpandedChange as ReturnType<typeof vi.fn>).mock.calls).toEqual([[!expanded], [expanded]]);
  });

  it.each([false, true])('uses committed expanded state and callback from an older expanded=%s handler', (expanded) => {
    const f = fixture(expanded); const held = f.render(); const old = f.props().onExpandedChange; const current = vi.fn();
    f.render({ expanded: !expanded, onExpandedChange: current }); f.active.activeElement = f.inside; held.onClick();
    expect(old).not.toHaveBeenCalled(); expect(current).toHaveBeenCalledExactlyOnceWith(expanded);
    expect(f.focus).toHaveBeenCalledTimes(expanded ? 0 : 1);
  });

  it('retires a retained disclosure action after unmount', () => {
    const f = fixture(true); const held = f.render(); f.active.activeElement = f.inside; unmount(); held.onClick();
    expect(f.props().onExpandedChange).not.toHaveBeenCalled(); expect(f.focus).not.toHaveBeenCalled();
  });

  it('does not revive a retired action when a new disclosure mounts', () => {
    const first = fixture(true); const held = first.render(); unmount(); hooks.values = []; const second = fixture(false); second.render(); held.onClick();
    expect(first.props().onExpandedChange).not.toHaveBeenCalled(); expect(second.props().onExpandedChange).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps one fresh expanded=%s activation', (expanded) => {
    const f = fixture(expanded); f.render().onClick(); expect(f.props().onExpandedChange).toHaveBeenCalledExactlyOnceWith(!expanded);
  });

  it.each([false, true])('restores focus only for content-owned collapse, inside=%s', (inside) => {
    const f = fixture(true); const view = f.render(); if (inside) f.active.activeElement = f.inside; view.onClick();
    expect(f.props().onExpandedChange).toHaveBeenCalledExactlyOnceWith(false); expect(f.focus).toHaveBeenCalledTimes(inside ? 1 : 0);
  });
});
