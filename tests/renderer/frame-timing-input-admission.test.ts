import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPixelSprite } from '@aidraw/core';
import { captureSpriteFrameRangeTiming } from '../../src/common/sprite-frame-range-timing';
import { SpriteFrameRangeTimingDialog } from '../../src/renderer/components/SpriteFrameRangeTimingDialog';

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
const parent = process.env.AIDRAW_FRAME_TIMING_INPUT_ADMISSION_SUBJECT === 'parent';
const fields = [
  { index: 0, key: 'from', raw: '0002', expected: { fromIndex: 1, toIndex: 3, durationMs: 250 } },
  { index: 1, key: 'to', raw: '0003', expected: { fromIndex: 0, toIndex: 2, durationMs: 250 } },
  { index: 2, key: 'duration', raw: '00350', expected: { fromIndex: 0, toIndex: 3, durationMs: 350 } },
] as const;
type Field = typeof fields[number];
const retirements = ['reply pending', 'confirmed', 'closed', 'unmounted'] as const;
const renewals = ['repaint', 'source refresh'] as const;
const deliveries = ['retained', 'current', 'none'] as const;
function fixture(field: Field) {
  const sprite = createPixelSprite('Walk', 2, 2), first = sprite.frames[sprite.frameIds[0]];
  for (let i = 1; i < 4; i++) { const id = 'frame-' + i; sprite.frameIds.push(id); sprite.frames[id] = { ...first, id, durationMs: 100 + i * 50 }; }
  const draft = captureSpriteFrameRangeTiming(sprite);
  let settle: ((value: boolean) => void) | undefined;
  const original = vi.fn<(value: { fromIndex: number; toIndex: number; durationMs: number }) => Promise<boolean>>(() => new Promise(done => { settle = done; }));
  const newer = vi.fn<(value: { fromIndex: number; toIndex: number; durationMs: number }) => Promise<boolean>>(async () => false), close = vi.fn();
  const props: Parameters<typeof SpriteFrameRangeTimingDialog>[0] = { sprite, draft, initial: { fromIndex: 1, toIndex: 2, durationMs: 150 }, onSubmit: original, onClose: close };
  const sources = ['1', '4', '00250'].map(value => ({ isConnected: true, value }));
  const render = () => { hooks.cursor = 0; const all = descendants(SpriteFrameRangeTimingDialog(props)), inputs = all.filter(node => node.type === 'input').map(node => node.props); inputs.forEach((input, index) => input.ref(sources[index])); return { inputs, form: all.find(node => node.type === 'form')!.props, surface: all[0].props, error: all.find(node => node.props.role === 'alert')?.props.children }; };
  const initial = render(); initial.inputs.forEach((input, index) => input.onChange({ currentTarget: sources[index] }));
  const retained = render(); let current = retained;
  const snapshot = () => ({ states: [...hooks.states].map(index => hooks.values[index]), writes: hooks.writes, original: original.mock.calls.slice(), newer: newer.mock.calls.slice(), closes: close.mock.calls.slice(), sprite: JSON.stringify(sprite), draft: JSON.stringify(draft) });
  const retire = async (context: typeof retirements[number], repaint = false) => {
    if (context === 'reply pending' || context === 'confirmed') { retained.form.onSubmit({ preventDefault: vi.fn() }); if (context === 'confirmed') { settle?.(true); await flush(); } }
    else if (context === 'closed') retained.surface.onClose();
    else hooks.cleanups.forEach(cleanup => cleanup());
    current = repaint && (context === 'reply pending' || context === 'confirmed') ? render() : retained;
  };
  const renew = (context: typeof renewals[number]) => { if (context === 'source refresh') { props.sprite = { ...sprite, revision: sprite.revision + 1, name: 'Renamed' }; props.onSubmit = newer; } current = render(); };
  return { field, sprite, draft, props, sources, original, newer, close, retained, render, current: () => current, snapshot, retire, renew, settle: async (value: boolean) => { settle?.(value); await flush(); } };
}

