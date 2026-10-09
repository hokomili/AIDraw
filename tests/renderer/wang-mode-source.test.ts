import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WangTerrainSetEditor } from '../../src/renderer/components/WangTerrainManager';

const hooks = vi.hoisted(() => ({ values: [] as Array<{ current: unknown }>, cursor: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: () => undefined,
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; });

const elements = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(elements) : value?.props ? [value, ...elements(value.props.children)] : [];
const parentSubject = process.env.AIDRAW_WANG_MODE_SUBJECT === 'parent';
function fixture() {
  hooks.values = []; hooks.cursor = 0;
  const onChangeType = vi.fn();
  const props: Parameters<typeof WangTerrainSetEditor>[0] = { set: { id: 'land', name: 'Land', type: 'mixed', colors: [], tiles: [] }, children: null, onRename: vi.fn(), onChangeType, onChangeColor: vi.fn(), onDeleteColor: vi.fn(), pending: false };
  const refs: Array<(source: any) => void> = [];
  let source: any = { isConnected: true, disabled: false, value: 'mixed' };
  const render = () => {
    hooks.cursor = 0;
    refs.splice(0).forEach(ref => ref(null));
    const control = elements(WangTerrainSetEditor(props)).find(element => element.type === 'select')!;
    source.value = props.set.type;
    if (typeof control.props.ref === 'function') { control.props.ref(source); refs.push(control.props.ref); }
    const eventSource = source;
    return { control, source: eventSource, change: (value: string, eventOverrides: Record<string, unknown> = {}) => { eventSource.value = value; control.props.onChange({ currentTarget: eventSource, target: eventSource, defaultPrevented: false, ...eventOverrides }); } };
  };
  const release = () => refs.splice(0).forEach(ref => ref(null));
  const replaceSource = () => { source.isConnected = false; source = { isConnected: true, disabled: false, value: props.set.type }; };
  return { props, onChangeType, render, release, replaceSource, first: render() };
}

describe('Wang mode field source ownership', () => {
  const retirements = ['detached', 'foreign source', 'released connected ref', 'unmounted', 'replaced control', 'selected set changed', 'callback changed', 'mode publication', 'pending publication'] as const;
  for (const value of ['edge', 'corner']) it.each(retirements)(`${value} refuses a %s mode field`, retirement => {
    const f = fixture(), old = f.first, extra: Record<string, unknown> = {};
    if (retirement === 'detached') old.source.isConnected = false;
    if (retirement === 'foreign source') extra.currentTarget = { isConnected: true, disabled: false, value };
    if (retirement === 'released connected ref' || retirement === 'unmounted') f.release();
    if (retirement === 'replaced control') { f.replaceSource(); f.render(); }
    if (retirement === 'selected set changed') { f.props.set = { ...f.props.set, id: 'water' }; f.render(); }
    if (retirement === 'callback changed') { f.props.onChangeType = vi.fn(); f.render(); }
    if (retirement === 'mode publication') { f.props.set = { ...f.props.set, type: 'corner' }; f.render(); }
    if (retirement === 'pending publication') { f.props.pending = true; f.render(); }
    const before = structuredClone(f.props.set); old.change(value, extra);
    expect(f.onChangeType.mock.calls).toEqual(parentSubject ? [[value]] : []);
    if (f.props.onChangeType !== f.onChangeType) expect(f.props.onChangeType).not.toHaveBeenCalled();
    expect(f.props.set).toEqual(before);
  });
  it.each(['edge', 'corner'])('refuses disabled source delivery for %s', value => {
    const f = fixture(); f.first.source.disabled = true; f.first.change(value);
    expect(f.onChangeType.mock.calls).toEqual(parentSubject ? [[value]] : []);
  });
  for (const value of ['edge', 'corner']) it.each(['handled', 'pending'])(`${value} retains %s refusal`, reason => {
    const f = fixture(); if (reason === 'pending') f.props.pending = true;
    const current = f.render(), before = structuredClone(f.props.set); current.change(value, { defaultPrevented: reason === 'handled' });
    expect(f.props.onChangeType).not.toHaveBeenCalled(); expect(f.props.set).toEqual(before);
  });
  for (const value of ['edge', 'corner', 'mixed']) it.each(['ordinary', 'metadata refresh', 'callback refresh'])(`${value} admits the current %s mode control`, refresh => {
    const f = fixture();
    if (refresh === 'metadata refresh') f.props.set = { ...f.props.set, name: 'Current terrain' };
    if (refresh === 'callback refresh') f.props.onChangeType = vi.fn();
    const current = f.render(), before = structuredClone(f.props.set); current.change(value);
    expect(f.props.onChangeType).toHaveBeenCalledExactlyOnceWith(value); expect(f.props.set).toEqual(before);
    expect(current.control.props.value).toBe(before.type); expect(current.control.props['aria-label']).toBe(`Wang set ${before.id} mode`);
    expect(current.control.props.disabled).not.toBe(true); expect(current.control.props.tabIndex).not.toBe(-1);
  });
  it.each(['edge', 'corner'])('keeps the successor registered after older cleanup for %s', value => {
    const f = fixture(), old = f.first, current = f.render();
    if (typeof old.control.props.ref === 'function') old.control.props.ref(null);
    current.change(value); expect(f.onChangeType).toHaveBeenCalledExactlyOnceWith(value);
  });
});
