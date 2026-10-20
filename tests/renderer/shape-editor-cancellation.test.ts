import type { ReactElement } from 'react';
import type { CollisionShape } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollisionPointEditor } from '../../src/renderer/components/CollisionPointEditor';
import { MapObjectTypeSelect } from '../../src/renderer/components/MapObjectTypeSelect';

const subject = process.env.AIDRAW_SHAPE_EDITOR_CANCELLATION_SUBJECT;
if (subject !== 'parent' && subject !== 'final') throw new Error('An admitted shape-editor cancellation subject is required.');
const finalSubject = subject === 'final';
const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (initial: unknown) => { const at = hooks.cursor++; return hooks.values[at] ?? (hooks.values[at] = { current: initial }); },
  useState: (initial: any) => {
    const at = hooks.cursor++; if (!(at in hooks.values)) hooks.values[at] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[at], (next: any) => { hooks.values[at] = typeof next === 'function' ? next(hooks.values[at]) : next; }];
  },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps?: unknown[]) => {
    const at = hooks.cursor++, previous = hooks.values[at];
    if (deps && previous?.deps?.length === deps.length && deps.every((value, index) => value === previous.deps[index])) return;
    previous?.cleanup?.(); const cleanup = setup(); hooks.values[at] = { deps, cleanup }; if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; });
