import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite, createPixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImageCollectionSourceDialog } from '../../src/renderer/components/ImageCollectionSourceDialog';
import { createImageCollectionSourceOpening, type ImageCollectionSourceOpening } from '../../src/renderer/image-collection-source-opening';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0, states: new Set<number>() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; hooks.states.add(index); if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown, deps: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (!old || !deps.every((value, i) => Object.is(value, old.deps[i]))) hooks.values[index] = { value: callback, deps: [...deps] }; return hooks.values[index].value; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (old && deps.every((value, i) => Object.is(value, old[i]))) return; hooks.values[index] = [...deps]; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; hooks.states.clear(); vi.unstubAllGlobals(); });

const modes = ['replace', 'remove'] as const;
type Mode = Extract<ImageCollectionSourceOpening['mode'], typeof modes[number]>;
const retirements = ['reply pending', 'confirmed', 'closed', 'unmounted'] as const;
const drifts = ['document revision', 'selected collection'] as const;
const renewals = ['repaint', 'stable source refresh'] as const;
const deliveries = ['retained', 'current', 'none'] as const;
const getters = ['currentTarget', 'checked'] as const;
const parent = process.env.AIDRAW_COLLECTION_CONFIRMATION_READ_SUBJECT === 'parent';
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function fixture(mode: Mode, prepared = true) {
  const document = createPixelDocument('project', 'Collection confirmation project'), sprites = [createPixelSprite('Stone', 8, 12), createPixelSprite('Grass', 19, 5), createPixelSprite('Arch', 6, 14), createPixelSprite('New source', 30, 9), createPixelSprite('Alternative source', 6, 6)];
  const collection = createPixelTileset('Sparse collection', sprites[0].id, 19, 14, 2, 1); collection.spriteAssetId = undefined; collection.rows = 0; collection.firstGid = 41;
  collection.tiles = Object.fromEntries([0, 3, 7].map((id, i) => [id, { id, sourceX: 0, sourceY: 0, imageAssetId: sprites[i].id, probability: 1, animation: [], collisions: [], properties: {} }]));
  document.assetIds = [...sprites.map(sprite => sprite.id), collection.id]; document.pixelAssets = Object.fromEntries([...sprites, collection].map(asset => [asset.id, asset])); document.activeAssetId = collection.id;
  const opening = createImageCollectionSourceOpening(document, mode, { tileset: collection, tileId: 3 });
  let settle: ((value: boolean) => void) | undefined;
  const original = vi.fn<Parameters<typeof ImageCollectionSourceDialog>[0]['onSubmit']>(() => new Promise(done => { settle = done; }));
  const newer = vi.fn<Parameters<typeof ImageCollectionSourceDialog>[0]['onSubmit']>(async () => false), close = vi.fn();
  const props: Parameters<typeof ImageCollectionSourceDialog>[0] = { opening, currentDocument: document, currentTilesetId: collection.id, onSubmit: original, onClose: close };
  const render = () => {
    hooks.cursor = 0; const tree = ImageCollectionSourceDialog(props), elements: ReactElement<any>[] = [];
    const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } }; visit(tree);
    const find = (predicate: (node: ReactElement<any>) => boolean) => elements.find(predicate)!.props;
    return { confirm: find(node => node.type === 'input' && node.props.type === 'checkbox' && !node.props.name), sources: elements.filter(node => node.type === 'input' && node.props.name === 'image-collection-source').map(node => node.props), form: find(node => node.type === 'form'), action: find(node => node.type === 'button' && node.props.type === 'submit'), close: tree.props.onClose as () => void, errors: elements.filter(node => node.props.role === 'alert').map(node => node.props.children) };
  };
  const initial = render(); if (mode === 'replace' && prepared) initial.sources[3].onChange();
  if (prepared) render().confirm.onChange({ currentTarget: { checked: true } });
  const retained = render(); let current = retained;
  const immutable = () => JSON.stringify({ document, opening, currentDocument: props.currentDocument });
  const snapshot = () => ({ writes: hooks.writes, states: JSON.stringify([...hooks.states].map(index => hooks.values[index])), view: (hooks.values[0] as { observe(document: typeof props.currentDocument, id?: string): unknown }).observe(props.currentDocument, props.currentTilesetId), original: original.mock.calls.slice(), newer: newer.mock.calls.slice(), closes: close.mock.calls.slice(), immutable: immutable() });
  const retire = async (context: typeof retirements[number], repaint = false) => { if (context === 'reply pending' || context === 'confirmed') { retained.form.onSubmit({ preventDefault: vi.fn() }); if (context === 'confirmed') { settle?.(true); await flush(); } } else if (context === 'closed') retained.close(); else hooks.cleanups.forEach(cleanup => cleanup()); current = repaint && (context === 'reply pending' || context === 'confirmed') ? render() : retained; };
  const drift = (context: typeof drifts[number]) => { if (context === 'document revision') { props.currentDocument = structuredClone(document); props.currentDocument.revision += 1; } else props.currentTilesetId = 'another-collection'; current = render(); };
  const renew = (context: typeof renewals[number]) => { if (context === 'stable source refresh') { props.currentDocument = structuredClone(document); props.onSubmit = newer; } current = render(); };
  return { props, opening, original, newer, close, render, retained, current: () => current, immutable, snapshot, retire, drift, renew, expectedSources: mode === 'replace' ? [opening.choices[3].id] : [], settle: async (value: boolean) => { settle?.(value); await flush(); } };
}
function throwingEvent(getter: typeof getters[number], reads: string[]) {
  return getter === 'currentTarget' ? { get currentTarget(): never { reads.push(getter); throw new Error('confirmation currentTarget read'); } } : { currentTarget: { get checked(): never { reads.push(getter); throw new Error('confirmation checked read'); } } };
}
function eventFor(checked: boolean, reads: string[]) {
  return { get currentTarget() { reads.push('currentTarget'); return { get checked() { reads.push('checked'); return checked; } }; } };
}
describe('image collection confirmation current read admission', () => {
  for (const mode of modes) for (const retirement of retirements) it.each(deliveries)('keeps quiet ' + mode + ' ' + retirement + ' %s delivery', async delivery => {
    const f = fixture(mode); await f.retire(retirement, true); const before = f.snapshot();
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).confirm.onChange({ currentTarget: { checked: false } });
    expect(f.snapshot()).toEqual(before); if (retirement === 'reply pending') await f.settle(false);
  });
  for (const mode of modes) for (const drift of drifts) it.each(['current', 'none'] as const)('keeps quiet current ' + mode + ' ' + drift + ' %s delivery', delivery => {
    const f = fixture(mode); f.drift(drift); const before = f.snapshot();
    if (delivery === 'current') f.current().confirm.onChange({ currentTarget: { checked: false } }); expect(f.snapshot()).toEqual(before);
  });
  for (const mode of modes) for (const renewal of renewals) it.each(deliveries)('keeps existing ' + mode + ' ' + renewal + ' %s confirmation and exact payload', async delivery => {
    const f = fixture(mode); f.renew(renewal); const before = f.immutable();
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).confirm.onChange({ currentTarget: { checked: false } });
    const current = f.render(); expect(current.confirm.checked).toBe(delivery === 'none');
    if (delivery !== 'none') { current.form.onSubmit({ preventDefault: vi.fn() }); expect(f.original.mock.calls).toEqual([]); expect(f.newer.mock.calls).toEqual([]); current.confirm.onChange({ currentTarget: { checked: true } }); }
    f.render().form.onSubmit({ preventDefault: vi.fn() }); await flush();
    const expected = [[f.opening, { sourceIds: f.expectedSources }]];
    expect(f.original.mock.calls).toEqual(renewal === 'repaint' ? expected : []); expect(f.newer.mock.calls).toEqual(renewal === 'stable source refresh' ? expected : []);
    expect(f.immutable()).toBe(before); if (renewal === 'repaint') await f.settle(false);
  });
  for (const mode of modes) for (const retirement of retirements) it.each(getters)('declines retained ' + mode + ' ' + retirement + ' %s getter before lane admission', async getter => {
    const f = fixture(mode); await f.retire(retirement); const before = f.snapshot(), reads: string[] = [], event = throwingEvent(getter, reads);
    if (parent) expect(() => f.retained.confirm.onChange(event)).toThrow('confirmation ' + getter + ' read'); else expect(() => f.retained.confirm.onChange(event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []); expect(f.snapshot()).toEqual(before); if (retirement === 'reply pending') await f.settle(false);
  });
  for (const mode of modes) for (const drift of drifts) it.each(getters)('declines retained current ' + mode + ' ' + drift + ' %s getter before lane admission', getter => {
    const f = fixture(mode); f.drift(drift); const before = f.snapshot(), reads: string[] = [], event = throwingEvent(getter, reads);
    if (parent) expect(() => f.current().confirm.onChange(event)).toThrow('confirmation ' + getter + ' read'); else expect(() => f.current().confirm.onChange(event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []); expect(f.snapshot()).toEqual(before);
  });
  for (const mode of modes) it.each([false, true])('keeps current ' + mode + ' exact %s boolean confirmation', checked => {
    const f = fixture(mode), before = f.immutable(), reads: string[] = []; f.retained.confirm.onChange(eventFor(checked, reads));
    expect(reads).toEqual(['currentTarget', 'checked']); expect(f.render().confirm.checked).toBe(checked); expect(f.original.mock.calls).toEqual([]); expect(f.newer.mock.calls).toEqual([]); expect(f.immutable()).toBe(before);
  });
  for (const mode of modes) it.each(getters)('keeps current ' + mode + ' %s getter failure visible', getter => {
    const f = fixture(mode), before = f.snapshot(), reads: string[] = [];
    expect(() => f.retained.confirm.onChange(throwingEvent(getter, reads))).toThrow('confirmation ' + getter + ' read');
    expect(reads).toEqual([getter]); expect(f.snapshot()).toEqual(before);
  });
  it.each(modes)('keeps refused %s editable with its exact opening and ordered sources', async mode => {
    const f = fixture(mode), before = f.immutable(); f.retained.form.onSubmit({ preventDefault: vi.fn() }); await f.settle(false);
    expect(f.render().errors.join(' ')).toContain('image-collection transaction was refused'); f.render().form.onSubmit({ preventDefault: vi.fn() });
    expect(f.original.mock.calls).toEqual([[f.opening, { sourceIds: f.expectedSources }], [f.opening, { sourceIds: f.expectedSources }]]);
    expect(f.immutable()).toBe(before); await f.settle(false);
  });
  it('keeps existing no-selection replacement confirmation without widening its lane guard', () => {
    const f = fixture('replace', false), before = f.immutable(), reads: string[] = []; expect(f.retained.confirm.disabled).toBe(true);
    f.retained.confirm.onChange(eventFor(true, reads)); const current = f.render();
    expect(reads).toEqual(['currentTarget', 'checked']); expect(current.confirm.checked).toBe(true); expect(current.action['aria-disabled']).toBe(true);
    current.form.onSubmit({ preventDefault: vi.fn() }); expect(f.original.mock.calls).toEqual([]); expect(f.immutable()).toBe(before);
  });
});
