import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPixelDocument, createPixelSprite, createPixelTileset } from '@aidraw/core';
import { ImageCollectionTileMoveDialog, ImageCollectionTileMoveImpactReview } from '../../src/renderer/components/ImageCollectionTileMoveDialog';
import { createImageCollectionTileMoveOpening, reviewImageCollectionTileMove } from '../../src/renderer/image-collection-tile-move-opening';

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
const parent = process.env.AIDRAW_TILE_MOVE_DESTINATION_READ_SUBJECT === 'parent';
const retirements = ['reply pending', 'confirmed', 'closed', 'unmounted'] as const;
const drifts = ['document revision', 'selected collection'] as const;
const renewals = ['repaint', 'stable source refresh'] as const;
const deliveries = ['retained', 'current', 'none'] as const;
const getters = ['currentTarget', 'value'] as const;

function fixture() {
  const document = createPixelDocument('project', 'Move destination project'), sprites = [createPixelSprite('Stone', 8, 12), createPixelSprite('Grass', 19, 5), createPixelSprite('Arch', 6, 14)];
  const collection = createPixelTileset('Sparse collection', sprites[0].id, 19, 14, 2, 1); collection.spriteAssetId = undefined; collection.rows = 0; collection.firstGid = 41;
  collection.tiles = Object.fromEntries([0, 3, 7].map((id, index) => [id, { id, sourceX: 0, sourceY: 0, imageAssetId: sprites[index].id, probability: 1, animation: [], collisions: [], properties: {} }]));
  document.assetIds = [...sprites.map(sprite => sprite.id), collection.id]; document.pixelAssets = Object.fromEntries([...sprites, collection].map(asset => [asset.id, asset])); document.activeAssetId = collection.id;
  const opening = createImageCollectionTileMoveOpening(document, collection, 3);
  let settle: ((value: boolean) => void) | undefined;
  const originalReview = vi.fn((candidate: typeof opening, id: number) => reviewImageCollectionTileMove(candidate, document, id));
  const newerReview = vi.fn((candidate: typeof opening, id: number) => reviewImageCollectionTileMove(candidate, props.currentDocument, id));
  const originalSubmit = vi.fn<(candidate: typeof opening, review: ReturnType<typeof reviewImageCollectionTileMove>) => Promise<boolean>>(() => new Promise(done => { settle = done; }));
  const newerSubmit = vi.fn<(candidate: typeof opening, review: ReturnType<typeof reviewImageCollectionTileMove>) => Promise<boolean>>(async () => false), close = vi.fn();
  const props: Parameters<typeof ImageCollectionTileMoveDialog>[0] = { opening, currentDocument: document, currentTilesetId: collection.id, onReview: originalReview, onSubmit: originalSubmit, onClose: close };
  const source = { value: '0001' };
  const render = () => { hooks.cursor = 0; const all = descendants(ImageCollectionTileMoveDialog(props)), impact = all.find(node => node.type === ImageCollectionTileMoveImpactReview); return { field: all.find(node => node.type === 'input' && node.props.type === 'number')!.props, form: all.find(node => node.type === 'form')!.props, surface: all[0].props, prepare: all.find(node => node.type === 'button' && node.props.children === 'Review exact old→new impact')!.props.onClick, confirm: impact?.props.onConfirm, review: impact?.props.review, errors: all.filter(node => node.props.role === 'alert').map(node => node.props.children) }; };
  const initial = render(); initial.field.onChange({ currentTarget: source }); initial.prepare(); const beforeConfirm = render(); beforeConfirm.confirm(true);
  const retained = render(); let current = retained;
  const snapshot = () => ({ states: [...hooks.states].map(index => hooks.values[index]), writes: hooks.writes, originalReviews: originalReview.mock.calls.slice(), newerReviews: newerReview.mock.calls.slice(), originalSubmits: originalSubmit.mock.calls.slice(), newerSubmits: newerSubmit.mock.calls.slice(), closes: close.mock.calls.slice(), document: JSON.stringify(document), opening: JSON.stringify(opening), currentDocument: JSON.stringify(props.currentDocument) });
  const retire = async (context: typeof retirements[number], repaint = false) => { if (context === 'reply pending' || context === 'confirmed') { retained.form.onSubmit({ preventDefault: vi.fn() }); if (context === 'confirmed') { settle?.(true); await flush(); } } else if (context === 'closed') retained.surface.onClose(); else hooks.cleanups.forEach(cleanup => cleanup()); current = repaint && (context === 'reply pending' || context === 'confirmed') ? render() : retained; };
  const drift = (context: typeof drifts[number]) => { if (context === 'document revision') { props.currentDocument = structuredClone(document); props.currentDocument.revision += 1; } else props.currentTilesetId = 'another-collection'; current = render(); };
  const renew = (context: typeof renewals[number]) => { if (context === 'stable source refresh') { props.currentDocument = structuredClone(document); props.onReview = newerReview; props.onSubmit = newerSubmit; } current = render(); };
  return { props, document, opening, source, originalReview, newerReview, originalSubmit, newerSubmit, close, retained, render, current: () => current, snapshot, retire, drift, renew, settle: async (value: boolean) => { settle?.(value); await flush(); } };
}
function throwingEvent(source: any, getter: typeof getters[number], reads: string[], message: string) {
  const event: any = {};
  if (getter === 'currentTarget') Object.defineProperty(event, 'currentTarget', { get: () => { reads.push(getter); throw new Error(message); } });
  else { event.currentTarget = source; Object.defineProperty(source, 'value', { get: () => { reads.push(getter); throw new Error(message); } }); }
  return event;
}

