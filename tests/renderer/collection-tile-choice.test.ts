import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollectionTileChoice } from '../../src/renderer/components/CollectionTileChoice';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: new Map<number, () => void>() }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (next: unknown) => { hooks.values[index] = next; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => () => void, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous?.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; hooks.cleanups.get(index)?.(); hooks.values[index] = deps; hooks.cleanups.set(index, setup()); },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.cleanups.clear(); hooks.values = []; hooks.cursor = 0; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
function fixture() {
  const props = { availableTileIds: Array.from({ length: 100 }, (_, index) => index * 3), value: '297', onChange: vi.fn(), label: (id: number) => `Tile ${id}`, 'aria-label': 'Local tile ID', 'aria-describedby': 'tile-summary' };
  props.onChange.mockImplementation((value: string) => { props.value = value; });
  let native: { type: unknown; source: HTMLInputElement | HTMLSelectElement; ref?: (source: any) => void } | undefined;
  const render = () => {
    hooks.cursor = 0; const node = CollectionTileChoice(props), captured = node.props;
    if (native && native.type !== node.type) { native.ref?.(null); native = undefined; }
    const source = native?.source ?? ({ isConnected: true, value: '' } as HTMLInputElement | HTMLSelectElement);
    source.value = String(captured.value ?? ''); captured.ref?.(source); native = { type: node.type, source, ref: captured.ref };
    const event = (input: any = {}) => { if (input.currentTarget?.value !== undefined) source.value = input.currentTarget.value; return { ...input, currentTarget: source, target: input.target ?? source }; };
    return { ...node, props: { ...captured, onChange: (input: any) => captured.onChange(event(input)), ...(captured.onFocus ? { onFocus: (input: any) => captured.onFocus(event(input)) } : {}) } };
  };
  return { props, render };
}

describe('bounded immediate collection choices', () => {
  it.each(['', '-', '2', '1.5', '9007199254740993'])('forwards raw unavailable input %j immediately without keeping the previous valid choice', (value) => {
    const f = fixture(); const input = f.render(); input.props.onChange({ currentTarget: { value } });
    expect(f.props.onChange).toHaveBeenCalledExactlyOnceWith(value); const next = f.render();
    expect(next.type).toBe('input'); expect(next.props.value).toBe(value); expect(next.props['aria-invalid']).toBe(true);
  });

  it('retains complete sparse IDs and leaves native input keyboard behavior alone', () => {
    const f = fixture(); const input = f.render(); input.props.onChange({ currentTarget: { value: '003' } });
    const next = f.render(); expect(next.props.value).toBe('003'); expect(next.props['aria-invalid']).toBe(false);
    expect(next.props.onKeyDown).toBeUndefined(); expect(next.props['aria-describedby']).toBe('tile-summary');
  });

  it('keeps a focused numeric field through collection shrink without changing its controlled text', () => {
    const f = fixture(); f.render().props.onFocus(); f.props.availableTileIds = [0, 3, 297];
    const next = f.render(); expect(next.type).toBe('input'); expect(next.props.value).toBe('297'); expect(next.props['aria-invalid']).toBe(false);
    expect(f.props.onChange).not.toHaveBeenCalled();
  });

  it('keeps small dropdowns bounded and labelled, with an explicit empty choice', () => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; f.props.value = '';
    const select = f.render(); expect(select.type).toBe('select');
    const options = descendants(select).filter((entry) => entry.type === 'option'); expect(options.map((entry) => entry.props.value)).toEqual(['', 0, 3]);
    expect(options[0].props.disabled).toBe(true); expect(options[2].props.children).toBe('Tile 3');
    select.props.onChange({ currentTarget: { value: '3' } }); expect(f.props.value).toBe('3'); expect(f.render().props['aria-invalid']).toBe(false);
  });

  it('preserves an invalid nonempty draft visibly even in a small collection', () => {
    const f = fixture(); f.props.availableTileIds = [0, 3]; f.props.value = '2';
    const input = f.render(); expect(input.type).toBe('input'); expect(input.props.value).toBe('2'); expect(input.props['aria-invalid']).toBe(true);
  });

  it('retires callbacks across source refresh and unmount', () => {
    const f = fixture(); const original = f.render(); f.props.availableTileIds = [...f.props.availableTileIds]; const current = f.render();
    original.props.onChange({ currentTarget: { value: '3' } }); expect(f.props.onChange).not.toHaveBeenCalled();
    current.props.onChange({ currentTarget: { value: '6' } }); expect(f.props.onChange).toHaveBeenCalledExactlyOnceWith('6');
    hooks.cleanups.forEach((cleanup) => cleanup()); current.props.onChange({ currentTarget: { value: '9' } }); current.props.onFocus();
    expect(f.props.onChange).toHaveBeenCalledTimes(1);
  });
});
