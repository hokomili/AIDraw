import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpriteSymmetrySettingsPanel } from '../../src/renderer/components/SpriteSymmetrySettingsPanel';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, states: new Set<number>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; hooks.states.add(index); if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (previous && dependencies.length === previous.dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); hooks.values[index] = { dependencies, cleanup: setup() }; },
}));
afterEach(() => { for (const value of hooks.values) value?.cleanup?.(); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; hooks.states.clear(); });
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const axes = ['horizontal', 'vertical'] as const;
type Axis = typeof axes[number];
const labels = { horizontal: 'Horizontal symmetry axis X', vertical: 'Vertical symmetry axis Y' };
const retirements = ['detached', 'unregistered', 'physical replacement', 'lease replacement', 'closed', 'unmounted'] as const;
const renewals = ['repaint', 'source refresh'] as const;
const deliveries = ['retained', 'current', 'none'] as const;
const parent = process.env.AIDRAW_SYMMETRY_AXIS_VALUE_READ_ADMISSION_SUBJECT === 'parent';
function fixture(axis: Axis) {
  const original = vi.fn<(x: number, y: number) => boolean>(() => false), newer = vi.fn<(x: number, y: number) => boolean>(() => false), mode = vi.fn(), close = vi.fn();
  const props: Parameters<typeof SpriteSymmetrySettingsPanel>[0] = { mode: 'both', horizontalAxis: 3.5, verticalAxis: 2, width: 8, height: 6, source: 'saved', onModeChange: mode, onAxesChange: original, onClose: close };
  const nodes = { horizontal: { isConnected: true, value: '0001.5' }, vertical: { isConnected: true, value: '0004.5' } };
  let current: ReturnType<typeof render>, retired = false;
  function render() {
    hooks.cursor = 0; const all = descendants(SpriteSymmetrySettingsPanel(props));
    const inputs = Object.fromEntries(axes.map(key => { const input = all.find(node => node.props['aria-label'] === labels[key])!.props; input.ref(nodes[key]); return [key, input]; })) as Record<Axis, any>;
    const button = (text: string) => all.find(node => node.type === 'button' && (node.props.children === text || node.props['aria-label'] === text))!.props;
    return { inputs, apply: button('Apply axes'), close: button('Close symmetry settings'), error: all.find(node => node.props.role === 'alert')?.props.children };
  }
  render().inputs.horizontal.onChange({ currentTarget: nodes.horizontal });
  const retained = render(); current = retained;
  const states = () => [...hooks.states].map(index => hooks.values[index]);
  const snapshot = () => ({ states: states(), writes: hooks.writes, original: original.mock.calls.slice(), newer: newer.mock.calls.slice(), mode: mode.mock.calls.slice(), close: close.mock.calls.slice(), props: { horizontalAxis: props.horizontalAxis, verticalAxis: props.verticalAxis, width: props.width, height: props.height, mode: props.mode } });
  const retire = (context: typeof retirements[number]) => {
    retired = true;
    if (context === 'detached') nodes[axis].isConnected = false;
    else if (context === 'unregistered') retained.inputs[axis].ref(null);
    else if (context === 'physical replacement') retained.inputs[axis].ref({ isConnected: true, value: '001.5' });
    else if (context === 'lease replacement') { props.onAxesChange = newer; current = render(); }
    else if (context === 'closed') retained.close.onClick({ currentTarget: nodes[axis] });
    else { for (const value of hooks.values) value?.cleanup?.(); current = retained; }
  };
  const renew = (context: typeof renewals[number]) => { if (context === 'source refresh') props.onAxesChange = newer; current = render(); };
  return { axis, nodes, props, original, newer, mode, close, retained, render, states, snapshot, retire, renew, current: () => current, retired: () => retired };
}
describe('symmetry axis current value admission', () => {
  it.each(axes.flatMap(axis => retirements.flatMap(context => deliveries.map(delivery => ({ axis, context, delivery })))))('retains $axis draft for $delivery after $context', ({ axis, context, delivery }) => {
    const f = fixture(axis); f.retire(context); const before = f.snapshot(), input = { currentTarget: f.nodes[axis] };
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).inputs[axis].onChange(input);
    const admitted = context === 'lease replacement' && delivery === 'current';
    if (admitted) { expect(hooks.writes - before.writes).toBe(2); expect(f.render().inputs[axis].value).toBe(f.nodes[axis].value); f.render().apply.onClick(); expect(f.original).toHaveBeenCalledExactlyOnceWith(1.5, axis === 'vertical' ? 4.5 : 2); expect(f.newer).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/not applied/i); }
    else expect(f.snapshot()).toEqual(before);
    expect(f.nodes[axis].isConnected).toBe(context !== 'detached');
  });
  it.each(axes.flatMap(axis => renewals.flatMap(context => deliveries.map(delivery => ({ axis, context, delivery })))))('keeps initiating $axis $delivery through $context', ({ axis, context, delivery }) => {
    const f = fixture(axis); f.renew(context); const before = f.snapshot();
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).inputs[axis].onChange({ currentTarget: f.nodes[axis] });
    if (delivery === 'current') { expect(hooks.writes - before.writes).toBe(2); expect(f.render().inputs[axis].value).toBe(f.nodes[axis].value); f.render().apply.onClick(); expect(f.original).toHaveBeenCalledExactlyOnceWith(1.5, axis === 'vertical' ? 4.5 : 2); expect(f.newer).not.toHaveBeenCalled(); expect(f.render().error).toMatch(/not applied/i); }
    else expect(f.snapshot()).toEqual(before);
  });
  it.each(axes.flatMap(axis => retirements.map(context => ({ axis, context }))))('declines retained $axis value reads after $context', ({ axis, context }) => {
    const f = fixture(axis); f.retire(context); const before = f.snapshot(), fault = new Error('retired symmetry value'); let reads = 0;
    Object.defineProperty(f.nodes[axis], 'value', { get: () => { reads++; throw fault; } });
    const invoke = () => f.retained.inputs[axis].onChange({ currentTarget: f.nodes[axis] });
    if (parent) expect(invoke).toThrow(fault); else expect(invoke).not.toThrow();
    expect(reads).toBe(parent ? 1 : 0); expect(f.snapshot()).toEqual(before);
  });
  it.each(axes)('leaves handled current %s value getters quiet', axis => {
    const f = fixture(axis), before = f.snapshot(), fault = new Error('handled symmetry value');
    Object.defineProperty(f.nodes[axis], 'value', { get: () => { throw fault; } });
    expect(() => f.retained.inputs[axis].onChange({ defaultPrevented: true, currentTarget: f.nodes[axis] })).not.toThrow(); expect(f.snapshot()).toEqual(before);
  });
  it.each(axes)('retains current %s value getter failure visibility', axis => {
    const f = fixture(axis), before = f.snapshot(), fault = new Error('current symmetry value');
    Object.defineProperty(f.nodes[axis], 'value', { get: () => { throw fault; } });
    expect(() => f.retained.inputs[axis].onChange({ currentTarget: f.nodes[axis] })).toThrow(fault); expect(f.snapshot()).toEqual(before);
  });
});
