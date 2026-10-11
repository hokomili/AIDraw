import type { ReactElement } from 'react';
import { createPixelSprite, createPixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetSliceEditor, TilesetSliceReview } from '../../src/renderer/components/TilesetSliceEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'slice-field-source', useMemo: (create: () => unknown) => create(), useCallback: (callback: unknown) => callback, useEffect: () => undefined,
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useState: (initial: any) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (next: any) => { hooks.writes++; hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const index = hooks.cursor++, previous = hooks.values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); const cleanup = setup(); hooks.values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.writes = 0; });
const fields = ['tileWidth', 'tileHeight', 'margin', 'spacing'] as const;
type Field = typeof fields[number];
type Retirement = 'detached' | 'unregistered' | 'connected replacement' | 'foreign input' | 'other registered field' | 'source revision' | 'unmounted' | 'pending';
const editValue = (field: Field) => field === 'tileWidth' || field === 'tileHeight' ? '8' : '1';
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
function fixture() {
  const sourceSprite = createPixelSprite('Slice source', 32, 16), tileset = createPixelTileset('Slice tiles', sourceSprite.id, 16, 16, 2, 1);
  const onCommit = vi.fn<Parameters<typeof TilesetSliceEditor>[0]['onCommit']>(async () => false);
  const props = { palette: [], tileset, sourceSprite, selectedTileId: 0, onCommit };
  const sources = new Map(fields.map(field => [field, { isConnected: true, value: '' }]));
  const render = () => { hooks.cursor = 0; const elements = descendants(TilesetSliceEditor(props)), inputs = elements.filter(element => element.type === 'input').map(element => element.props); expect(inputs).toHaveLength(4); inputs.forEach((input, index) => input.ref?.(sources.get(fields[index]))); return { get: (field: Field) => inputs[fields.indexOf(field)], review: elements.find(element => element.type === TilesetSliceReview)!.props }; };
  const change = (view: ReturnType<typeof render>, field: Field, value: string, source = sources.get(field)!, targetValue = value) => { source.value = value; view.get(field).onChange({ currentTarget: source, target: { value: targetValue } }); };
  const replace = (field: Field) => { const source = { isConnected: true, value: '' }; sources.set(field, source); return source; };
  const peer = (field: Field) => fields[(fields.indexOf(field) + 1) % fields.length];
  const retire = (mode: Retirement, field: Field, old: ReturnType<typeof render>) => {
    let source = sources.get(field)!;
    if (mode === 'detached') source.isConnected = false;
    if (mode === 'unregistered') old.get(field).ref?.(null);
    if (mode === 'connected replacement') { replace(field); render(); }
    if (mode === 'foreign input') source = { isConnected: true, value: '' };
    if (mode === 'other registered field') source = sources.get(peer(field))!;
    if (mode === 'source revision') { props.tileset = { ...props.tileset, revision: props.tileset.revision + 1 }; render(); }
    if (mode === 'unmounted') hooks.cleanups.forEach(cleanup => cleanup());
    if (mode === 'pending') { change(old, 'tileWidth', '8'); render().review.onApply(); }
    return source;
  };
  return { props, onCommit, sources, render, change, replace, peer, retire };
}


