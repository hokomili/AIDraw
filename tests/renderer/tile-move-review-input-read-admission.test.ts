import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createPixelDocument, createPixelSprite, createPixelTileset } from '@aidraw/core';
import { ImageCollectionTileMoveImpactReview } from '../../src/renderer/components/ImageCollectionTileMoveDialog';
import { createImageCollectionTileMoveOpening, reviewImageCollectionTileMove } from '../../src/renderer/image-collection-tile-move-opening';

const values = [false, true] as const;
const getters = ['currentTarget', 'checked'] as const;
const parent = process.env.AIDRAW_TILE_MOVE_REVIEW_INPUT_READ_SUBJECT === 'parent';
const descendants = (value: any): ReactElement<any>[] => Array.isArray(value) ? value.flatMap(descendants) : value?.props ? [value, ...descendants(value.props.children)] : [];
const text = (value: any): string => Array.isArray(value) ? value.map(text).join('') : value?.props ? text(value.props.children) : typeof value === 'string' || typeof value === 'number' ? String(value) : '';

function fixture(confirmed: boolean, disabled: boolean) {
  const document = createPixelDocument('project', 'Review checkbox project'), sprites = [createPixelSprite('Stone', 8, 12), createPixelSprite('Grass', 19, 5), createPixelSprite('Arch', 6, 14)];
  const collection = createPixelTileset('Sparse collection', sprites[0].id, 19, 14, 2, 1); collection.spriteAssetId = undefined; collection.rows = 0; collection.firstGid = 41;
  collection.tiles = Object.fromEntries([0, 3, 7].map((id, index) => [id, { id, sourceX: 0, sourceY: 0, imageAssetId: sprites[index].id, probability: 1, animation: [], collisions: [], properties: {} }]));
  document.assetIds = [...sprites.map(sprite => sprite.id), collection.id]; document.pixelAssets = Object.fromEntries([...sprites, collection].map(asset => [asset.id, asset])); document.activeAssetId = collection.id;
  const opening = createImageCollectionTileMoveOpening(document, collection, 3), review = reviewImageCollectionTileMove(opening, document, 1);
  const original = vi.fn<(value: boolean) => void>(), newer = vi.fn<(value: boolean) => void>();
  const props: Parameters<typeof ImageCollectionTileMoveImpactReview>[0] = { review, confirmed, disabled, onConfirm: original };
  const render = () => { const tree = ImageCollectionTileMoveImpactReview(props), checkbox = descendants(tree).find(node => node.type === 'input' && node.props.type === 'checkbox')!.props; return { tree, checkbox }; };
  const immutable = () => JSON.stringify({ document, opening, review });
  return { props, original, newer, review, render, immutable };
}
function eventFor(checked: boolean, reads: string[]) {
  return { get currentTarget() { reads.push('currentTarget'); return { get checked() { reads.push('checked'); return checked; } }; } };
}
function throwingEvent(getter: typeof getters[number], reads: string[]) {
  return getter === 'currentTarget'
    ? { get currentTarget(): never { reads.push(getter); throw new Error('review currentTarget read'); } }
    : { currentTarget: { get checked(): never { reads.push(getter); throw new Error('review checked read'); } } };
}

