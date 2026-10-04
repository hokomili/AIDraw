import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpriteSymmetryMode } from '../../src/common/sprite-symmetry';
import { SpriteSymmetrySettingsPanel } from '../../src/renderer/components/SpriteSymmetrySettingsPanel';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(), useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => (() => void) | undefined, dependencies: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous && dependencies.every((value, position) => value === previous[position])) return; hooks.values[index] = dependencies; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; });
function descendants(value: any): ReactElement<any>[] { return Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : []; }
type FieldName = 'mode' | 'horizontal' | 'vertical';
type Source = { isConnected: boolean; value: string };
const labels = { mode: 'Sprite symmetry mode', horizontal: 'Horizontal symmetry axis X', vertical: 'Vertical symmetry axis Y' };
const retirements = ['detached', 'unregistered', 'physical replacement', 'props refresh', 'connected ref disposal', 'other field'] as const;
function fixture() {
  const props = { mode: 'both' as const, horizontalAxis: 3.5, verticalAxis: 2, width: 8, height: 6, source: 'saved' as const,
    onModeChange: vi.fn<(mode: SpriteSymmetryMode) => void>(), onAxesChange: vi.fn<(horizontal: number, vertical: number) => boolean>(() => true), onClose: vi.fn() };
  const nodes = new Map<FieldName, Source>(), refs: Array<(source: Source | null) => void> = [];
  const render = () => {
    refs.splice(0).forEach(ref => ref(null)); hooks.cursor = 0;
    const elements = descendants(SpriteSymmetrySettingsPanel(props));
    const field = (name: FieldName) => {
      const input = elements.find(element => element.props['aria-label'] === labels[name])!;
      const source = nodes.get(name) ?? { isConnected: true, value: '' }; nodes.set(name, source);
      if (typeof input.props.ref === 'function') { input.props.ref(source); refs.push(input.props.ref); }
      return { source, value: input.props.value,
        change: (value: string, eventSource = source) => { eventSource.value = value; input.props.onChange({ currentTarget: eventSource, target: eventSource }); },
        key: (key: string, eventSource = source) => {
          const event = { key, currentTarget: eventSource, target: eventSource, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn() };
          input.props.onKeyDown(event); return event;
        },
      };
    };
    return { mode: field('mode'), horizontal: field('horizontal'), vertical: field('vertical') };
  };
  const refresh = () => { props.onModeChange = vi.fn<(mode: SpriteSymmetryMode) => void>(); props.onAxesChange = vi.fn<(horizontal: number, vertical: number) => boolean>(() => true); };
  return { props, render, refresh, dispose: () => refs.splice(0).forEach(ref => ref(null)),
    replace: () => { nodes.forEach(source => { source.isConnected = false; }); nodes.clear(); },
  };
}
function retire(f: ReturnType<typeof fixture>, old: ReturnType<typeof f.render>, name: FieldName, kind: typeof retirements[number]) {
  if (kind === 'detached') old[name].source.isConnected = false;
  else if (kind === 'physical replacement') { f.replace(); f.render(); }
  else if (kind === 'props refresh') { f.refresh(); f.render(); }
  else if (kind === 'connected ref disposal') f.dispose();
  return kind === 'unregistered' ? { isConnected: true, value: '' } : kind === 'other field' ? old[name === 'horizontal' ? 'vertical' : 'horizontal'].source : old[name].source;
}

describe('symmetry field source ownership', () => {
  for (const name of ['mode', 'horizontal', 'vertical'] as const) {
    it.each(retirements)(`refuses retired %s ${name} field edit`, retirement => {
      const f = fixture(), old = f.render(), mode = f.props.onModeChange, commit = f.props.onAxesChange;
      const source = retire(f, old, name, retirement); old[name].change(name === 'mode' ? 'horizontal' : name === 'horizontal' ? '1.5' : '4.5', source);
      expect(mode).not.toHaveBeenCalled(); expect(commit).not.toHaveBeenCalled(); expect(f.props.onModeChange).not.toHaveBeenCalled(); expect(f.props.onAxesChange).not.toHaveBeenCalled();
      const current = f.render(); expect(current.horizontal.value).toBe(3.5); expect(current.vertical.value).toBe(2);
    });
  }
  for (const axis of ['horizontal', 'vertical'] as const) for (const key of ['Enter', 'Escape']) {
    it.each(retirements)(`leaves ${key} unclaimed from retired %s ${axis} field and retains its draft`, retirement => {
      const f = fixture(), commit = f.props.onAxesChange; f.render()[axis].change(axis === 'horizontal' ? '1.5' : '4.5'); const old = f.render();
      const source = retire(f, old, axis, retirement), event = old[axis].key(key, source);
      expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(commit).not.toHaveBeenCalled(); expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.props.onClose).not.toHaveBeenCalled();
      const current = f.render(); expect(current.horizontal.value).toBe(old.horizontal.value); expect(current.vertical.value).toBe(old.vertical.value);
    });
    it(`keeps current refreshed ${axis} ${key} bound to deliberate draft confirmation`, () => {
      const f = fixture(), commit = f.props.onAxesChange; f.render()[axis].change(axis === 'horizontal' ? '1.5' : '4.5'); const old = f.render(); f.refresh(); const current = f.render();
      expect(current[axis].source).toBe(old[axis].source); const event = current[axis].key(key);
      expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
      if (key === 'Enter') expect(commit).toHaveBeenCalledExactlyOnceWith(axis === 'horizontal' ? 1.5 : 3.5, axis === 'vertical' ? 4.5 : 2); else expect(commit).not.toHaveBeenCalled();
      expect(f.props.onAxesChange).not.toHaveBeenCalled(); expect(f.props.onClose).not.toHaveBeenCalled(); const reset = f.render(); expect(reset.horizontal.value).toBe(3.5); expect(reset.vertical.value).toBe(2);
    });
  }
  it('keeps current refreshed mode on its registered input and latest callback', () => {
    const f = fixture(), oldCallback = f.props.onModeChange, old = f.render(); f.refresh(); const current = f.render();
    expect(current.mode.source).toBe(old.mode.source); current.mode.change('horizontal'); expect(oldCallback).not.toHaveBeenCalled(); expect(f.props.onModeChange).toHaveBeenCalledExactlyOnceWith('horizontal'); expect(f.props.onAxesChange).not.toHaveBeenCalled();
  });
});
