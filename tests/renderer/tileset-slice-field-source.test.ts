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
const retirements = ['detached', 'unregistered', 'connected replacement', 'foreign input', 'other registered field', 'source revision', 'unmounted', 'pending'] as const;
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
  const retire = (mode: typeof retirements[number], field: Field, old: ReturnType<typeof render>) => {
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

describe('source-sheet slicing exact native field ownership', () => {
  for (const field of fields) {
    it.each(retirements)(`refuses ${field} changes from a %s source`, retirement => {
      const f = fixture(), old = f.render(), source = f.retire(retirement, field, old), writes = hooks.writes;
      f.change(old, field, editValue(field), source); expect(hooks.writes).toBe(writes); expect(f.onCommit).toHaveBeenCalledTimes(retirement === 'pending' ? 1 : 0);
    });
    it(`reads ${field} from currentTarget instead of a foreign target`, () => {
      const f = fixture(), view = f.render(); f.change(view, field, editValue(field), f.sources.get(field)!, '99'); expect(f.render().get(field).value).toBe(editValue(field)); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it(`accepts a current registered ${field} draft without applying it`, () => {
      const f = fixture(), view = f.render(); f.change(view, field, editValue(field)); const current = f.render(); expect(current.get(field).value).toBe(editValue(field)); expect(current.review.draftChanged).toBe(true); expect(current.review.acknowledged).toBe(false); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it(`keeps retained ${field} callbacks live on their connected field during draft refresh`, () => {
      const f = fixture(), old = f.render(); f.change(old, field, editValue(field)); f.render(); f.change(old, field, '2'); expect(f.render().get(field).value).toBe('2'); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it(`preserves a surviving ${field} registration after older null cleanup`, () => {
      const f = fixture(), old = f.render(), current = f.render(); old.get(field).ref?.(null); f.change(current, field, editValue(field)); expect(f.render().get(field).value).toBe(editValue(field)); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it(`preserves a replacement ${field} registration after older null cleanup`, () => {
      const f = fixture(), old = f.render(); f.replace(field); const current = f.render(); old.get(field).ref?.(null); f.change(current, field, editValue(field)); expect(f.render().get(field).value).toBe(editValue(field)); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it(`lets current ${field} null cleanup retire its own registration`, () => {
      const f = fixture(), old = f.render(), current = f.render(); old.get(field).ref?.(null); current.get(field).ref?.(null); const writes = hooks.writes; f.change(current, field, editValue(field)); expect(hooks.writes).toBe(writes); expect(f.onCommit).not.toHaveBeenCalled();
    });
    it(`keeps a registered peer live when ${field} cleanup retires its own slot`, () => {
      const f = fixture(), view = f.render(), peer = f.peer(field); view.get(field).ref?.(null); f.change(view, peer, editValue(peer)); expect(f.render().get(peer).value).toBe(editValue(peer)); expect(f.onCommit).not.toHaveBeenCalled();
    });
  }
  it('plans current width and height edits and explicitly applies one complete reslice', async () => {
    const f = fixture(), view = f.render(); f.change(view, 'tileWidth', '8'); f.change(view, 'tileHeight', '8'); const current = f.render(); expect(current.review.result.kind).toBe('plan'); expect(current.review.layoutChanged).toBe(true);
    current.review.onAcknowledgedChange(true); await current.review.onApply(); expect(f.onCommit).toHaveBeenCalledOnce(); expect(f.onCommit.mock.calls[0][0]).toMatchObject({ tileWidth: 8, tileHeight: 8, columns: 4, rows: 2 }); expect(f.render().get('tileWidth').value).toBe('8'); expect(f.render().get('tileHeight').value).toBe('8');
  });
});
