import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetSliceReview, type TilesetSliceReviewProps } from '../../src/renderer/components/TilesetSliceEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useLayoutEffect: (setup: () => void) => { hooks.cursor++; setup(); },
}));
afterEach(() => { hooks.values = []; hooks.cursor = 0; });
const names = ['source-position', 'tile-id', 'acknowledged'] as const;
type Field = typeof names[number];
const retirements = ['retained repaint', 'retained replacement', 'current pending', 'retained pending'] as const;
const getters = ['counting', 'throwing'] as const;
const parent = process.env.AIDRAW_SLICE_REVIEW_READ_SUBJECT === 'parent';
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const impact = { metadataTiles: 1, preservedMetadataTiles: 1, reframedMetadataTiles: 1, remappedMetadataTileIds: 0, droppedMetadataTiles: 0, droppedAnimationFrames: 0, droppedCollisionShapes: 0, droppedCustomProperties: 0, droppedWangColors: 0, droppedWangTiles: 0 };
function fixture() {
  const props: TilesetSliceReviewProps = { result: { kind: 'plan', columns: 4, rows: 1, impact }, remap: 'source-position', layoutChanged: true, draftChanged: true, requiresAcknowledgement: true, acknowledged: false, pending: false, onRemapChange: vi.fn(), onAcknowledgedChange: vi.fn(), onReset: vi.fn(), onApply: vi.fn(), radioName: 'review-read-admission' };
  const sources = new Map(names.map(name => [name, { isConnected: true, checked: false }]));
  const render = () => {
    hooks.cursor = 0; const inputs = descendants(TilesetSliceReview(props)).filter(node => node.type === 'input').map(node => node.props);
    inputs.forEach((input, index) => input.ref?.(sources.get(names[index])));
    return { get: (name: Field) => inputs[names.indexOf(name)] };
  };
  const first = render(); let current = first;
  const retire = (kind: typeof retirements[number], field: Field) => { if (kind === 'retained replacement') sources.set(field, { isConnected: true, checked: false }); if (kind.includes('pending')) props.pending = true; current = render(); return kind === 'current pending' ? current : first; };
  const snapshot = () => ({ props: JSON.stringify({ result: props.result, remap: props.remap, pending: props.pending, acknowledged: props.acknowledged }), sources: [...sources], registrations: [...hooks.values[0].current], leases: [...hooks.values[1].current], currentLease: hooks.values[2].current, callbacks: [props.onRemapChange, props.onAcknowledgedChange, props.onReset, props.onApply].map(callback => (callback as ReturnType<typeof vi.fn>).mock.calls.slice()) });
  const quiet = () => [props.onRemapChange, props.onAcknowledgedChange, props.onReset, props.onApply].forEach(callback => expect(callback).not.toHaveBeenCalled());
  const forward = (field: Field, checked = true) => { expect(props.onRemapChange).toHaveBeenCalledTimes(field === 'acknowledged' ? 0 : 1); expect(props.onAcknowledgedChange).toHaveBeenCalledTimes(field === 'acknowledged' ? 1 : 0); if (field === 'acknowledged') expect(props.onAcknowledgedChange).toHaveBeenCalledExactlyOnceWith(checked); else expect(props.onRemapChange).toHaveBeenCalledExactlyOnceWith(field); expect(props.onReset).not.toHaveBeenCalled(); expect(props.onApply).not.toHaveBeenCalled(); };
  return { props, sources, first, render, retire, snapshot, quiet, forward };
}

describe('slice review current read admission', () => {
  for (const field of names) for (const retirement of retirements) it.each(['plain', 'none'] as const)('keeps quiet ' + field + ' ' + retirement + ' %s delivery', delivery => {
    const f = fixture(), view = f.retire(retirement, field), before = f.snapshot();
    if (delivery === 'plain') view.get(field).onChange({ currentTarget: f.sources.get(field), target: { checked: true } });
    expect(f.snapshot()).toEqual(before); f.quiet();
  });
  for (const field of names) for (const retirement of retirements) it.each(getters)('declines retained ' + field + ' ' + retirement + ' %s currentTarget reader before admission', getter => {
    const f = fixture(), view = f.retire(retirement, field), before = f.snapshot(), reads: string[] = [];
    const event = { get currentTarget() { reads.push('currentTarget'); if (getter === 'throwing') throw new Error('review currentTarget read'); return f.sources.get(field); } };
    if (parent && getter === 'throwing') expect(() => view.get(field).onChange(event)).toThrow('review currentTarget read'); else expect(() => view.get(field).onChange(event)).not.toThrow();
    expect(reads).toEqual(parent ? ['currentTarget'] : []); expect(f.snapshot()).toEqual(before); f.quiet();
  });
  it.each(names)('keeps current registered %s forwarding and ignores foreign target getters', field => {
    const f = fixture(), source = f.sources.get(field)!, reads: string[] = []; source.checked = true;
    f.first.get(field).onChange({ get currentTarget() { reads.push('currentTarget'); return source; }, get target(): never { throw new Error('foreign target read'); } });
    expect(reads).toEqual(field === 'acknowledged' ? ['currentTarget', 'currentTarget'] : ['currentTarget']); f.forward(field);
  });
  for (const field of names) it.each(['currentTarget', 'isConnected'] as const)('keeps current ' + field + ' %s getter failure visible', getter => {
    const f = fixture(), source = f.sources.get(field)!, reads: string[] = [];
    if (getter === 'isConnected') Object.defineProperty(source, 'isConnected', { get() { reads.push(getter); throw new Error('review ' + getter + ' read'); } });
    const event = getter === 'currentTarget' ? { get currentTarget(): never { reads.push(getter); throw new Error('review currentTarget read'); } } : { currentTarget: source };
    expect(() => f.first.get(field).onChange(event)).toThrow('review ' + getter + ' read'); expect(reads).toEqual([getter]); f.quiet();
  });
  it.each([false, true])('keeps exact current acknowledgment %s without applying', checked => {
    const f = fixture(), source = f.sources.get('acknowledged')!; source.checked = checked;
    f.first.get('acknowledged').onChange({ currentTarget: source, target: { checked: !checked } }); f.forward('acknowledged', checked);
  });
  it.each(retirements)('keeps declined acknowledgment checked getters untouched for %s', retirement => {
    const f = fixture(), view = f.retire(retirement, 'acknowledged'), source = f.sources.get('acknowledged')!, reads: string[] = [];
    Object.defineProperty(source, 'checked', { get() { reads.push('checked'); throw new Error('declined checked read'); } });
    expect(() => view.get('acknowledged').onChange({ currentTarget: source })).not.toThrow(); expect(reads).toEqual([]); f.quiet();
  });
  it.each(names)('keeps current %s live after older ref cleanup', field => {
    const f = fixture(), current = f.render(); f.first.get(field).ref(null);
    f.sources.get(field)!.checked = true; current.get(field).onChange({ currentTarget: f.sources.get(field) }); f.forward(field);
  });
  it.each(names)('keeps current %s registry cleanup before forwarding', field => {
    const f = fixture(); f.first.get(field).ref(null); f.first.get(field).onChange({ currentTarget: f.sources.get(field) }); f.quiet();
  });
});
