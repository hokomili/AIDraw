import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmedNumberInput } from '../../src/renderer/components/ConfirmedNumberInput';
import { ConfirmedTextInput } from '../../src/renderer/components/ConfirmedTextInput';
import { CollectionTileIdInput } from '../../src/renderer/components/CollectionTileIdInput';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], updates: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.updates++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useMemo: (create: () => unknown, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return previous.value; const value = create(); hooks.values[index] = { deps: [...deps], value }; return value; },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous?.deps.length === deps.length && previous.deps.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { deps: [...deps], cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.updates = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const key = (value: string) => ({ key: value, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
type Kind = 'number' | 'text' | 'collection-input' | 'collection-select';
const confirmedSources = new Map<string, { isConnected: boolean; value: string }>();
afterEach(() => { confirmedSources.forEach(source => { source.isConnected = false; }); confirmedSources.clear(); });
function bindConfirmedInput(props: any) {
  const label = String(props['aria-label'] ?? 'Confirmed input');
  const source = confirmedSources.get(label) ?? { isConnected: true, value: String(props.value ?? '') }; confirmedSources.set(label, source);
  if (typeof props.ref === 'function') props.ref(source); else if (props.ref) props.ref.current = source;
  const forwarded = { ...props, onChange: (event: any) => { source.value = String(event.currentTarget?.value ?? event.target?.value ?? source.value); props.onChange({ ...event, currentTarget: source }); } };
  if (props.onBlur) forwarded.onBlur = (event: any = {}) => props.onBlur({ ...event, currentTarget: source });
  if (props.onKeyDown) forwarded.onKeyDown = (event: any) => props.onKeyDown({ ...event, currentTarget: source });
  return forwarded;
}
function fixture(kind: Kind) {
  let resolve!: (confirmed: boolean) => void; const onCommit = vi.fn(() => new Promise<boolean>((yes) => { resolve = yes; }));
  const props = { 'aria-label': 'Owned field', value: kind === 'text' ? 'Original' : 0, disabled: false, pending: false, onCommit, maxLength: 80, availableTileIds: Array.from({ length: kind === 'collection-select' ? 4 : 70 }, (_, index) => index) };
  const render = () => { hooks.cursor = 0; const tree = kind === 'number' ? ConfirmedNumberInput(props as any) : kind === 'text' ? ConfirmedTextInput(props as any) : CollectionTileIdInput(props as any); const elements = descendants(tree); return { control: bindConfirmedInput(elements.find((entry) => entry.type === 'input' || entry.type === 'select')!.props), error: elements.find((entry) => entry.props.role === 'alert')?.props.children }; };
  return { props, render, onCommit, resolve: (confirmed: boolean) => resolve(confirmed) };
}

describe('confirmed field availability ownership', () => {
  const blockedInputs = (['number', 'text', 'collection-input'] as const).flatMap((kind) => ['disabled', 'pending'].flatMap((flag) => ['change', 'blur', 'escape'].map((action) => ({ kind, flag, action }))));
  it.each(blockedInputs)('keeps a $kind draft inert for retained $action after committed $flag', ({ kind, flag, action }) => {
    const f = fixture(kind); f.render().control.onChange({ currentTarget: { value: kind === 'text' ? 'My draft' : '2' } }); const old = f.render();
    f.props[flag as 'disabled' | 'pending'] = true; f.render();
    const event = key('Escape');
    if (action === 'change') old.control.onChange({ currentTarget: { value: '3' } });
    if (action === 'blur') old.control.onBlur();
    if (action === 'escape') old.control.onKeyDown(event);
    expect(f.onCommit).not.toHaveBeenCalled(); expect(f.render().control.value).toBe(kind === 'text' ? 'My draft' : '2');
    if (action === 'escape') { expect(event.preventDefault).not.toHaveBeenCalled(); expect(event.stopPropagation).not.toHaveBeenCalled(); }
    f.props[flag as 'disabled' | 'pending'] = false; f.render().control.onKeyDown(key('Escape')); expect(f.render().control.value).toBe(f.props.value);
  });

  it.each(['disabled', 'pending'] as const)('blocks a retained collection select submission after committed %s', (flag) => {
    const f = fixture('collection-select'); const old = f.render(); f.props[flag] = true; f.render(); old.control.onChange({ currentTarget: { value: '2' } }); expect(f.onCommit).not.toHaveBeenCalled();
  });

  it.each(['number', 'text', 'collection-input', 'collection-select'] as const)('retires retained $0 submissions and draft state after unmount', (kind) => {
    const f = fixture(kind); const old = f.render(); hooks.cleanups.forEach((cleanup) => cleanup()); const updates = hooks.updates;
    old.control.onChange({ currentTarget: { value: kind === 'text' ? 'Retired' : '2' } }); old.control.onBlur?.(); const event = key('Escape'); old.control.onKeyDown?.(event);
    expect(f.onCommit).not.toHaveBeenCalled(); expect(hooks.updates).toBe(updates); expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it('retains the initiating callback and draft through a disabled interval, then permits deliberate confirmation', async () => {
    const f = fixture('number'); f.render().control.onChange({ currentTarget: { value: '2' } }); const old = f.render();
    const latest = vi.fn(async () => true); f.props.onCommit = latest as any; f.props.value = 10; f.props.disabled = true; f.render(); old.control.onBlur(); expect(f.onCommit).not.toHaveBeenCalled();
    f.props.disabled = false; f.render().control.onBlur(); expect(f.onCommit).toHaveBeenCalledExactlyOnceWith(2); expect(latest).not.toHaveBeenCalled();
    f.resolve(false); await flush(); expect(f.render().control.value).toBe('2'); expect(f.render().error).toMatch(/draft.*retained/i);
  });

  it('settles already submitted work while disabled and retains refusal without starting another edit', async () => {
    const f = fixture('number'); f.render().control.onChange({ currentTarget: { value: '2' } }); const old = f.render(); old.control.onBlur();
    f.props.disabled = true; f.render(); old.control.onChange({ currentTarget: { value: '3' } }); old.control.onBlur(); expect(f.onCommit).toHaveBeenCalledOnce();
    f.resolve(false); await flush(); expect(f.render().control.value).toBe('2'); expect(f.render().error).toMatch(/draft.*retained/i);
    old.control.onBlur(); expect(f.onCommit).toHaveBeenCalledOnce();
  });
});


describe('text external pending presentation', () => {
  it('keeps a pending text field readonly, reachable, busy and inert without leaking pending to the input', () => {
    const f = fixture('text'); f.props.pending = true; const view = f.render();
    expect(view.control.disabled).toBe(false); expect(view.control.readOnly).toBe(true); expect(view.control['aria-busy']).toBe(true); expect(view.control.pending).toBeUndefined();
    view.control.onChange({ currentTarget: { value: 'Blocked' } }); view.control.onBlur(); expect(f.onCommit).not.toHaveBeenCalled(); expect(f.render().control.value).toBe('Original');
  });
});
