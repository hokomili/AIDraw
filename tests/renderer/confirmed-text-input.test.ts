import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WangTerrainSetEditor } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined) => {
    const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true;
    const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; });
function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  return value?.props ? [value, ...descendants(value.props.children)] : [];
}
const key = (value: string, overrides: Record<string, unknown> = {}) => ({ key: value, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...overrides });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
function fixture(kind: 'color' | 'set' = 'color') {
  let resolve!: (value: boolean) => void;
  const commit = vi.fn(() => new Promise<boolean>((yes) => { resolve = yes; }));
  const render = (name = 'Grass', onCommit: (...args: any[]) => Promise<boolean> = commit) => {
    const manager = WangTerrainSetEditor({ set: { id: 'terrain', name, type: 'mixed', colors: [{ id: 7, name, color: '#12345680', probability: 1, tileId: 0 }], tiles: [] }, children: null, onRename: onCommit, onChangeType: vi.fn(), onChangeColor: onCommit, onDeleteColor: vi.fn() });
    const field = descendants(manager).find((element) => element.props['aria-label'] === (kind === 'color' ? 'Wang color 7 name' : 'Wang set terrain name'))!;
    hooks.cursor = 0;
    const elements = descendants(typeof field.type === 'function' ? (field.type as (props: any) => ReactElement<any>)(field.props) : field);
    return { input: elements.find((element) => element.type === 'input')!.props, error: elements.find((element) => element.props.role === 'alert')?.props.children };
  };
  return { commit, render, resolve: (value: boolean) => resolve(value) };
}

describe('confirmed terrain names', () => {
  it('allows replacement of a color name without submitting the empty intermediate value', async () => {
    const f = fixture(); f.render().input.onChange({ currentTarget: { value: '' } }); expect(f.commit).not.toHaveBeenCalled();
    f.render().input.onChange({ currentTarget: { value: '  Moss path  ' } }); expect(f.commit).not.toHaveBeenCalled();
    const view = f.render(); view.input.onKeyDown(key('Enter')); view.input.onBlur();
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(0, { name: 'Moss path' }, 'Rename Wang color'); expect(f.render().input.readOnly).toBe(true);
    f.resolve(false); await flush(); expect(f.render().input.value).toBe('  Moss path  '); expect(f.render().error).toMatch(/draft.*retained/i);
    f.render().input.onBlur(); f.resolve(true); await flush(); expect(f.render('Moss path').input.value).toBe('Moss path');
  });

  it('retains invalid color name drafts without a canonical call', () => {
    const f = fixture();
    for (const value of ['   ', 'x'.repeat(101)]) {
      f.render().input.onChange({ currentTarget: { value } }); expect(f.commit).not.toHaveBeenCalled();
      f.render().input.onBlur(); expect(f.commit).not.toHaveBeenCalled(); expect(f.render().input.value).toBe(value); expect(f.render().error).toBeTruthy();
    }
  });

  it('retains the initiating set name callback after an external rename and resets to current state on Escape', async () => {
    const f = fixture('set'); f.render().input.onChange({ currentTarget: { value: 'Moss path' } });
    const newer = vi.fn(async () => true); f.render('Forest', newer).input.onBlur();
    expect(f.commit).toHaveBeenCalledExactlyOnceWith('Moss path'); expect(newer).not.toHaveBeenCalled();
    f.resolve(false); await flush(); expect(f.render('Forest', newer).input.value).toBe('Moss path');
    const event = key('Escape'); f.render('Forest', newer).input.onKeyDown(event);
    expect(f.render('Forest', newer).input.value).toBe('Forest'); expect(event.stopPropagation).toHaveBeenCalledOnce();
  });

  it('preserves handled, composing and modified name keys, native Tab and normalized no-op edits', () => {
    const f = fixture('set'); f.render().input.onChange({ currentTarget: { value: '  Grass  ' } });
    for (const name of ['Enter', 'Escape']) for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      const event = key(name, flags); f.render().input.onKeyDown(event);
      expect(event.preventDefault).not.toHaveBeenCalled(); expect(f.render().input.value).toBe('  Grass  ');
    }
    const tab = key('Tab'); f.render().input.onKeyDown(tab); expect(tab.preventDefault).not.toHaveBeenCalled();
    f.render().input.onKeyDown(key('Enter')); expect(f.commit).not.toHaveBeenCalled(); expect(f.render().input.value).toBe('Grass');
  });
});
