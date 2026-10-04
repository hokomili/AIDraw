import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryDialog } from '../../src/renderer/components/EditorDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], updates: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown, dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (!previous || !dependencies.every((value, i) => value === previous.dependencies[i])) hooks.values[index] = { callback, dependencies }; return hooks.values[index].callback; },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous && dependencies.every((value, i) => value === previous[i])) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.updates++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.updates = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
type Source = { isConnected: boolean; value: string };
async function flush() { await Promise.resolve(); await Promise.resolve(); }
function fixture(type: 'text' | 'number') {
  let physical: Source = { isConnected: true, value: '' }, dispose: ((source: Source | null) => void) | undefined;
  const onSubmit = vi.fn<(value: string) => Promise<void>>(async () => undefined), onClose = vi.fn();
  const props: Parameters<typeof EntryDialog>[0] = { title: 'Entry', label: type === 'text' ? 'Name' : 'Duration', initialValue: type === 'text' ? 'Walk' : '90', type, min: 1, max: 60_000, maxLength: 200,
    validate: value => type === 'text' ? value.trim() ? undefined : 'Enter a name.' : /^\d+$/u.test(value) && Number(value) > 0 ? undefined : 'Use a positive duration.', onSubmit, onClose };
  const render = () => {
    dispose?.(null); dispose = undefined; hooks.cursor = 0; const elements = descendants(EntryDialog(props)), element = elements.find(entry => entry.type === 'input')!, captured = physical;
    if (typeof element.props.ref === 'function') { dispose = element.props.ref; element.props.ref(captured); }
    return { source: captured, value: element.props.value, error: elements.find(entry => entry.props.role === 'alert')?.props.children,
      change: (value: string, eventSource = captured, target = eventSource) => { eventSource.value = value; element.props.onChange({ currentTarget: eventSource, target }); }, release: () => element.props.ref?.(null),
      submit: async () => { elements.find(entry => entry.type === 'form')!.props.onSubmit({ preventDefault: () => undefined }); await flush(); },
    };
  };
  return { props, onSubmit, onClose, render, values: () => hooks.values[1].current,
    replace: () => { physical.isConnected = false; physical = { isConnected: true, value: '' }; }, dispose: () => dispose?.(null),
  };
}

describe('entry dialog native field source ownership', () => {
  for (const type of ['text', 'number'] as const) {
    const value = type === 'text' ? 'Run' : '0120';
    it.each(['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal'] as const)(`refuses retired ${type} %s without replacing current raw value or feedback`, retirement => {
      const f = fixture(type), old = f.render(); old.change(type === 'text' ? 'Latest name' : '0150');
      if (retirement === 'detached') old.source.isConnected = false;
      else if (retirement === 'physical replacement') { f.replace(); f.render(); }
      else if (retirement === 'props refresh') { f.props.returnFocusRef = { current: null }; f.props.label = 'Refreshed entry'; f.render(); }
      else if (retirement === 'connected ref disposal') f.dispose();
      const before = f.values(), updates = hooks.updates; old.change(value, retirement === 'unregistered' ? { isConnected: true, value: '' } : undefined);
      expect(f.values()).toBe(before); expect(hooks.updates).toBe(updates); expect(f.onSubmit).not.toHaveBeenCalled(); expect(f.onClose).not.toHaveBeenCalled();
    });
    it.each(['ordinary', 'props refresh'] as const)(`keeps current ${type} %s exact through submit before repaint`, async refresh => {
      const f = fixture(type), first = f.render(); first.change(type === 'text' ? 'Latest name' : '0150'); if (refresh === 'props refresh') { f.props.returnFocusRef = { current: null }; f.props.label = 'Refreshed entry'; }
      const current = f.render(); first.release(); current.change(value, undefined, { isConnected: true, value: type === 'text' ? 'Wrong target name' : '999' }); expect(f.values()).toBe(value); await current.submit();
      expect(f.onSubmit).toHaveBeenCalledExactlyOnceWith(value); expect(f.onClose).not.toHaveBeenCalled(); expect(f.render().value).toBe(value);
    });
    it(`retains current ${type} invalid raw input without submitting`, async () => {
      const f = fixture(type), current = f.render(), invalid = type === 'text' ? '' : '-'; current.change(invalid); await current.submit(); expect(f.values()).toBe(invalid); expect(f.onSubmit).not.toHaveBeenCalled(); expect(f.render().error).toBe(type === 'text' ? 'Enter a name.' : 'Use a positive duration.');
    });
  }
});
