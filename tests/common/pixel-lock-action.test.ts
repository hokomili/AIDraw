import { describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelSprite, nowIso, type CollisionShape, type PixelDocument, type PixelTilemap } from '@aidraw/core';
import { deleteMapObjectPoint, insertMapObjectPoint } from '../../src/common/map-objects';
import { pixelGestureContextMatches, runCurrentPixelLockAction, type PendingPixelLockResult, type PixelGestureContext } from '../../src/common/pixel-gesture';

const captured: PixelGestureContext = { documentId: 'doc', documentRevision: 4, activeAssetId: 'map', assetId: 'map', entityId: 'polygon', tool: 'select' };
function deferred() { let resolve!: (lock: PendingPixelLockResult) => void; const promise = new Promise<PendingPixelLockResult>((yes) => { resolve = yes; }); return { promise, resolve }; }

describe('pending pixel lock actions', () => {
  it.each(['insert', 'delete'] as const)('binds a queued point %s to its document and preserves exact geometry through Undo/Redo', (action) => {
    const document = createPixelDocument('tilemap');
    const map = document.pixelAssets[document.activeAssetId] as PixelTilemap;
    const layer = map.layers[map.layerIds[0]];
    const shape: CollisionShape = { id: 'polygon', type: 'polygon', x: 12, y: -3, width: 8, height: 8, points: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }], properties: { name: 'Boundary' } };
    layer.type = 'object'; delete layer.chunks; layer.objects = [shape];
    const other = createPixelSprite('Other sprite'); document.assetIds.push(other.id); document.pixelAssets[other.id] = other;
    const edited = action === 'insert' ? insertMapObjectPoint(shape, 0, { x: 16, y: -3 }) : deleteMapObjectPoint(shape, 1);
    const next = structuredClone(map); next.layers[layer.id].objects = [edited];
    const transaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, label: 'Edit point', createdAt: nowIso(), expectedDocumentRevision: document.revision, operations: [{ kind: 'pixel.asset.replace' as const, asset: next, expectedRevision: map.revision }] };
    const switched = applyTransaction(document, { ...transaction, operations: [{ kind: 'pixel.active-asset.set', assetId: other.id }] }).document;
    const before = structuredClone(switched);
    expect(() => applyTransaction(switched, transaction)).toThrow(/Document revision changed/);
    expect(switched).toEqual(before);
    const applied = applyTransaction(document, transaction);
    const objects = (value: typeof document | typeof switched) => ((value as PixelDocument).pixelAssets[map.id] as PixelTilemap).layers[layer.id].objects;
    expect(objects(applied.document)).toEqual([edited]);
    const undone = applyTransaction(applied.document, applied.inverse);
    expect(objects(undone.document)).toEqual([shape]);
    expect(objects(applyTransaction(undone.document, undone.inverse).document)).toEqual([edited]);
    expect(objects(document)).toEqual([shape]);
  });

  it.each(['documentRevision', 'activeAssetId', 'entityId', 'tool'] as const)('refuses a changed %s after acquiring and releases the lock once', async (field) => {
    const lock = deferred(); let current = { ...captured }; const apply = vi.fn(async () => true); const release = vi.fn(async () => undefined);
    const result = runCurrentPixelLockAction(lock.promise, () => pixelGestureContextMatches(captured, current), apply, release);
    current = { ...current, [field]: field === 'documentRevision' ? 5 : 'other' }; lock.resolve({ acquired: true, lockId: 'owned' });
    expect(await result).toBe(false); expect(apply).not.toHaveBeenCalled(); expect(release).toHaveBeenCalledExactlyOnceWith('owned');
  });

  it('cancels a departed and returned UI target through command ownership even if context matches again', async () => {
    const lock = deferred(); let epoch = 1; const expected = epoch; const apply = vi.fn(async () => true); const release = vi.fn(async () => undefined);
    const result = runCurrentPixelLockAction(lock.promise, () => epoch === expected && pixelGestureContextMatches(captured, { ...captured }), apply, release);
    epoch += 2; lock.resolve({ acquired: true, lockId: 'owned' });
    expect(await result).toBe(false); expect(apply).not.toHaveBeenCalled(); expect(release).toHaveBeenCalledOnce();
  });

  it.each([true, false])('retains canonical result %s and releases after the action settles', async (committed) => {
    const events: string[] = [];
    const result = await runCurrentPixelLockAction(Promise.resolve({ acquired: true, lockId: 'owned' }), () => true, async () => { events.push('apply'); return committed; }, async () => { events.push('release'); });
    expect(result).toBe(committed); expect(events).toEqual(['apply', 'release']);
  });

  it('releases after an apply rejection and propagates the uncertain result without retrying', async () => {
    const apply = vi.fn(async () => { throw new Error('Disconnected'); }); const release = vi.fn(async () => undefined);
    await expect(runCurrentPixelLockAction(Promise.resolve({ acquired: true, lockId: 'owned' }), () => true, apply, release)).rejects.toThrow('Disconnected');
    expect(apply).toHaveBeenCalledOnce(); expect(release).toHaveBeenCalledExactlyOnceWith('owned');
  });

  it('does not apply a denied lock or invent a release when acquisition failed', async () => {
    const apply = vi.fn(async () => true); const release = vi.fn(async () => undefined);
    expect(await runCurrentPixelLockAction(Promise.resolve({ acquired: false }), () => true, apply, release)).toBe(false);
    await expect(runCurrentPixelLockAction(Promise.reject(new Error('No engine')), () => true, apply, release)).rejects.toThrow('No engine');
    expect(apply).not.toHaveBeenCalled(); expect(release).not.toHaveBeenCalled();
  });
});
