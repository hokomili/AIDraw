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
type Mode = 'dropdown' | 'numeric';
async function settle() { for (let index = 0; index < 6; index++) await Promise.resolve(); }
function fixture(mode: Mode) {
  let physical: Source = { isConnected: true, value: '' }, dispose: ((source: Source | null) => void) | undefined;
  const onCommit = vi.fn<(value: number) => Promise<boolean>>(async () => true);
  const props = { value: 0, availableTileIds: mode === 'dropdown' ? [0, 3, 297] : Array.from({ length: 100 }, (_, index) => index * 3), pending: false, 'aria-label': 'Collection animation tile ID', onCommit };
  const render = () => {
    dispose?.(null); dispose = undefined; hooks.cursor = 0; const elements = descendants(CollectionTileIdInput(props)), element = elements.find(entry => entry.type === 'input' || entry.type === 'select')!, captured = physical;
    if (typeof element.props.ref === 'function') { dispose = element.props.ref; element.props.ref(captured); }
    return { source: captured, value: element.props.value, error: elements.find(entry => entry.props.role === 'alert')?.props.children,
      change: (value: string, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); }, finish: () => element.props.onBlur?.({ currentTarget: captured, target: captured }), release: () => element.props.ref?.(null),
    };
  };
  return { props, onCommit, render, replace: () => { physical.isConnected = false; physical = { isConnected: true, value: '' }; }, dispose: () => dispose?.(null) };
}

describe('collection tile native value source ownership', () => {
  for (const mode of ['dropdown', 'numeric'] as const) {
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal'] as const)(`refuses retired ${mode} %s before commit or draft changes`, retirement => {
      const f = fixture(mode), old = f.render();
      if (retirement === 'detached') old.source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(); f.render(); }
      else if (retirement === 'props refresh') { f.props.value = 3; f.props['aria-label'] = 'Refreshed collection tile ID'; f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose();
      const updates = hooks.updates, before = f.props.value;
      old.change('297', retirement === 'unregistered' ? { isConnected: true, value: '' } : undefined);
      expect(f.onCommit).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(f.render().value).toBe(before);
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${mode} %s payload and raw confirmation`, async refresh => {
      const f = fixture(mode), first = f.render(); if (refresh === 'props refresh') { f.props.value = 3; f.props['aria-label'] = 'Refreshed collection tile ID'; }
      const current = f.render(); first.release(); current.change('297', undefined, { isConnected: true, value: '3' });
      if (mode === 'numeric') { expect(f.render().value).toBe('297'); f.render().finish(); }
      await settle(); expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(297); f.props.value = 297; expect(f.render().value).toBe(297);
    });
  }
  it('retains registered numeric minus text without a commit', () => {
    const f = fixture('numeric'), current = f.render(); current.change('-'); f.render().finish(); expect(f.onCommit).not.toHaveBeenCalled(); expect(f.render().value).toBe('-'); expect(f.render().error).toContain('whole tile ID');
  });
});