function descendants(value: any): ReactElement<any>[] { if (Array.isArray(value)) return value.flatMap(descendants); return value?.props ? [value, ...descendants(value.props.children)] : []; }
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const key = (value: string) => ({ key: value, defaultPrevented: false, nativeEvent: { isComposing: false }, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() });
function eventProbe(cancelled: boolean, value: string) {
  const reads = { target: 0, currentTarget: 0, value: 0 };
  const source = { get value() { reads.value++; return value; } };
  const event = { defaultPrevented: cancelled, get target() { reads.target++; return source; }, get currentTarget() { reads.currentTarget++; return source; } };
  return { event, reads };
}
function pointFixture(type: 'polygon' | 'polyline', kind: 'collision' | 'map object') {
  const shape: CollisionShape = { id: 'constructor', type, x: 10, y: -5, points: [{ x: 0.5, y: -2.25 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }], properties: JSON.parse('{"numericText":"0012","solid":true,"__proto__":"own"}') };
  const onChange = vi.fn<(shape: CollisionShape, label: string) => Promise<boolean>>(async () => true);
  const props = { shape, sourceKey: 'revision-0/tile-1/shape', onChange, kind, disabled: false };
  const render = () => {
    hooks.cursor = 0; const elements = descendants(CollisionPointEditor(props));
    return { inputs: elements.filter(entry => entry.type === 'input').map(entry => entry.props),
      number: elements.find(entry => entry.props['aria-label']?.endsWith(' point number'))!.props,
      button: (label: string) => elements.find(entry => entry.type === 'button' && entry.props.children === label)!.props,
      keyboard: elements.find(entry => entry.props.className === 'collision-point-coordinates')!.props.onKeyDown };
  };
  return { shape, props, onChange, render };
}
const pointRoutes = ['X', 'Y', 'Previous', 'Next', 'Apply coordinates', 'Reset coordinates', 'Insert point after', 'Delete point'] as const;
describe('shared shape editor native-event cancellation', () => {
  for (const cancelled of [true, false]) for (const kind of ['collision', 'map object'] as const) for (const type of ['polygon', 'polyline'] as const) for (const route of pointRoutes)
    it((cancelled ? '[change] cancelled ' : 'ordinary ') + kind + ' ' + type + ' ' + route + ' retains its event owner', async () => {
      const f = pointFixture(type, kind), before = structuredClone(f.shape);
      let view = f.render();
      if (route === 'Previous') { view.number.onCommit(2); view = f.render(); }
      if (route === 'Apply coordinates' || route === 'Reset coordinates') { view.inputs[0].onChange(eventProbe(false, '03.7500').event); view = f.render(); }
      const indexBefore = view.number.value, rawBefore = view.inputs.map(input => input.value), e = eventProbe(cancelled, '03.7500');
      const accepted = !cancelled || !finalSubject;
      if (route === 'X' || route === 'Y') view.inputs[route === 'X' ? 0 : 1].onChange(e.event);
      else view.button(route).onClick(e.event);
      await settle();
      const after = f.render();
      if (route === 'X' || route === 'Y') {
        const at = route === 'X' ? 0 : 1;
        expect(e.reads).toEqual(accepted ? { target: 0, currentTarget: 1, value: 1 } : { target: 0, currentTarget: 0, value: 0 });
        expect(after.inputs[at].value).toBe(accepted ? '03.7500' : rawBefore[at]); expect(String(after.inputs[1 - at].value)).toBe(String(rawBefore[1 - at]));
        after.keyboard(key('Enter')); await settle();
        expect(f.onChange).toHaveBeenCalledTimes(accepted ? 1 : 0);
        if (accepted) expect(f.onChange).toHaveBeenCalledExactlyOnceWith({ ...before, points: [{ x: at === 0 ? 3.75 : 0.5, y: at === 1 ? 3.75 : -2.25 }, ...before.points!.slice(1)] }, 'Edit ' + kind + ' point coordinates');
      } else {
        expect(e.reads).toEqual({ target: 0, currentTarget: 0, value: 0 });
        if (route === 'Previous' || route === 'Next') {
          expect(after.number.value).toBe(accepted ? indexBefore + (route === 'Previous' ? -1 : 1) : indexBefore); expect(f.onChange).not.toHaveBeenCalled();
        } else if (route === 'Reset coordinates') {
          expect(after.inputs[0].value).toBe(accepted ? before.points![0].x : '03.7500'); expect(f.onChange).not.toHaveBeenCalled();
        } else {
          expect(f.onChange).toHaveBeenCalledTimes(accepted ? 1 : 0);
          if (accepted) {
            const expected = route === 'Apply coordinates' ? [{ x: 3.75, y: -2.25 }, ...before.points!.slice(1)]
              : route === 'Insert point after' ? [before.points![0], { x: 4, y: -1 }, ...before.points!.slice(1)] : before.points!.slice(1);
            expect(f.onChange.mock.calls[0][0]).toEqual({ ...before, points: expected });
            expect(f.onChange.mock.calls[0][1]).toBe((route === 'Apply coordinates' ? 'Edit ' : route === 'Insert point after' ? 'Insert ' : 'Delete ') + kind + (route === 'Apply coordinates' ? ' point coordinates' : ' point'));
          }
          if (route === 'Apply coordinates') expect(after.inputs[0].value).toBe(accepted ? before.points![0].x : '03.7500');
          if (!accepted) expect(after.number.value).toBe(indexBefore);
        }
      }
      expect(f.shape).toEqual(before);
    });
  const conversions = [
    { from: 'rectangle', to: 'ellipse', valid: true }, { from: 'ellipse', to: 'rectangle', valid: true },
    { from: 'polygon', to: 'polyline', valid: true }, { from: 'rectangle', to: 'polygon', valid: false },
  ] as const;
  for (const cancelled of [true, false]) for (const conversion of conversions)
    it((cancelled ? '[change] cancelled ' : 'ordinary ') + conversion.from + ' to ' + conversion.to + ' type change retains its event owner', () => {
      const object: CollisionShape = { id: 'constructor', type: conversion.from, x: -2.5, y: 3, width: 16, height: 8, ...(conversion.from === 'polygon' ? { points: [{ x: 0, y: 0 }, { x: 16, y: 0 }, { x: 8, y: 8 }] } : {}), properties: JSON.parse('{"numericText":"0012","solid":true,"__proto__":"own"}') };
      const before = structuredClone(object), onChange = vi.fn(), onInvalid = vi.fn();
      hooks.cursor = 0; const view = MapObjectTypeSelect({ object, label: 'Map object type', disabled: false, creationAction: '+ Object', onChange, onInvalid }).props;
      const e = eventProbe(cancelled, conversion.to), accepted = !cancelled || !finalSubject;
      view.onChange(e.event);
      expect(e.reads).toEqual(accepted ? { target: 1, currentTarget: 0, value: 1 } : { target: 0, currentTarget: 0, value: 0 });
      expect(onChange).toHaveBeenCalledTimes(accepted && conversion.valid ? 1 : 0); expect(onInvalid).toHaveBeenCalledTimes(accepted && !conversion.valid ? 1 : 0);
      if (accepted && conversion.valid) expect(onChange).toHaveBeenCalledExactlyOnceWith({ ...before, type: conversion.to });
      if (accepted && !conversion.valid) expect(onInvalid).toHaveBeenCalledWith(expect.stringContaining('Use + Object'));
      expect(object).toEqual(before);
    });
});
