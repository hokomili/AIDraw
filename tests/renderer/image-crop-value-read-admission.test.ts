import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, IDENTITY_TRANSFORM, type ImageObject } from '@aidraw/core';
import { ImageCropFields } from '../../src/renderer/components/ImageCropFields';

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
const parent = process.env.AIDRAW_IMAGE_CROP_VALUE_READ_ADMISSION_SUBJECT === 'parent';
const fields = [
  { index: 0, key: 'x', raw: '00020', crop: { x: 20, y: 0, width: 300.5, height: 200 }, width: 75.125, height: 50 },
  { index: 1, key: 'y', raw: '00000', crop: { x: 0, y: 0, width: 300.5, height: 200 }, width: 75.125, height: 50 },
  { index: 2, key: 'width', raw: '00250.5', crop: { x: 0, y: 0, width: 250.5, height: 200 }, width: 62.625, height: 50 },
  { index: 3, key: 'height', raw: '00100.25', crop: { x: 0, y: 0, width: 300.5, height: 100.25 }, width: 75.125, height: 25.0625 },
] as const;
type Field = typeof fields[number];
const retirements = ['reply pending', 'unmounted'] as const;
const renewals = ['repaint', 'source refresh'] as const;
const deliveries = ['retained', 'current', 'none'] as const;
function fixture(field: Field) {
  const time = '2026-10-11T00:00:00.000Z';
  const object: ImageObject = { id: 'image', revision: 0, name: 'Image', createdAt: time, updatedAt: time, createdBy: HUMAN_ACTOR.id, layerId: 'layer', visible: true, locked: false, opacity: 1, blendMode: 'normal', transform: { ...IDENTITY_TRANSFORM }, type: 'image', assetId: 'asset', width: 100, height: 50, sourceWidth: 400, sourceHeight: 200, filters: [] };
  let settle: ((value: boolean) => void) | undefined, source = object, commit: (next: ImageObject) => Promise<boolean>;
  const original = vi.fn<(next: ImageObject) => Promise<boolean>>(() => new Promise(done => { settle = done; })), newer = vi.fn<(next: ImageObject) => Promise<boolean>>(async () => false);
  commit = original;
  const render = () => { hooks.cursor = 0; const all = descendants(ImageCropFields({ object: source, onApply: commit })); return { inputs: all.filter(node => node.type === 'input').map(node => node.props), form: all.find(node => node.type === 'form')!.props, error: all.find(node => node.props.role === 'alert')?.props.children }; };
  const initial = render();
  initial.inputs[2].onChange({ target: { value: '00300.5' } });
  const retained = render(); let current = retained;
  const states = () => [...hooks.states].map(index => hooks.values[index]);
  const refresh = (context: typeof retirements[number] | typeof renewals[number]) => {
    if (context === 'reply pending') { retained.form.onSubmit({ preventDefault: vi.fn() }); current = render(); }
    else if (context === 'unmounted') { hooks.cleanups.forEach(cleanup => cleanup()); current = retained; }
    else { if (context === 'source refresh') { source = { ...object, revision: 1, width: 80, height: 40 }; commit = newer; } current = render(); }
  };
  return { object, initial, retained, render, states, original, newer, refresh, current: () => current, settle: async (value: boolean) => { settle?.(value); await flush(); }, field };
}
const frozen = (f: ReturnType<typeof fixture>) => ({ writes: hooks.writes, state: f.states(), originalCalls: f.original.mock.calls.slice(), newerCalls: f.newer.mock.calls.slice(), object: JSON.stringify(f.object) });
const blocked = fields.flatMap(field => retirements.flatMap(context => deliveries.map(delivery => ({ field, context, delivery }))));
const refreshed = fields.flatMap(field => renewals.flatMap(context => deliveries.map(delivery => ({ field, context, delivery }))));
const changed = fields.flatMap(field => retirements.flatMap(context => ['target', 'value'].map(getter => ({ field, context, getter }))));
const currentErrors = fields.flatMap(field => ['target', 'value'].map(getter => ({ field, getter })));
describe('image crop value current read admission', () => {
  it.each(blocked)('keeps $field.key drafts unchanged for $delivery during $context', async ({ field, context, delivery }) => {
    const f = fixture(field); f.refresh(context); const before = frozen(f), event = { target: { value: field.raw } };
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).inputs[field.index].onChange(event);
    expect(frozen(f)).toEqual(before);
    if (context === 'reply pending') { expect(f.original).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ revision: 0, width: 75.125, height: 50, crop: { x: 0, y: 0, width: 300.5, height: 200 } })); await f.settle(false); expect(f.render().inputs[2].value).toBe('00300.5'); expect(f.render().error).toMatch(/not applied/i); }
  });
  it.each(refreshed)('retains initiating geometry for $field.key $delivery through $context', async ({ field, context, delivery }) => {
    const f = fixture(field); f.refresh(context); const before = frozen(f);
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).inputs[field.index].onChange({ target: { value: field.raw } });
    if (delivery === 'none') expect(frozen(f)).toEqual(before);
    else { const view = f.render(); expect(view.inputs[field.index].value).toBe(field.raw); expect(hooks.writes - before.writes).toBe(2); expect(f.object).toEqual(JSON.parse(before.object)); view.form.onSubmit({ preventDefault: vi.fn() }); expect(f.original).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ revision: 0, width: field.width, height: field.height, crop: field.crop })); expect(f.newer).not.toHaveBeenCalled(); await f.settle(false); expect(f.render().inputs[field.index].value).toBe(field.raw); expect(f.render().error).toMatch(/not applied/i); }
  });
  it.each(changed)('declines retained $field.key $getter reads during $context', ({ field, context, getter }) => {
    const f = fixture(field); f.refresh(context); const before = frozen(f), fault = new Error('retired crop read'), target = { value: field.raw }, event = { target }; let reads = 0;
    Object.defineProperty(getter === 'target' ? event : target, getter, { get: () => { reads++; throw fault; } });
    const invoke = () => f.retained.inputs[field.index].onChange(event);
    if (parent) expect(invoke).toThrow(fault); else expect(invoke).not.toThrow();
    expect(reads).toBe(parent ? 1 : 0); expect(frozen(f)).toEqual(before);
  });
  it.each(currentErrors)('retains current $field.key $getter error visibility', ({ field, getter }) => {
    const f = fixture(field), before = frozen(f), fault = new Error('current crop read'), target = { value: field.raw }, event = { target };
    Object.defineProperty(getter === 'target' ? event : target, getter, { get: () => { throw fault; } });
    expect(() => f.retained.inputs[field.index].onChange(event)).toThrow(fault); expect(frozen(f)).toEqual(before);
  });
  it('allows a new value after refused settlement while retaining the original edit callback', async () => {
    const f = fixture(fields[2]); f.refresh('reply pending'); await f.settle(false); const view = f.render(); expect(view.error).toMatch(/not applied/i); view.inputs[2].onChange({ target: { value: '00250.5' } }); expect(f.render().error).toBeUndefined(); f.render().form.onSubmit({ preventDefault: vi.fn() }); expect(f.original).toHaveBeenCalledTimes(2); expect(f.original.mock.calls[1]).toEqual([expect.objectContaining({ revision: 0, width: 62.625, height: 50, crop: { x: 0, y: 0, width: 250.5, height: 200 } })]); await f.settle(false); expect(f.render().inputs[2].value).toBe('00250.5');
  });
});