describe('tile move destination current read admission', () => {
  for (const retirement of retirements) it.each(deliveries)('keeps quiet ' + retirement + ' %s delivery', async delivery => {
    const f = fixture(); await f.retire(retirement, true); const before = f.snapshot(); f.source.value = '0002';
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).field.onChange({ currentTarget: f.source });
    expect(f.snapshot()).toEqual(before);
    if (retirement === 'reply pending') await f.settle(false);
  });
  for (const drift of drifts) it.each(['current', 'none'] as const)('keeps quiet current ' + drift + ' %s delivery', delivery => {
    const f = fixture(); f.drift(drift); const before = f.snapshot(); f.source.value = '0002';
    if (delivery === 'current') f.current().field.onChange({ currentTarget: f.source });
    expect(f.snapshot()).toEqual(before);
  });
  for (const renewal of renewals) it.each(deliveries)('keeps existing ' + renewal + ' %s raw destination proposal', async delivery => {
    const f = fixture(); f.renew(renewal); const before = f.snapshot(); f.source.value = '0002';
    if (delivery !== 'none') (delivery === 'retained' ? f.retained : f.current()).field.onChange({ currentTarget: f.source });
    if (delivery === 'none') expect(f.snapshot()).toEqual(before);
    const current = f.render(); expect(current.field.value).toBe(delivery === 'none' ? '0001' : '0002');
    if (delivery !== 'none') { expect(current.review).toBeUndefined(); current.form.onSubmit({ preventDefault: vi.fn() }); expect(f.originalSubmit.mock.calls).toEqual([]); expect(f.newerSubmit.mock.calls).toEqual([]); }
    current.prepare(); const reviewed = f.render(); expect(reviewed.review.destinationTileId).toBe(delivery === 'none' ? 1 : 2);
    expect(f.originalReview.mock.calls).toEqual(renewal === 'repaint' ? [[f.opening, 1], [f.opening, delivery === 'none' ? 1 : 2]] : [[f.opening, 1]]);
    expect(f.newerReview.mock.calls).toEqual(renewal === 'stable source refresh' ? [[f.opening, delivery === 'none' ? 1 : 2]] : []);
    reviewed.confirm(true); const ready = f.render(); ready.form.onSubmit({ preventDefault: vi.fn() }); await flush();
    expect(f.originalSubmit.mock.calls).toEqual(renewal === 'repaint' ? [[f.opening, ready.review]] : []);
    expect(f.newerSubmit.mock.calls).toEqual(renewal === 'stable source refresh' ? [[f.opening, ready.review]] : []);
    expect(JSON.stringify(f.document)).toBe(before.document); expect(JSON.stringify(f.opening)).toBe(before.opening);
    if (renewal === 'repaint') await f.settle(false);
  });
  for (const retirement of retirements) it.each(getters)('declines retained ' + retirement + ' %s getter before current lane admission', async getter => {
    const f = fixture(); await f.retire(retirement); const before = f.snapshot(), reads: string[] = [], event = throwingEvent(f.source, getter, reads, 'retired destination read');
    if (parent) expect(() => f.retained.field.onChange(event)).toThrow('retired destination read'); else expect(() => f.retained.field.onChange(event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []); expect(f.snapshot()).toEqual(before);
    if (retirement === 'reply pending') await f.settle(false);
  });
  for (const drift of drifts) it.each(getters)('declines retained current ' + drift + ' %s getter before current lane admission', getter => {
    const f = fixture(); f.drift(drift); const before = f.snapshot(), reads: string[] = [], event = throwingEvent(f.source, getter, reads, 'stale opening destination read');
    if (parent) expect(() => f.current().field.onChange(event)).toThrow('stale opening destination read'); else expect(() => f.current().field.onChange(event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []); expect(f.snapshot()).toEqual(before);
  });
  it.each(getters)('keeps current %s getter failure visible', getter => {
    const f = fixture(), before = f.snapshot(), reads: string[] = [], event = throwingEvent(f.source, getter, reads, 'current destination read');
    expect(() => f.retained.field.onChange(event)).toThrow('current destination read'); expect(reads).toEqual([getter]); expect(f.snapshot()).toEqual(before);
  });
  it.each(['', '2.5', '-1', '8', '2junk'])('keeps invalid raw destination %s without replacing the planner', raw => {
    const f = fixture(); f.source.value = raw; f.retained.field.onChange({ currentTarget: f.source }); const current = f.render(); expect(current.field.value).toBe(raw);
    current.prepare(); const observed = f.render(); expect(observed.errors.join(' ')).toContain('Enter one unused whole local ID'); expect(f.originalReview.mock.calls).toEqual([[f.opening, 1]]);
    observed.form.onSubmit({ preventDefault: vi.fn() }); expect(f.originalSubmit.mock.calls).toEqual([]);
  });
  it('keeps refused reply editable for a new exact review', async () => {
    const f = fixture(); f.retained.form.onSubmit({ preventDefault: vi.fn() }); await f.settle(false); expect(f.render().errors.join(' ')).toContain('reviewed tile move was refused');
    f.source.value = '0002'; f.render().field.onChange({ currentTarget: f.source }); f.render().prepare(); f.render().confirm(true); const ready = f.render(); ready.form.onSubmit({ preventDefault: vi.fn() });
    expect(f.originalSubmit.mock.calls).toEqual([[f.opening, f.retained.review], [f.opening, ready.review]]); await f.settle(false);
  });
  it('keeps review invalidation immediate before repaint', () => {
    const f = fixture(); f.source.value = '0002'; f.retained.field.onChange({ currentTarget: f.source }); f.retained.form.onSubmit({ preventDefault: vi.fn() });
    expect(f.originalSubmit.mock.calls).toEqual([]); f.retained.prepare(); expect(f.originalReview.mock.calls).toEqual([[f.opening, 1], [f.opening, 2]]);
  });
});