const parentReadSubject = process.env.AIDRAW_SLICE_FIELD_READ_SUBJECT === 'parent';
const valueRetirements = ['unmounted', 'source revision', 'pending'] as const;
const ownerRetirements = ['detached', 'unregistered', 'connected replacement', 'foreign input', 'other registered field', 'unregistered current cleanup'] as const;
function ownerRetire(f: ReturnType<typeof fixture>, field: Field, old: ReturnType<ReturnType<typeof fixture>['render']>, mode: typeof ownerRetirements[number]) {
  if (mode !== 'unregistered current cleanup') return f.retire(mode, field, old);
  const current = f.render(); old.get(field).ref?.(null); current.get(field).ref?.(null); return f.sources.get(field)!;
}
describe('slice field current value admission', () => {
  for (const field of fields) {
    it.each(valueRetirements)(`declines quiet retired ${field} value during %s`, mode => {
      const f = fixture(), old = f.render(), source = f.retire(mode, field, old), writes = hooks.writes;
      source.value = editValue(field); old.get(field).onChange({ currentTarget: source, target: { value: '99' } });
      expect(hooks.writes).toBe(writes); expect(f.onCommit).toHaveBeenCalledTimes(mode === 'pending' ? 1 : 0);
    });
    for (const getter of ['counting', 'throwing'] as const) {
      it.each(valueRetirements)(`declines retired ${field} ${getter} value getter during %s`, mode => {
        const f = fixture(), old = f.render(), source = f.retire(mode, field, old), writes = hooks.writes; let reads = 0;
        Object.defineProperty(source, 'value', { configurable: true, get: () => { reads++; if (getter === 'throwing') throw new Error('retired-value-probe'); return editValue(field); } });
        const deliver = () => old.get(field).onChange({ currentTarget: source, target: { value: '99' } });
        if (parentReadSubject && getter === 'throwing') expect(deliver).toThrow('retired-value-probe'); else expect(deliver).not.toThrow();
        expect(reads).toBe(parentReadSubject ? 1 : 0); expect(hooks.writes).toBe(writes); expect(f.onCommit).toHaveBeenCalledTimes(mode === 'pending' ? 1 : 0);
      });
    }
    it(`forwards current ${field} value through its existing two source reads`, () => {
      const f = fixture(), view = f.render(), source = f.sources.get(field)!; let currentReads = 0, valueReads = 0;
      Object.defineProperty(source, 'value', { configurable: true, get: () => { valueReads++; return editValue(field); } });
      const event = { get currentTarget() { currentReads++; return source; }, target: { get value() { throw new Error('foreign-target-value'); } } };
      view.get(field).onChange(event); expect(currentReads).toBe(2); expect(valueReads).toBe(1); expect(f.render().get(field).value).toBe(editValue(field)); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it.each(['currentTarget', 'isConnected', 'value'] as const)(`preserves current ${field} %s getter faults`, getter => {
      const f = fixture(), view = f.render(), source = f.sources.get(field)!, writes = hooks.writes, event = { currentTarget: source, target: { value: '99' } }; let reads = 0;
      Object.defineProperty(getter === 'currentTarget' ? event : source, getter, { configurable: true, get: () => { reads++; throw new Error('current-field-probe'); } });
      expect(() => view.get(field).onChange(event)).toThrow('current-field-probe'); expect(reads).toBe(1); expect(hooks.writes).toBe(writes); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it.each(valueRetirements)(`preserves retired ${field} outer source getter faults during %s`, mode => {
      const f = fixture(), old = f.render(); f.retire(mode, field, old); const writes = hooks.writes; let reads = 0;
      expect(() => old.get(field).onChange({ get currentTarget() { reads++; throw new Error('outer-source-probe'); } })).toThrow('outer-source-probe');
      expect(reads).toBe(1); expect(hooks.writes).toBe(writes); expect(f.onCommit).toHaveBeenCalledTimes(mode === 'pending' ? 1 : 0);
    });
    it.each(ownerRetirements)(`preserves ${field} ownership refusal before value read for %s`, mode => {
      const f = fixture(), old = f.render(), source = ownerRetire(f, field, old, mode), writes = hooks.writes; let reads = 0;
      Object.defineProperty(source, 'value', { configurable: true, get: () => { reads++; throw new Error('refused-source-value'); } });
      expect(() => old.get(field).onChange({ currentTarget: source })).not.toThrow(); expect(reads).toBe(0); expect(hooks.writes).toBe(writes); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it(`keeps retained ${field} drafting live during a valid source refresh`, () => {
      const f = fixture(), old = f.render(); f.change(old, field, editValue(field)); f.render(); const source = f.sources.get(field)!; let reads = 0;
      Object.defineProperty(source, 'value', { configurable: true, get: () => { reads++; return '2'; } });
      old.get(field).onChange({ currentTarget: source }); expect(reads).toBe(1); expect(f.render().get(field).value).toBe('2'); expect(f.onCommit).not.toHaveBeenCalled();
    });
  }
});
