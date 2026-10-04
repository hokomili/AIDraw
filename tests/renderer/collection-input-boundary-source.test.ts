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
const boundaries = ['blur', 'Enter', 'Escape'] as const;
type Boundary = typeof boundaries[number];
const retirements = ['detached', 'unregistered', 'connected replacement', 'connected ref disposal'] as const;
function key(name: string, source: Source, flags = {}) { return { key: name, currentTarget: source, target: { isConnected: true, value: '3' }, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags }; }
async function settle() { for (let index = 0; index < 6; index++) await Promise.resolve(); }
function fixture() {
  let physical: Source = { isConnected: true, value: '' }, dispose: ((source: Source | null) => void) | undefined;
  const onCommit = vi.fn<(value: number) => Promise<boolean>>(async () => false);
  const props = { value: 0, availableTileIds: Array.from({ length: 100 }, (_, index) => index * 3), disabled: false, pending: false, 'aria-label': 'Collection boundary tile ID', onCommit };
  const render = () => {
    dispose?.(null); dispose = undefined; hooks.cursor = 0; const elements = descendants(CollectionTileIdInput(props)), element = elements.find(entry => entry.type === 'input' || entry.type === 'select')!, captured = physical;
    if (typeof element.props.ref === 'function') { dispose = element.props.ref; element.props.ref(captured); }
    return { source: captured, kind: element.type, value: element.props.value, error: elements.find(entry => entry.props.role === 'alert')?.props.children,
      change: (value: string) => { captured.value = value; element.props.onChange({ currentTarget: captured, target: { isConnected: true, value: '3' } }); },
      focus: (source = captured) => element.props.onFocus?.({ currentTarget: source, target: { isConnected: true, value: '3' } }),
      boundary: (name: Boundary, source = captured, flags = {}) => { const event = key(name, source, flags); if (name === 'blur') element.props.onBlur(event); else element.props.onKeyDown(event); return event; },
      release: () => element.props.ref?.(null),
    };
  };
  return { props, onCommit, render, replace: () => { physical = { isConnected: true, value: '' }; }, dispose: () => dispose?.(null) };
}
function retire(f: ReturnType<typeof fixture>, old: ReturnType<ReturnType<typeof fixture>['render']>, name: typeof retirements[number]) {
  if (name === 'detached') old.source.isConnected = false;
  if (name === 'connected replacement') { f.replace(); f.render(); }
  if (name === 'connected ref disposal') f.dispose();
  return name === 'unregistered' ? { isConnected: true, value: '297' } : old.source;
}

describe('collection numeric boundary source ownership', () => {
  it.each(retirements)('refuses %s focus before numeric retention changes', retirement => {
    const f = fixture(), old = f.render(), source = retire(f, old, retirement), updates = hooks.updates;
    old.focus(source); expect(hooks.updates).toBe(updates); f.props.availableTileIds = [0, 3]; expect(f.render().kind).toBe('select'); expect(f.onCommit).not.toHaveBeenCalled();
  });

  for (const boundary of boundaries) {
    it.each(retirements)(`refuses %s ${boundary} before commit, reset or key consumption`, retirement => {
      const f = fixture(); f.render().change('297'); const old = f.render(), source = retire(f, old, retirement), updates = hooks.updates;
      const event = old.boundary(boundary, source); expect(f.onCommit).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.render().value).toBe('297');
    });
  }

  it('keeps current numeric focus using currentTarget while the collection shrinks', () => {
    const f = fixture(); f.render().focus(); f.props.availableTileIds = [0, 3]; expect(f.render().kind).toBe('input'); expect(f.onCommit).not.toHaveBeenCalled();
  });

  it('keeps a retained focus callback on the same connected input across a repaint', () => {
    const f = fixture(), old = f.render(); f.props.value = 3; f.render(); old.focus(); f.props.availableTileIds = [0, 3]; expect(f.render().kind).toBe('input'); expect(f.onCommit).not.toHaveBeenCalled();
  });

  it.each(boundaries)('keeps retained same-input %s bound to the initiating edit after canonical refresh', async boundary => {
    const f = fixture(), old = f.render(); old.change('297'); const latest = vi.fn<(value: number) => Promise<boolean>>(async () => true); f.props.value = 3; f.props.availableTileIds = [0, 3]; f.props.onCommit = latest; f.render();
    const event = old.boundary(boundary); await settle(); expect(latest).not.toHaveBeenCalled();
    if (boundary === 'Escape') { expect(f.onCommit).not.toHaveBeenCalled(); expect(f.render().value).toBe(3); }
    else { expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(297); expect(f.render().value).toBe('297'); expect(f.render().error).toContain('retained'); }
    if (boundary === 'blur') { expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    else { expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); }
  });

  for (const flag of ['disabled', 'pending'] as const) {
    it.each(boundaries)(`blocks retained %s through committed ${flag}, then resumes the original edit`, async boundary => {
      const f = fixture(), old = f.render(); old.change('297'); const latest = vi.fn<(value: number) => Promise<boolean>>(async () => true); f.props.value = 3; f.props.onCommit = latest; f.props[flag] = true; f.render(); const updates = hooks.updates;
      const blocked = old.boundary(boundary); expect(f.onCommit).not.toHaveBeenCalled(); expect(latest).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(blocked.preventDefault).not.toHaveBeenCalled(); expect(blocked.stopPropagation).not.toHaveBeenCalled(); expect(f.render().value).toBe('297');
      f.props[flag] = false; f.render(); old.boundary(boundary); await settle(); expect(latest).not.toHaveBeenCalled();
      if (boundary === 'Escape') { expect(f.onCommit).not.toHaveBeenCalled(); expect(f.render().value).toBe(3); }
      else { expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(297); expect(f.render().value).toBe('297'); }
    });
  }

  it.each(['disabled', 'pending'] as const)('keeps retained focus blocked by committed %s and live after clearing', flag => {
    const f = fixture(), old = f.render(); f.props[flag] = true; f.render(); const updates = hooks.updates; old.focus(); expect(hooks.updates).toBe(updates); f.props[flag] = false; f.render(); old.focus(); f.props.availableTileIds = [0, 3]; expect(f.render().kind).toBe('input');
  });

  it.each(boundaries)('preserves current %s registration when an older ref cleanup arrives', async boundary => {
    const f = fixture(), old = f.render(); old.change('297'); const current = f.render(); old.release(); const event = current.boundary(boundary); await settle();
    if (boundary === 'Escape') { expect(f.onCommit).not.toHaveBeenCalled(); expect(f.render().value).toBe(0); }
    else { expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(297); expect(f.render().value).toBe('297'); }
    if (boundary !== 'blur') { expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce(); }
  });

  it('leaves composing, modified and already handled keys alone on the current input', () => {
    const f = fixture(); f.render().change('297'); const current = f.render(), updates = hooks.updates;
    for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      for (const boundary of ['Enter', 'Escape'] as const) { const event = current.boundary(boundary, undefined, flags); expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    }
    expect(f.onCommit).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(f.render().value).toBe('297');
  });
});
