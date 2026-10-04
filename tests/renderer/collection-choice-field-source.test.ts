import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollectionTileChoice } from '../../src/renderer/components/CollectionTileChoice';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, cleanups: new Map<number, () => void>() }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = initial; return [hooks.values[index], (next: unknown) => { hooks.writes++; hooks.values[index] = next; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => () => void, deps: unknown[]) => { const index = hooks.cursor++; const previous = hooks.values[index]; if (previous?.length === deps.length && previous.every((value: unknown, i: number) => Object.is(value, deps[i]))) return; hooks.cleanups.get(index)?.(); hooks.values[index] = deps; hooks.cleanups.set(index, setup()); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.cleanups.clear(); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
type Action = 'select change' | 'numeric change' | 'numeric focus';
type Source = HTMLInputElement | HTMLSelectElement;
type Field = { type: unknown; props: any; source: Source };
function fixture(action: Action) {
  const props = { availableTileIds: [0, 3, 297], value: action === 'select change' ? '3' : '2', onChange: vi.fn(), label: (id: number) => `Tile ${id}`, 'aria-label': 'Local tile ID', 'aria-describedby': 'tile-summary' };
  props.onChange.mockImplementation((value: string) => { props.value = value; });
  let field: Field | undefined;
  const render = () => {
    hooks.cursor = 0; const node = CollectionTileChoice(props);
    const source = field && field.type === node.type ? field.source : ({ isConnected: true, value: '' } as Source);
    source.value = String(node.props.value ?? ''); node.props.ref?.(source);
    field = { type: node.type, props: node.props, source };
    return field;
  };
  render();
  return { props, render, field: () => field!, refresh: () => { props.value = action === 'select change' ? '0' : '1.5'; render(); }, replaceMode: () => { props.value = action === 'select change' ? '2' : '3'; render(); } };
}
function dispatch(field: Field, action: Action, source = field.source) {
  source.value = action === 'select change' ? '3' : '003';
  const event = { currentTarget: source, target: { value: '0' } };
  if (action === 'numeric focus') field.props.onFocus(event); else field.props.onChange(event);
}
const actions: Action[] = ['select change', 'numeric change', 'numeric focus'];
const retirements = ['detached', 'unregistered', 'physical replacement', 'props refresh', 'mode replacement', 'connected ref disposal'] as const;
describe('native immediate sparse-ID field source ownership', () => {
  it.each(actions.flatMap(action => retirements.map(retirement => [action, retirement] as const)))('refuses retired %s %s before raw choice or numeric-mode writes', (action, retirement) => {
    const f = fixture(action), old = f.field(); let source = old.source;
    if (retirement === 'detached') Object.assign(source, { isConnected: false });
    if (retirement === 'unregistered') source = { isConnected: true, value: '' } as Source;
    if (retirement === 'physical replacement') old.props.ref?.({ isConnected: true, value: '' } as Source);
    if (retirement === 'props refresh') f.refresh();
    if (retirement === 'mode replacement') { f.replaceMode(); old.props.ref?.(null); }
    if (retirement === 'connected ref disposal') old.props.ref?.(null);
    const writes = hooks.writes, value = f.props.value; dispatch(old, action, source);
    expect(hooks.writes).toBe(writes); expect(f.props.onChange).not.toHaveBeenCalled(); expect(f.props.value).toBe(value);
    if (retirement === 'mode replacement') {
      const current = f.field(); current.source.value = '3'; current.props.onChange({ currentTarget: current.source, target: { value: '0' } });
      expect(f.props.onChange).toHaveBeenCalledExactlyOnceWith('3'); expect(f.props.value).toBe('3');
    }
  });

  it.each(actions.flatMap(action => ['ordinary', 'props refresh'].map(mode => [action, mode] as const)))('keeps current %s %s exact after older cleanup and target disagreement', (action, mode) => {
    const f = fixture(action), old = f.field(); if (mode === 'props refresh') { f.refresh(); old.props.ref?.(null); }
    const current = f.field(), before = f.props.value, writes = hooks.writes; dispatch(current, action);
    if (action === 'numeric focus') {
      expect(hooks.writes).toBe(writes + 1); expect(f.props.onChange).not.toHaveBeenCalled(); expect(f.props.value).toBe(before);
      f.props.value = '3'; const retained = f.render(); expect(retained.type).toBe('input'); expect(retained.props.value).toBe('3'); expect(retained.props['aria-invalid']).toBe(false);
    } else {
      const value = action === 'select change' ? '3' : '003'; expect(f.props.onChange).toHaveBeenCalledExactlyOnceWith(value); expect(f.props.value).toBe(value); expect(hooks.writes).toBe(writes + (action === 'numeric change' ? 1 : 0));
      const retained = f.render(); expect(retained.type).toBe(action === 'select change' ? 'select' : 'input'); expect(retained.props.value).toBe(value); expect(retained.props['aria-invalid']).toBe(false);
    }
    expect(f.props.availableTileIds).toEqual([0, 3, 297]);
  });
});
