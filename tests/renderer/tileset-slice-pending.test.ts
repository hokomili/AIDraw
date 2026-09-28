import type { ReactElement } from 'react';
import { createPixelSprite, createPixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetSliceEditor, TilesetSliceReview } from '../../src/renderer/components/TilesetSliceEditor';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], updates: 0 }));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.values[index], (value: any) => { hooks.updates++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }];
  },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useId: () => 'slice-review',
  useEffect: (setup: () => (() => void) | undefined) => {
    const index = hooks.cursor++;
    if (hooks.values[index]) return;
    hooks.values[index] = true;
    const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup);
  },
}));
afterEach(() => { hooks.cleanups.forEach((cleanup) => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.cleanups = []; hooks.updates = 0; });

function descendants(value: any): ReactElement<any>[] {
  if (Array.isArray(value)) return value.flatMap(descendants);
  if (!value?.props) return [];
  return [value, ...descendants(value.props.children)];
}
function fixture() {
  const sourceSprite = createPixelSprite('Sheet', 32, 16);
  const tileset = createPixelTileset('Tiles', sourceSprite.id, 16, 16, 2, 1);
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const onCommit = vi.fn(() => new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }));
  const props = { palette: [], tileset, sourceSprite, selectedTileId: 0, onCommit };
  const render = () => {
    hooks.cursor = 0;
    const tree = TilesetSliceEditor(props); const elements = descendants(tree);
    const fields = elements.filter((entry) => entry.type === 'input').map((entry) => entry.props);
    const review = elements.find((entry) => entry.type === TilesetSliceReview)!.props;
    return { tree, fields, review, error: elements.find((entry) => entry.props.role === 'alert')?.props.children };
  };
  render().fields[0].onChange({ target: { value: '8' } });
  render().review.onAcknowledgedChange(true);
  return { render, onCommit, resolve: (value: boolean) => resolve(value), reject: () => reject(new Error('Reply lost')) };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe('re-slice pending review', () => {
  it('holds the exact reviewed inputs and allows only one submit before a repaint', async () => {
    const f = fixture(); const before = f.render();
    before.review.onApply(); before.review.onApply();
    before.fields[0].onChange({ target: { value: '4' } });
    before.review.onRemapChange('tile-id'); before.review.onAcknowledgedChange(false); before.review.onReset();
    expect(f.onCommit).toHaveBeenCalledOnce();
    const busy = f.render(); expect(busy.fields[0].value).toBe('8');
    expect(busy.fields.every((field) => field.readOnly)).toBe(true);
    expect(busy.review.remap).toBe('source-position'); expect(busy.review.acknowledged).toBe(true);
    expect(busy.tree.props['aria-busy']).toBe(true);
    const controls = descendants(TilesetSliceReview(busy.review)).filter((entry) => entry.type === 'button' || entry.type === 'input');
    expect(controls.every((entry) => entry.props['aria-disabled'] === true || entry.props.disabled === true)).toBe(true);
    f.resolve(false); await flush();
    const ready = f.render(); expect(ready.fields[0].value).toBe('8'); expect(ready.fields[0].readOnly).toBe(false);
    ready.review.onApply(); expect(f.onCommit).toHaveBeenCalledTimes(2); f.resolve(true); await flush();
  });

  it('retains the draft and reports uncertainty without an automatic retry', async () => {
    const f = fixture(); const attempt = f.render().review.onApply(); f.reject(); await attempt;
    const ready = f.render(); expect(ready.fields[0].value).toBe('8'); expect(ready.fields[0].readOnly).toBe(false);
    expect(ready.error).toMatch(/could not be confirmed/); expect(f.onCommit).toHaveBeenCalledOnce();
  });

  it('does not set presentation state after the revision-keyed editor unmounts', async () => {
    const f = fixture(); const attempt = f.render().review.onApply();
    hooks.cleanups.forEach((cleanup) => cleanup()); const before = hooks.updates;
    f.resolve(true); await attempt; expect(hooks.updates).toBe(before);
  });
});
