import { cloneElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollectionTileIdInput } from '../../src/renderer/components/CollectionTileIdInput';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], updates: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.updates++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useMemo: (create: () => unknown, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.value; const value = create(); hooks.values[index] = { deps: [...deps], value }; return value; },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
const nativeInputCleanups: (() => void)[] = [];
afterEach(() => { nativeInputCleanups.splice(0).forEach(cleanup => cleanup()); hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.updates = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function key(name: string, flags = {}) { return { key: name, defaultPrevented: false, nativeEvent: { isComposing: false }, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...flags }; }
async function settle() { for (let i = 0; i < 6; i++) await Promise.resolve(); }
function fixture() {
  let resolve!: (result: boolean) => void;
  const props = { value: 0, availableTileIds: Array.from({ length: 100 }, (_, index) => index * 3), disabled: false, pending: false, 'aria-label': 'Exact tile ID', onCommit: vi.fn(() => new Promise<boolean>((yes) => { resolve = yes; })) };
  let physical = { isConnected: true, value: '' }, kind: unknown, dispose: ((source: typeof physical | null) => void) | undefined;
  const render = () => {
    dispose?.(null); dispose = undefined; hooks.cursor = 0; const elements = descendants(CollectionTileIdInput(props)), actual = elements.find((entry) => entry.type === 'input' || entry.type === 'select')!;
    if (kind !== undefined && kind !== actual.type) { physical.isConnected = false; physical = { isConnected: true, value: '' }; } kind = actual.type;
    const captured = physical, change = actual.props.onChange; if (typeof actual.props.ref === 'function') { dispose = actual.props.ref; actual.props.ref(captured); }
    const release = dispose; nativeInputCleanups.push(() => { captured.isConnected = false; release?.(null); });
    const forwarded: any = { onChange: (event: any) => { captured.value = event.currentTarget.value; change({ ...event, target: captured, currentTarget: captured }); } };
    if (actual.props.onPointerDown) forwarded.onPointerDown = (event: any) => actual.props.onPointerDown({ ...event, currentTarget: captured });
    if (actual.props.onFocus) forwarded.onFocus = (event: any = {}) => actual.props.onFocus({ ...event, currentTarget: captured });
    if (actual.props.onBlur) forwarded.onBlur = (event: any = {}) => actual.props.onBlur({ ...event, currentTarget: captured });
    if (actual.props.onKeyDown) forwarded.onKeyDown = (event: any) => actual.props.onKeyDown({ ...event, currentTarget: captured });
    const control = cloneElement(actual, forwarded);
    return { control, error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  const change = (value: string) => { render().control.props.onChange({ currentTarget: { value } }); return render().control.props; };
  return { props, render, change, resolve: (value: boolean) => resolve(value) };
}

describe('bounded collection tile ID field', () => {
  const activation = ['pointer', 'ArrowDown', 'Home', 'End', 'Enter', ' ', '3'] as const;
  const activate = (control: any, name: typeof activation[number]) => {
    const event = key(name);
    if (name === 'pointer') control.onPointerDown(event); else control.onKeyDown(event);
    return event;
  };

  it.each(activation)('blocks retained %j dropdown activation after a committed pending transition', (name) => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; const old = f.render().control.props;
    f.props.pending = true; f.render();
    const event = activate(old, name); expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onCommit).not.toHaveBeenCalled();
  });

  it.each(activation)('allows retained %j dropdown activation after pending clears', (name) => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; f.props.pending = true; const old = f.render().control.props;
    f.props.pending = false; f.render();
    const event = activate(old, name); expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled(); expect(f.props.onCommit).not.toHaveBeenCalled();
  });

  it.each(activation)('leaves retained %j pending dropdown activation inert after unmount', (name) => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; f.props.pending = true; const old = f.render().control.props;
    hooks.cleanups.forEach((cleanup) => cleanup()); const updates = hooks.updates;
    const event = activate(old, name); expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates);
  });

  it('keeps Tab available through pending transitions and retirement', () => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; const enabled = f.render().control.props;
    f.props.pending = true; const busy = f.render().control.props;
    for (const control of [enabled, busy]) { const event = key('Tab'); control.onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled(); }
    f.props.pending = false; f.render(); const resumed = key('Tab'); busy.onKeyDown(resumed); expect(resumed.preventDefault).not.toHaveBeenCalled();
    hooks.cleanups.forEach((cleanup) => cleanup()); const retired = key('Tab'); busy.onKeyDown(retired); expect(retired.preventDefault).not.toHaveBeenCalled();
  });

  it('retires a replaced dropdown submission even when a later dropdown returns', () => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; const old = f.render().control.props;
    f.props.availableTileIds = Array.from({ length: 70 }, (_, index) => index * 3); expect(f.render().control.type).toBe('input');
    old.onChange({ currentTarget: { value: '3' } }); expect(f.props.onCommit).not.toHaveBeenCalled();
    f.props.availableTileIds = [0, 3]; const current = f.render().control.props;
    old.onChange({ currentTarget: { value: '3' } }); expect(f.props.onCommit).not.toHaveBeenCalled();
    current.onChange({ currentTarget: { value: '3' } }); expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith(3);
  });

  it.each(['pointer', 'ArrowDown'] as const)('retires replaced pending dropdown %s even when a later dropdown returns', (name) => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; f.props.pending = true; const old = f.render().control.props;
    f.props.availableTileIds = Array.from({ length: 70 }, (_, index) => index * 3); f.render();
    expect(activate(old, name).preventDefault).not.toHaveBeenCalled();
    f.props.availableTileIds = [0, 3]; const current = f.render().control.props;
    expect(activate(old, name).preventDefault).not.toHaveBeenCalled();
    expect(activate(current, name).preventDefault).toHaveBeenCalledOnce();
  });

  it.each(['focus', 'change', 'Enter', 'Escape'] as const)('retires replaced numeric %s even when a later numeric control returns', (action) => {
    const f = fixture(); const old = f.render().control.props;
    const invoke = () => {
      const event = key(action);
      if (action === 'focus') old.onFocus(); else if (action === 'change') old.onChange({ currentTarget: { value: '3' } }); else old.onKeyDown(event);
      expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled();
    };
    f.props.availableTileIds = [0, 3]; expect(f.render().control.type).toBe('select'); const updates = hooks.updates;
    invoke(); expect(hooks.updates).toBe(updates); expect(f.render().control.type).toBe('select'); expect(f.props.onCommit).not.toHaveBeenCalled();
    f.props.availableTileIds = Array.from({ length: 70 }, (_, index) => index * 3); expect(f.render().control.type).toBe('input');
    invoke(); expect(hooks.updates).toBe(updates); expect(f.render().control.props.value).toBe(0); expect(f.props.onCommit).not.toHaveBeenCalled();
    f.render().control.props.onChange({ currentTarget: { value: '3' } }); f.render().control.props.onBlur(); expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith(3);
  });

  it('keeps a pending dropdown focusable and guards activation while allowing Tab', () => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; f.props.pending = true;
    const busy = f.render().control.props;
    expect(busy.disabled).not.toBe(true); expect(busy['aria-disabled']).toBe(true); expect(busy['aria-busy']).toBe(true);
    busy.onChange({ currentTarget: { value: '3' } }); expect(f.props.onCommit).not.toHaveBeenCalled();
    const pointer = { preventDefault: vi.fn() }; busy.onPointerDown(pointer); expect(pointer.preventDefault).toHaveBeenCalledOnce();
    for (const name of ['ArrowDown', 'Home', 'End', 'Enter', ' ', '3']) { const event = key(name); busy.onKeyDown(event); expect(event.preventDefault).toHaveBeenCalledOnce(); }
    const tab = key('Tab'); busy.onKeyDown(tab); expect(tab.preventDefault).not.toHaveBeenCalled();
    f.props.pending = false; f.render().control.props.onChange({ currentTarget: { value: '3' } }); expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith(3);
  });

  it.each(['', '-', '1.5', '1e0', '2', '300', '9007199254740993'])('retains and refuses incomplete, noninteger or absent ID %j', (text) => {
    const f = fixture(); const input = f.change(text); input.onKeyDown(key('Enter'));
    expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.render().control.props.value).toBe(text); expect(f.render().error).toBeDefined();
  });

  it('confirms one exact sparse ID, excludes overlap and retains refusal until explicit retry', async () => {
    const f = fixture(); const input = f.change('297'); input.onKeyDown(key('Enter')); input.onBlur();
    expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith(297); expect(f.render().control.props.readOnly).toBe(true);
    input.onChange({ currentTarget: { value: '3' } }); expect(f.render().control.props.value).toBe('297');
    f.resolve(false); await settle(); expect(f.render().control.props.value).toBe('297'); expect(f.render().error).toContain('retained');
    f.render().control.props.onBlur(); f.resolve(true); f.props.value = 297; await settle(); expect(f.render().control.props.value).toBe(297);
  });

  it('retains the original source and callback across a shrink without replacing its input on reset', async () => {
    const f = fixture(); f.change('297'); const originalCommit = f.props.onCommit; const newer = vi.fn(async () => true);
    f.props.availableTileIds = [0, 3]; f.props.value = 3; f.props.onCommit = newer;
    f.render().control.props.onBlur(); expect(originalCommit).toHaveBeenCalledExactlyOnceWith(297); expect(newer).not.toHaveBeenCalled(); f.resolve(false); await settle();
    expect(f.render().control.type).toBe('input'); expect(f.render().control.props.value).toBe('297');
    f.render().control.props.onKeyDown(key('Escape')); expect(f.render().control.type).toBe('input'); expect(f.render().control.props.value).toBe(3);
    f.change('297').onBlur(); expect(newer).not.toHaveBeenCalled(); expect(f.render().error).toContain('not in this collection');
  });

  it('leaves modified/handled/composing keys alone and clears numeric no-ops without a commit', () => {
    const f = fixture(); const input = f.change('000');
    for (const flags of [{ defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      for (const name of ['Enter', 'Escape']) { const event = key(name, flags); input.onKeyDown(event); expect(event.preventDefault).not.toHaveBeenCalled(); }
    }
    input.onKeyDown(key('Enter')); expect(f.props.onCommit).not.toHaveBeenCalled(); expect(f.render().control.props.value).toBe(0);
  });

  it('preserves bounded dropdown choices for small collections and disables both modes', () => {
    const f = fixture(); f.props.availableTileIds = [0, 300, 1_022]; let view = f.render(); expect(view.control.type).toBe('select');
    expect(descendants(view.control).filter((entry) => entry.type === 'option').map((entry) => entry.props.value)).toEqual([0, 300, 1_022]);
    view.control.props.onChange({ currentTarget: { value: '1022' } }); expect(f.props.onCommit).toHaveBeenCalledExactlyOnceWith(1_022);
    f.props.disabled = true; view = f.render(); view.control.props.onChange({ currentTarget: { value: '300' } }); expect(f.props.onCommit).toHaveBeenCalledTimes(1);
    f.props.availableTileIds = Array.from({ length: 100 }, (_, index) => index * 3); view = f.render(); view.control.props.onChange({ currentTarget: { value: '3' } }); view.control.props.onBlur();
    expect(f.props.onCommit).toHaveBeenCalledTimes(1); expect(f.render().control.props.value).toBe(0);
  });

  it('retires an unfinished input on unmount', () => {
    const f = fixture(); const input = f.change('297'); hooks.cleanups.forEach((cleanup) => cleanup()); input.onBlur(); input.onKeyDown(key('Enter')); expect(f.props.onCommit).not.toHaveBeenCalled();
  });
});
