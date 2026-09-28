import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, nowIso, writePixels, type CanvasTransaction } from '@aidraw/core';
import { readNativeDocument, writeNativeDocument } from '../../src/main/persistence';
import { renderPixelAsset } from '../../src/main/render-document';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

describe('duplicate frame artwork and archive', () => {
  it('renders the same RGBA and retains the duplicated palette and operation trace through save/reopen', async () => {
    const document = createPixelDocument('sprite', 'Palette duplicate');
    const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    sprite.width = 8; sprite.height = 8;
    const frameId = sprite.frameIds[0]; sprite.paletteOverrides[frameId] = structuredClone(document.palette); sprite.paletteOverrides[frameId][1].color = '#12345680';
    writePixels(Object.values(sprite.cels)[0], [{ x: 2, y: 3, index: 1 }]);
    const duplicate = duplicatePixelFrame(sprite, frameId, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
    const transaction: CanvasTransaction = { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Duplicate frame', operations: [{ kind: 'pixel.frame.add', spriteId: sprite.id, ...duplicate, expectedRevision: sprite.revision }] };
    expect(CanvasTransactionSchema.safeParse(transaction).success).toBe(true);
    const applied = applyTransaction(document, transaction).document; if (applied.kind !== 'pixel') throw new Error('Expected pixel document');
    const rgba = (id: string) => renderPixelAsset(applied, sprite.id, id).getContext('2d').getImageData(0, 0, 8, 8).data;
    expect(rgba(duplicate.frame.id)).toEqual(rgba(frameId));
    expect(Array.from(rgba(duplicate.frame.id).slice((3 * 8 + 2) * 4, (3 * 8 + 2) * 4 + 4))).toEqual([18, 52, 86, 128]);
    const root = await mkdtemp(join(tmpdir(), 'aidraw-frame-palette-')); roots.push(root);
    const trace = [{ version: 1 as const, documentId: document.id, revision: applied.revision, recordedAt: nowIso(), outcome: 'committed' as const, transaction }];
    const file = await writeNativeDocument(join(root, 'duplicate'), applied, '1.0.0', undefined, trace);
    const loaded = await readNativeDocument(file); if (loaded.document.kind !== 'pixel') throw new Error('Expected pixel document');
    const restored = loaded.document.pixelAssets[sprite.id]; if (restored.type !== 'sprite') throw new Error('Expected sprite');
    expect(restored.paletteOverrides[duplicate.frame.id]).toEqual(sprite.paletteOverrides[frameId]);
    expect(loaded.trace).toEqual(trace);
    expect(loaded.warnings).toEqual([]);
  });
});
