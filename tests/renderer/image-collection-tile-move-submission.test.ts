import type { ReactElement } from 'react';
import { createPixelDocument, createPixelSprite, createPixelTileset } from '@aidraw/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImageCollectionTileMoveDialog, ImageCollectionTileMoveImpactReview } from '../../src/renderer/components/ImageCollectionTileMoveDialog';
import { createImageCollectionTileMoveOpening, reviewImageCollectionTileMove } from '../../src/renderer/image-collection-tile-move-opening';

const hooks = vi.hoisted(() => ({ values: [] as any[], cursor: 0, cleanups: [] as (() => void)[], writes: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = hooks.cursor++; if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial; return [hooks.values[index], (value: any) => { hooks.writes++; hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value; }]; },
  useRef: (initial: unknown) => { const index = hooks.cursor++; return hooks.values[index] ?? (hooks.values[index] = { current: initial }); },
  useCallback: (callback: unknown, deps: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (!old || !deps.every((value, i) => Object.is(value, old.deps[i]))) hooks.values[index] = { value: callback, deps: [...deps] }; return hooks.values[index].value; },
  useLayoutEffect: (setup: () => (() => void) | undefined, deps: unknown[]) => { const index = hooks.cursor++, old = hooks.values[index]; if (old && deps.every((value, i) => Object.is(value, old[i]))) return; hooks.values[index] = [...deps]; const cleanup = setup(); if (cleanup) hooks.cleanups.push(cleanup); },
}));
afterEach(() => { hooks.cleanups.splice(0).forEach(cleanup => cleanup()); hooks.values = []; hooks.cursor = 0; hooks.writes = 0; });
function fixture() {
  const document = createPixelDocument('project'), sprites = [createPixelSprite('Stone', 8, 12), createPixelSprite('Grass', 19, 5), createPixelSprite('Arch', 6, 14)];
  const collection = createPixelTileset('Sparse collection', sprites[0].id, 19, 14, 2, 1); collection.spriteAssetId = undefined; collection.rows = 0;
  collection.tiles = Object.fromEntries([0, 3, 7].map((id, i) => [id, { id, sourceX: 0, sourceY: 0, imageAssetId: sprites[i].id, probability: 1, animation: [], collisions: [], properties: {} }]));
  document.assetIds = [...sprites.map(sprite => sprite.id), collection.id]; document.pixelAssets = Object.fromEntries([...sprites, collection].map(asset => [asset.id, asset])); document.activeAssetId = collection.id;
  const opening = createImageCollectionTileMoveOpening(document, collection, 3);
  return { opening, currentDocument: document, currentTilesetId: collection.id, onReview: vi.fn((observed, id) => reviewImageCollectionTileMove(observed, document, id)), onSubmit: vi.fn(async () => true), onClose: vi.fn() };
}
function render(props: Parameters<typeof ImageCollectionTileMoveDialog>[0]) {
  hooks.cursor = 0; const tree = ImageCollectionTileMoveDialog(props), elements: ReactElement<any>[] = [];
  const visit = (value: any) => { if (Array.isArray(value)) value.forEach(visit); else if (value?.props) { elements.push(value); visit(value.props.children); } }; visit(tree);
  const find = (predicate: (element: ReactElement<any>) => boolean) => elements.find(predicate)?.props;
  const review = find(element => element.type === 'button' && element.props.children === 'Review exact old→new impact')!, impact = find(element => element.type === ImageCollectionTileMoveImpactReview);
  return { submit: () => find(element => element.type === 'form')!.onSubmit({ preventDefault: vi.fn() }), action: find(element => element.type === 'button' && element.props.type === 'submit')!,
    review, prepareReview: () => review.onClick(), field: find(element => element.type === 'input' && element.props.type === 'number')!, confirm: impact?.onConfirm, impact, close: tree.props.onClose as () => void };
}
function prepare(props: ReturnType<typeof fixture>) { render(props).prepareReview(); render(props).confirm(true); return render(props); }
function deferred() { let resolve!: (value: boolean) => void, reject!: (error: Error) => void; const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
describe('image-collection tile move dialog admission', () => {
  it('retains the ready Review and confirmed Apply controls', () => { const props = fixture(), initial = render(props); expect(initial.review.disabled).not.toBe(true); const ready = prepare(props); expect(ready.action.disabled).not.toBe(true); });
  it('retains both pending controls and the numeric field while guarding all callbacks', async () => {
    const props = fixture(), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); const ready = prepare(props); ready.submit(); const pending = render(props), writes = hooks.writes;
    expect(pending.action.disabled).not.toBe(true); expect(pending.review.disabled).not.toBe(true); expect(pending.action['aria-disabled']).toBe(true); expect(pending.review['aria-disabled']).toBe(true); expect(pending.field.disabled).not.toBe(true); expect(pending.field.readOnly).toBe(true);
    ready.prepareReview(); ready.confirm(false); ready.field.onChange({ currentTarget: { value: '2' } }); ready.submit(); expect(props.onSubmit).toHaveBeenCalledOnce(); expect(props.onReview).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes); work.resolve(false); await flush();
  });
  it('keeps unavailable Apply reachable without a confirmed review', () => { const props = fixture(); render(props).prepareReview(); const view = render(props); expect(view.action.disabled).not.toBe(true); expect(view.action['aria-disabled']).toBe(true); view.submit(); expect(props.onSubmit).not.toHaveBeenCalled(); });
  it('keeps invalid Review reachable without invoking the planner', () => { const props = fixture(), initial = render(props); initial.field.onChange({ currentTarget: { value: '' } }); const view = render(props); expect(view.review.disabled).not.toBe(true); expect(view.review['aria-disabled']).toBe(true); view.prepareReview(); expect(props.onReview).not.toHaveBeenCalled(); });
  it('serializes Apply before pending state renders', async () => { const props = fixture(), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); const view = prepare(props); view.submit(); view.submit(); expect(props.onSubmit).toHaveBeenCalledOnce(); work.resolve(false); await flush(); });
  it('reviews the latest complete destination before repaint', () => { const props = fixture(), view = render(props); view.field.onChange({ currentTarget: { value: '2' } }); view.prepareReview(); expect(props.onReview).toHaveBeenCalledExactlyOnceWith(props.opening, 2); });
  it('does not review an old valid destination after a new blank draft', () => { const props = fixture(), view = render(props); view.field.onChange({ currentTarget: { value: '' } }); view.prepareReview(); expect(props.onReview).not.toHaveBeenCalled(); });
  it('admits the latest confirmation before repaint', () => { const props = fixture(); render(props).prepareReview(); const view = render(props); view.confirm(true); view.submit(); expect(props.onSubmit).toHaveBeenCalledExactlyOnceWith(props.opening, view.impact.review); });
  it('retires a review immediately when the destination changes before repaint', () => { const props = fixture(), view = prepare(props); view.field.onChange({ currentTarget: { value: '2' } }); view.submit(); expect(props.onSubmit).not.toHaveBeenCalled(); });
  it('does not let a retained confirmation approve a different review', () => { const props = fixture(); render(props).prepareReview(); const old = render(props); old.field.onChange({ currentTarget: { value: '2' } }); render(props).prepareReview(); old.confirm(true); render(props).submit(); expect(props.onSubmit).not.toHaveBeenCalled(); });
  it.each(['confirmed', 'refused', 'uncertain'])('contains late %s after close', async outcome => { const props = fixture(), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); const view = prepare(props); view.submit(); view.close(); const writes = hooks.writes; if (outcome === 'uncertain') work.reject(new Error('Reply uncertain')); else work.resolve(outcome === 'confirmed'); await flush(); expect(props.onClose).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes); });
  it.each(['confirmed', 'refused', 'uncertain'])('contains late %s after unmount', async outcome => { const props = fixture(), work = deferred(); props.onSubmit.mockImplementation(() => work.promise); prepare(props).submit(); hooks.cleanups.splice(0).forEach(cleanup => cleanup()); const writes = hooks.writes; if (outcome === 'uncertain') work.reject(new Error('Reply uncertain')); else work.resolve(outcome === 'confirmed'); await flush(); expect(props.onClose).not.toHaveBeenCalled(); expect(hooks.writes).toBe(writes); });
  it('retires destination, review, confirmation and submit callbacks immediately at close', () => { const props = fixture(), view = prepare(props); view.close(); const writes = hooks.writes; view.field.onChange({ currentTarget: { value: '2' } }); view.prepareReview(); view.confirm(false); view.submit(); view.close(); expect(props.onReview).toHaveBeenCalledOnce(); expect(props.onSubmit).not.toHaveBeenCalled(); expect(props.onClose).toHaveBeenCalledOnce(); expect(hooks.writes).toBe(writes); });
});
