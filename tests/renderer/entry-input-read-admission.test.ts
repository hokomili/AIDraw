import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryDialog } from '../../src/renderer/components/EditorDialog';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, writes: 0, states: new Set<number>(), cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useState: (initial: any) => { const index = hooks.cursor++; hooks.states.add(index); if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void | (() => void)) => { const index = hooks.cursor++; if (hooks.values[index]) return; hooks.values[index] = true; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; hooks.states.clear(); hooks.cleanups = []; });
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

const parent = process.env.AIDRAW_ENTRY_INPUT_READ_ADMISSION_SUBJECT === 'parent';
const types = ['text', 'number'] as const;
const retirements = ['reply pending', 'closed', 'unmounted'] as const;
const renewals = ['repaint', 'source refresh'] as const;
const deliveries = ['retained', 'current', 'none'] as const;
function fixture(type: typeof types[number]) {
  const staged = type === 'text' ? '  Idle draft  ' : '00250', proposal = type === 'text' ? '  Running pose  ' : '00350';
  let settle: (() => void) | undefined, reject: ((error: Error) => void) | undefined;
  const original = vi.fn<(value: string) => Promise<void>>(() => new Promise((yes, no) => { settle = yes; reject = no; }));
  const newer = vi.fn<(value: string) => Promise<void>>(async () => undefined), close = vi.fn();
  const props: Parameters<typeof EntryDialog>[0] = { title: 'Entry', label: 'Value', type, initialValue: type === 'text' ? 'Idle' : '150', validate: value => value.trim() ? undefined : 'Required', onSubmit: original, onClose: close };
  const source = { isConnected: true, value: staged };
  const render = () => { hooks.cursor = 0; const all = descendants(EntryDialog(props)), input = all.find(node => node.type === 'input')!.props; input.ref(source); return { input, form: all.find(node => node.type === 'form')!.props, surface: all[0].props, error: all.find(node => node.props.role === 'alert')?.props.children }; };
  const first = render(); first.input.onChange({ currentTarget: source }); const retained = render(); let current = retained;
  const snapshot = () => ({ states: [...hooks.states].map(index => hooks.values[index]), writes: hooks.writes, original: original.mock.calls.slice(), newer: newer.mock.calls.slice(), closes: close.mock.calls.slice() });
  const retire = (context: typeof retirements[number], repaint = false) => {
    if (context === 'reply pending') retained.form.onSubmit({ preventDefault: vi.fn() });
    else if (context === 'closed') retained.surface.onClose();
    else hooks.cleanups.forEach(cleanup => cleanup());
    current = repaint && context === 'reply pending' ? render() : retained;
  };
  const renew = (context: typeof renewals[number]) => { if (context === 'source refresh') { props.label = 'Refreshed value'; props.initialValue = 'New opening'; props.returnFocusRef = { current: null }; props.onSubmit = newer; } current = render(); };
  return { staged, proposal, source, original, newer, close, props, retained, render, current: () => current, snapshot, retire, renew, settle: async (failed = false) => { if (failed) reject?.(new Error('Rejected entry')); else settle?.(); await flush(); } };
}
describe('entry input current read admission', () => {
  for (const type of types) for (const retirement of retirements) it.each(deliveries)(`keeps quiet ${type} ${retirement} %s delivery`, async delivery => {
    const f = fixture(type); f.retire(retirement, true); const before = f.snapshot(); f.source.value = f.proposal;
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).input.onChange({ currentTarget: f.source });
    expect(f.snapshot()).toEqual(before);
    if (retirement === 'reply pending') { await f.settle(); expect(f.original.mock.calls).toEqual([[f.staged]]); }
  });
  for (const type of types) for (const renewal of renewals) it.each(deliveries)(`keeps current ${type} ${renewal} %s raw proposal`, async delivery => {
    const f = fixture(type); f.renew(renewal); const before = f.snapshot(); f.source.value = f.proposal;
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).input.onChange({ currentTarget: f.source });
    if (delivery !== 'current') expect(f.snapshot()).toEqual(before); else expect(hooks.values[1].current).toBe(f.proposal);
    f.current().form.onSubmit({ preventDefault: vi.fn() }); await flush(); const raw = delivery === 'current' ? f.proposal : f.staged;
    expect(f.original.mock.calls).toEqual(renewal === 'repaint' ? [[raw]] : []); expect(f.newer.mock.calls).toEqual(renewal === 'source refresh' ? [[raw]] : []);
    if (renewal === 'repaint') await f.settle();
  });
  for (const type of types) for (const retirement of retirements) it.each(['currentTarget', 'isConnected'] as const)(`declines retained ${type} ${retirement} %s getter before lane admission`, async getter => {
    const f = fixture(type); f.retire(retirement); const before = f.snapshot(), reads: string[] = [], event: any = {};
    if (getter === 'currentTarget') Object.defineProperty(event, 'currentTarget', { get: () => { reads.push(getter); throw new Error('retired entry read'); } });
    else { event.currentTarget = f.source; Object.defineProperty(f.source, 'isConnected', { get: () => { reads.push(getter); throw new Error('retired entry read'); } }); }
    if (parent) expect(() => f.retained.input.onChange(event)).toThrow('retired entry read'); else expect(() => f.retained.input.onChange(event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []); expect(f.snapshot()).toEqual(before); if (retirement === 'reply pending') await f.settle();
  });
  for (const type of types) it.each(retirements)(`retains quiet ${type} %s value getter behind existing lane admission`, async retirement => {
    const f = fixture(type); f.retire(retirement); const before = f.snapshot(), reads: string[] = [];
    Object.defineProperty(f.source, 'value', { get: () => { reads.push('value'); throw new Error('retired value'); } });
    expect(() => f.retained.input.onChange({ currentTarget: f.source })).not.toThrow(); expect(reads).toEqual([]); expect(f.snapshot()).toEqual(before);
    if (retirement === 'reply pending') await f.settle();
  });
  for (const type of types) it.each(['currentTarget', 'isConnected', 'value'] as const)(`retains current ${type} %s getter failure visibility`, getter => {
    const f = fixture(type), before = f.snapshot(), reads: string[] = [], event: any = {};
    if (getter === 'currentTarget') Object.defineProperty(event, 'currentTarget', { get: () => { reads.push(getter); throw new Error('current entry read'); } });
    else { event.currentTarget = f.source; Object.defineProperty(f.source, getter, { get: () => { reads.push(getter); throw new Error('current entry read'); } }); }
    expect(() => f.retained.input.onChange(event)).toThrow('current entry read'); expect(reads).toEqual([getter]); expect(f.snapshot()).toEqual(before);
  });
  it.each(types)('retains %s ambiguous reply feedback until an explicit editable retry', async type => {
    const f = fixture(type); f.retained.form.onSubmit({ preventDefault: vi.fn() }); await f.settle(true); const current = f.render();
    expect(current.error).toContain('Could not confirm'); f.source.value = f.proposal; current.input.onChange({ currentTarget: f.source }); current.form.onSubmit({ preventDefault: vi.fn() });
    expect(f.original.mock.calls).toEqual([[f.staged], [f.proposal]]); await f.settle();
  });
  it.each(types)('keeps %s editable after ordinary resolved settlement', async type => {
    const f = fixture(type); f.retained.form.onSubmit({ preventDefault: vi.fn() }); await f.settle(); const current = f.render();
    f.source.value = f.proposal; current.input.onChange({ currentTarget: f.source }); current.form.onSubmit({ preventDefault: vi.fn() });
    expect(f.original.mock.calls).toEqual([[f.staged], [f.proposal]]); await f.settle(); expect(f.close).not.toHaveBeenCalled();
  });
});