describe('frame timing current input admission', () => {
  for (const field of fields) for (const retirement of retirements) it.each(deliveries)(`keeps quiet ${field.key} ${retirement} %s delivery`, async delivery => {
    const f = fixture(field); await f.retire(retirement, true); const before = f.snapshot();
    f.sources[field.index].value = field.raw;
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).inputs[field.index].onChange({ currentTarget: f.sources[field.index] });
    expect(f.snapshot()).toEqual(before);
    if (retirement === 'reply pending') { await f.settle(false); expect(f.original.mock.calls).toEqual([[{ fromIndex: 0, toIndex: 3, durationMs: 250 }]]); }
  });
  for (const field of fields) for (const renewal of renewals) it.each(deliveries)(`keeps current ${field.key} ${renewal} %s proposal`, async delivery => {
    const f = fixture(field); f.renew(renewal); const before = f.snapshot(); f.sources[field.index].value = field.raw;
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).inputs[field.index].onChange({ currentTarget: f.sources[field.index] });
    if (delivery !== 'current') expect(f.snapshot()).toEqual(before);
    else expect(hooks.values.find(value => value?.current?.from !== undefined)?.current[field.key]).toBe(field.raw);
    f.current().form.onSubmit({ preventDefault: vi.fn() }); await flush();
    const expected = delivery === 'current' ? field.expected : { fromIndex: 0, toIndex: 3, durationMs: 250 };
    expect(f.original.mock.calls).toEqual(renewal === 'repaint' ? [[expected]] : []);
    expect(f.newer.mock.calls).toEqual(renewal === 'source refresh' ? [[expected]] : []);
    expect(JSON.stringify(f.sprite)).toBe(before.sprite); expect(JSON.stringify(f.draft)).toBe(before.draft);
    if (renewal === 'repaint') await f.settle(false);
  });
  for (const field of fields) for (const retirement of retirements) it.each(['currentTarget', 'isConnected', 'value'] as const)(`declines retained ${field.key} ${retirement} %s getter before current lane admission`, async getter => {
    const f = fixture(field); await f.retire(retirement); const before = f.snapshot(), reads: string[] = [], event: any = {};
    const source: any = f.sources[field.index];
    if (getter === 'currentTarget') Object.defineProperty(event, 'currentTarget', { get: () => { reads.push(getter); throw new Error('retired timing read'); } });
    else { event.currentTarget = source; Object.defineProperty(source, getter, { get: () => { reads.push(getter); throw new Error('retired timing read'); } }); }
    const callback = f.retained.inputs[field.index].onChange;
    if (parent) expect(() => callback(event)).toThrow('retired timing read'); else expect(() => callback(event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []); expect(f.snapshot()).toEqual(before);
    if (retirement === 'reply pending') await f.settle(false);
  });
  for (const field of fields) it.each(['currentTarget', 'isConnected', 'value'] as const)(`keeps current ${field.key} %s getter failure visible`, getter => {
    const f = fixture(field), before = f.snapshot(), reads: string[] = [], event: any = {}, source: any = f.sources[field.index];
    if (getter === 'currentTarget') Object.defineProperty(event, 'currentTarget', { get: () => { reads.push(getter); throw new Error('current timing read'); } });
    else { event.currentTarget = source; Object.defineProperty(source, getter, { get: () => { reads.push(getter); throw new Error('current timing read'); } }); }
    expect(() => f.retained.inputs[field.index].onChange(event)).toThrow('current timing read'); expect(reads).toEqual([getter]); expect(f.snapshot()).toEqual(before);
  });
  it('keeps refused timing reply editable for the next exact proposal', async () => {
    const f = fixture(fields[2]); f.retained.form.onSubmit({ preventDefault: vi.fn() }); await f.settle(false);
    const current = f.render(); expect(current.error).toContain('Timing was not updated');
    f.sources[2].value = fields[2].raw; current.inputs[2].onChange({ currentTarget: f.sources[2] }); current.form.onSubmit({ preventDefault: vi.fn() });
    expect(f.original.mock.calls).toEqual([[{ fromIndex: 0, toIndex: 3, durationMs: 250 }], [fields[2].expected]]);
    await f.settle(false);
  });
});