describe('tile move impact review current read admission', () => {
  for (const confirmed of values) it.each(values)('declines current disabled ' + confirmed + ' raw %s checkbox read', checked => {
    const f = fixture(confirmed, true), current = f.render(), before = f.immutable(), reads: string[] = [];
    expect(current.checkbox.disabled).toBe(true); expect(current.checkbox.checked).toBe(confirmed);
    current.checkbox.onChange(eventFor(checked, reads));
    expect(reads).toEqual(parent ? ['currentTarget', 'checked'] : []);
    expect(f.original.mock.calls).toEqual(parent ? [[checked]] : []); expect(f.newer.mock.calls).toEqual([]);
    expect(f.immutable()).toBe(before);
  });
  for (const confirmed of values) it.each(getters)('declines current disabled ' + confirmed + ' %s getter', getter => {
    const f = fixture(confirmed, true), current = f.render(), before = f.immutable(), reads: string[] = [], event = throwingEvent(getter, reads);
    if (parent) expect(() => current.checkbox.onChange(event)).toThrow('review ' + getter + ' read'); else expect(() => current.checkbox.onChange(event)).not.toThrow();
    expect(reads).toEqual(parent ? [getter] : []); expect(f.original.mock.calls).toEqual([]);
    expect(f.newer.mock.calls).toEqual([]); expect(f.immutable()).toBe(before);
  });
  it.each(values)('keeps disabled %s no-delivery review unchanged', confirmed => {
    const f = fixture(confirmed, true), before = f.immutable(), current = f.render();
    expect(current.checkbox.disabled).toBe(true); expect(current.checkbox.checked).toBe(confirmed);
    expect(f.original.mock.calls).toEqual([]); expect(f.newer.mock.calls).toEqual([]); expect(f.immutable()).toBe(before);
  });
  for (const confirmed of values) it.each(values)('keeps enabled ' + confirmed + ' exact %s confirmation', checked => {
    const f = fixture(confirmed, false), before = f.immutable(), current = f.render(), reads: string[] = [];
    current.checkbox.onChange(eventFor(checked, reads));
    expect(reads).toEqual(['currentTarget', 'checked']); expect(f.original.mock.calls).toEqual([[checked]]);
    expect(f.newer.mock.calls).toEqual([]); expect(current.checkbox.checked).toBe(confirmed); expect(f.immutable()).toBe(before);
  });
  it.each(getters)('keeps current enabled %s getter failure visible', getter => {
    const f = fixture(false, false), before = f.immutable(), current = f.render(), reads: string[] = [];
    expect(() => current.checkbox.onChange(throwingEvent(getter, reads))).toThrow('review ' + getter + ' read');
    expect(reads).toEqual([getter]); expect(f.original.mock.calls).toEqual([]); expect(f.newer.mock.calls).toEqual([]); expect(f.immutable()).toBe(before);
  });
  for (const confirmed of values) it.each(values)('keeps retained earlier enabled ' + confirmed + ' %s callback behavior after current disable', checked => {
    const f = fixture(confirmed, false), retained = f.render(), before = f.immutable(), reads: string[] = [];
    f.props.disabled = true; f.props.confirmed = !confirmed; f.props.onConfirm = f.newer; const current = f.render();
    expect(current.checkbox.disabled).toBe(true); expect(current.checkbox.checked).toBe(!confirmed);
    retained.checkbox.onChange(eventFor(checked, reads));
    expect(reads).toEqual(['currentTarget', 'checked']); expect(f.original.mock.calls).toEqual([[checked]]);
    expect(f.newer.mock.calls).toEqual([]); expect(f.immutable()).toBe(before);
  });
  it.each(values)('keeps reenabled current %s confirmation on its rendering callback', checked => {
    const f = fixture(false, true), before = f.immutable(); f.render();
    f.props.disabled = false; f.props.onConfirm = f.newer; const current = f.render(), reads: string[] = [];
    current.checkbox.onChange(eventFor(checked, reads));
    expect(current.checkbox.disabled).toBe(false); expect(reads).toEqual(['currentTarget', 'checked']);
    expect(f.original.mock.calls).toEqual([]); expect(f.newer.mock.calls).toEqual([[checked]]); expect(f.immutable()).toBe(before);
  });
  it.each(getters)('keeps reenabled current %s getter failure visible', getter => {
    const f = fixture(true, true), before = f.immutable(); f.render(); f.props.disabled = false; f.props.onConfirm = f.newer;
    const current = f.render(), reads: string[] = [];
    expect(() => current.checkbox.onChange(throwingEvent(getter, reads))).toThrow('review ' + getter + ' read');
    expect(reads).toEqual([getter]); expect(f.original.mock.calls).toEqual([]); expect(f.newer.mock.calls).toEqual([]); expect(f.immutable()).toBe(before);
  });
  it('keeps the real reviewed tile and GID tuple in the direct source tree', () => {
    const f = fixture(false, true), before = f.immutable(), current = f.render();
    expect(text(current.tree)).toContain('Tile 3 → 1 · GID 44 → 42');
    expect(text(current.tree)).toContain('I reviewed tile 3 → 1'); expect(f.review.impact.sourceTileId).toBe(3);
    expect(f.review.impact.destinationTileId).toBe(1); expect(f.immutable()).toBe(before);
  });
});
