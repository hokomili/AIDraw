import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollectionTileIdInput } from '../../src/renderer/components/CollectionTileIdInput';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], updates: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.updates++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useMemo: (create: () => unknown, deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.value; const value = create(); hooks.values[index] = { deps: [...deps], value }; return value; },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.updates = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
type Source = { isConnected: boolean; value: string };
const actions = ['pointer', 'ArrowDown', 'Home', 'End', 'Enter', ' ', '3'] as const;
const retirements = ['detached', 'unregistered', 'connected replacement', 'connected ref disposal'] as const;
function fixture(pending = true) {
  let physical: Source = { isConnected: true, value: '0' }, dispose: ((source: Source | null) => void) | undefined;
  const onCommit = vi.fn<(value: number) => Promise<boolean>>(async () => true);
  const props = { value: 0, availableTileIds: [0, 3], disabled: false, pending, 'aria-label': 'Collection activation tile ID', onCommit };
  const render = () => {
    dispose?.(null); dispose = undefined; hooks.cursor = 0; const element = descendants(CollectionTileIdInput(props)).find(entry => entry.type === 'select')!, captured = physical;
    if (typeof element.props.ref === 'function') { dispose = element.props.ref; element.props.ref(captured); }
    return { source: captured, value: element.props.value,
      activate: (name: string, source = captured) => { const event = { key: name, currentTarget: source, target: { isConnected: true, value: '3' }, preventDefault: vi.fn(), stopPropagation: vi.fn() }; if (name === 'pointer') element.props.onPointerDown(event); else element.props.onKeyDown(event); return event; },
      release: () => element.props.ref?.(null),
    };
  };
  return { props, onCommit, render, replace: () => { physical = { isConnected: true, value: '0' }; }, dispose: () => dispose?.(null) };
}

describe('collection dropdown activation native source ownership', () => {
  for (const action of actions) {
    it.each(retirements)(`leaves %s ${JSON.stringify(action)} activation untouched`, retirement => {
      const f = fixture(), old = f.render();
      if (retirement === 'detached') old.source.isConnected = false;
      if (retirement === 'connected replacement') { f.replace(); f.render(); }
      if (retirement === 'connected ref disposal') f.dispose();
      const updates = hooks.updates, source = retirement === 'unregistered' ? { isConnected: true, value: '3' } : old.source;
      const event = old.activate(action, source); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.onCommit).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(f.render().value).toBe(0);
    });
  }

  it.each(actions)('blocks retained %j on the same current dropdown after pending becomes true', action => {
    const f = fixture(false), old = f.render(); f.props.pending = true; f.props.value = 3; f.render(); const event = old.activate(action);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.onCommit).not.toHaveBeenCalled();
  });

  it.each(actions)('allows retained %j on the same current dropdown after pending clears', action => {
    const f = fixture(), old = f.render(); f.props.pending = false; f.props.value = 3; f.render(); const event = old.activate(action);
    expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.onCommit).not.toHaveBeenCalled();
  });

  it('preserves current dropdown activation when an older ref cleanup arrives', () => {
    const f = fixture(), old = f.render(), current = f.render(); old.release();
    for (const action of actions) { const event = current.activate(action); expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onCommit).not.toHaveBeenCalled();
  });

  it('keeps Tab available before and after pending transitions and native retirement', () => {
    const f = fixture(false), old = f.render(); const enabled = old.activate('Tab'); f.props.pending = true; f.render(); const busy = old.activate('Tab'); f.replace(); f.render(); const replaced = old.activate('Tab'); old.source.isConnected = false; const detached = old.activate('Tab');
    for (const event of [enabled, busy, replaced, detached]) { expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    expect(f.onCommit).not.toHaveBeenCalled();
  });
});
