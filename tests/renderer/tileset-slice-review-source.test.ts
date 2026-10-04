import type { ReactElement } from 'react';
import { createPixelSprite, createPixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesetSliceEditor, TilesetSliceReview, type TilesetSliceReviewProps } from '../../src/renderer/components/TilesetSliceEditor';

const hooks = vi.hoisted(() => ({ banks: { parent: [] as any[], child: [] as any[] }, bank: 'child' as 'parent' | 'child', cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useId: () => 'review-source', useMemo: (create: () => unknown) => create(), useCallback: (callback: unknown) => callback, useEffect: () => undefined,
  useRef: (initial: unknown) => { const values = hooks.banks[hooks.bank], index = hooks.cursor++; return values[index] ?? (values[index] = { current: initial }); },
  useState: (initial: any) => { const values = hooks.banks[hooks.bank], index = hooks.cursor++; if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial; return [values[index], (next: any) => { values[index] = typeof next === 'function' ? next(values[index]) : next; }]; },
  useLayoutEffect: (setup: () => void | (() => void), dependencies?: unknown[]) => { const values = hooks.banks[hooks.bank], index = hooks.cursor++, previous = values[index]; if (dependencies && previous?.dependencies?.length === dependencies.length && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return; previous?.cleanup?.(); const cleanup = setup(); values[index] = { dependencies, cleanup }; if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.forEach(cleanup => cleanup()); hooks.banks = { parent: [], child: [] }; hooks.bank = 'child'; hooks.cursor = 0; hooks.cleanups = []; });
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const names = ['source-position', 'tile-id', 'acknowledged'] as const;
type Field = typeof names[number];
const retirements = ['detached', 'unregistered', 'connected replacement', 'foreign input', 'other registered field', 'retired render', 'pending'] as const;
const impact = { metadataTiles: 1, preservedMetadataTiles: 1, reframedMetadataTiles: 1, remappedMetadataTileIds: 0, droppedMetadataTiles: 0, droppedAnimationFrames: 0, droppedCollisionShapes: 0, droppedCustomProperties: 0, droppedWangColors: 0, droppedWangTiles: 0 };
function fixture() {
  const onRemapChange = vi.fn<TilesetSliceReviewProps['onRemapChange']>(), onAcknowledgedChange = vi.fn<TilesetSliceReviewProps['onAcknowledgedChange']>();
  const props: TilesetSliceReviewProps = { result: { kind: 'plan', columns: 4, rows: 1, impact }, remap: 'source-position', layoutChanged: true, draftChanged: true, requiresAcknowledgement: true, acknowledged: false, pending: false, onRemapChange, onAcknowledgedChange, onReset: vi.fn(), onApply: vi.fn(), radioName: 'registered-review' };
  const sources = new Map(names.map(name => [name, { isConnected: true, checked: false }]));
  const render = () => { hooks.bank = 'child'; hooks.cursor = 0; const elements = descendants(TilesetSliceReview(props)), controls = new Map<Field, any>(); const inputs = elements.filter(element => element.type === 'input'); inputs.forEach((input, index) => { const name = names[index]; controls.set(name, input.props); input.props.ref?.(sources.get(name)); }); return { get: (name: Field) => controls.get(name) }; };
  const change = (view: ReturnType<typeof render>, name: Field, source = sources.get(name)!, checked = true, targetChecked = checked) => { source.checked = checked; view.get(name).onChange({ currentTarget: source, target: { checked: targetChecked } }); };
  const replace = (name: Field) => { const source = { isConnected: true, checked: false }; sources.set(name, source); return source; };
  const peer = (name: Field) => names[(names.indexOf(name) + 1) % names.length];
  const retire = (mode: typeof retirements[number], name: Field, old: ReturnType<typeof render>) => { let source = sources.get(name)!; if (mode === 'detached') source.isConnected = false; if (mode === 'unregistered') old.get(name).ref?.(null); if (mode === 'connected replacement') { replace(name); render(); } if (mode === 'foreign input') source = { isConnected: true, checked: false }; if (mode === 'other registered field') source = sources.get(peer(name))!; if (mode === 'retired render') { props.acknowledged = true; render(); } if (mode === 'pending') { props.pending = true; return { source, view: render() }; } return { source, view: old }; };
  const expectNoForward = () => { expect(onRemapChange).not.toHaveBeenCalled(); expect(onAcknowledgedChange).not.toHaveBeenCalled(); expect(props.onApply).not.toHaveBeenCalled(); expect(props.onReset).not.toHaveBeenCalled(); };
  const expectForward = (name: Field, checked = true) => { if (name === 'acknowledged') { expect(onAcknowledgedChange).toHaveBeenCalledExactlyOnceWith(checked); expect(onRemapChange).not.toHaveBeenCalled(); } else { expect(onRemapChange).toHaveBeenCalledExactlyOnceWith(name); expect(onAcknowledgedChange).not.toHaveBeenCalled(); } expect(props.onApply).not.toHaveBeenCalled(); expect(props.onReset).not.toHaveBeenCalled(); };
  return { props, sources, render, change, replace, peer, retire, expectNoForward, expectForward };
}

describe('source-sheet review exact native field ownership', () => {
  for (const name of names) {
    it.each(retirements)(`refuses ${name} changes from a %s source`, retirement => { const f = fixture(), old = f.render(), { source, view } = f.retire(retirement, name, old); f.change(view, name, source); f.expectNoForward(); });
    it(`accepts current registered ${name} without invoking final actions`, () => { const f = fixture(), view = f.render(); f.change(view, name); f.expectForward(name); });
    it(`preserves a surviving ${name} registration after older null cleanup`, () => { const f = fixture(), old = f.render(), current = f.render(); old.get(name).ref?.(null); f.change(current, name); f.expectForward(name); });
    it(`preserves a replacement ${name} registration after older null cleanup`, () => { const f = fixture(), old = f.render(); f.replace(name); const current = f.render(); old.get(name).ref?.(null); f.change(current, name); f.expectForward(name); });
    it(`lets current ${name} null cleanup retire its own registration`, () => { const f = fixture(), old = f.render(), current = f.render(); old.get(name).ref?.(null); current.get(name).ref?.(null); f.change(current, name); f.expectNoForward(); });
    it(`keeps a registered peer live when ${name} cleanup retires its own slot`, () => { const f = fixture(), view = f.render(), peer = f.peer(name); view.get(name).ref?.(null); f.change(view, peer); f.expectForward(peer); });
  }
  it('refuses a saved acknowledgment callback after the checkbox disappears', () => { const f = fixture(), old = f.render(); f.props.requiresAcknowledgement = false; const current = f.render(); expect(current.get('acknowledged')).toBeUndefined(); f.change(old, 'acknowledged'); f.expectNoForward(); });
  it.each([true, false])('reads acknowledgment %s from currentTarget instead of a foreign target', checked => { const f = fixture(), view = f.render(); f.change(view, 'acknowledged', f.sources.get('acknowledged')!, checked, !checked); f.expectForward('acknowledged', checked); });
});

function editorFixture() {
  const sourceSprite = createPixelSprite('Reviewed source', 32, 16), tileset = createPixelTileset('Reviewed tiles', sourceSprite.id, 16, 16, 2, 1);
  tileset.tiles[1] = { id: 1, sourceX: 16, sourceY: 0, probability: 1, animation: [], collisions: [], properties: { kept: true } };
  const onCommit = vi.fn<Parameters<typeof TilesetSliceEditor>[0]['onCommit']>(async () => false), props = { palette: [], tileset, sourceSprite, selectedTileId: 1, onCommit };
  const sources = Array.from({ length: 4 }, () => ({ isConnected: true, value: '' }));
  const parent = () => { hooks.bank = 'parent'; hooks.cursor = 0; const elements = descendants(TilesetSliceEditor(props)), fields = elements.filter(element => element.type === 'input').map(element => element.props); fields.forEach((field, index) => field.ref?.(sources[index])); return { fields, review: elements.find(element => element.type === TilesetSliceReview)!.props as TilesetSliceReviewProps }; };
  const first = parent(); sources[0].value = '8'; first.fields[0].onChange({ currentTarget: sources[0], target: sources[0] }); const current = parent(); expect(current.review.requiresAcknowledgement).toBe(true);
  const childSources = names.map(() => ({ isConnected: true, checked: false })); hooks.bank = 'child'; hooks.cursor = 0; const inputs = descendants(TilesetSliceReview(current.review)).filter(element => element.type === 'input').map(element => element.props); inputs.forEach((input, index) => input.ref?.(childSources[index]));
  const change = (index: number, checked = true, targetChecked = checked) => { childSources[index].checked = checked; inputs[index].onChange({ currentTarget: childSources[index], target: { checked: targetChecked } }); };
  return { parent, review: current.review, inputs, change, onCommit };
}

describe('native review delivery into the actual reslice planner', () => {
  it('does not let an unregistered acknowledgment authorize Apply', async () => { const f = editorFixture(); f.inputs[2].ref?.(null); f.change(2); await f.review.onApply(); expect(f.onCommit).not.toHaveBeenCalled(); expect(f.parent().review.acknowledged).toBe(false); });
  it('acknowledges the registered checked input and explicitly requests the reviewed plan', async () => { const f = editorFixture(); f.change(2, true, false); await f.review.onApply(); expect(f.onCommit).toHaveBeenCalledOnce(); expect(f.onCommit.mock.calls[0][0]).toMatchObject({ tileWidth: 8, columns: 4 }); });
  it('changes the registered remap mode without applying the plan', () => { const f = editorFixture(); f.change(1); expect(f.parent().review.remap).toBe('tile-id'); expect(f.onCommit).not.toHaveBeenCalled(); });
});
