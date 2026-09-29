import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPixelDocument, migrateDocument, readPixel, writePixels } from '@aidraw/core';
import { afterEach, describe, expect, it } from 'vitest';
import { exportDocument } from '../../src/main/export-document';
import { importDocument } from '../../src/main/import-document';
import { planMetadataSpriteSheet } from '../../src/main/sprite-sheet-metadata';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });

function fixture(ids: string[], bounce = false) {
  const document = createPixelDocument('sprite', 'Entry order');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  sprite.width = 1; sprite.height = 1;
  const frame = sprite.frames[sprite.frameIds[0]]; const cel = Object.values(sprite.cels)[0];
  sprite.frameIds = ids;
  sprite.frames = Object.fromEntries(ids.map((id, index) => [id, { ...frame, id, name: `Pose ${index + 1}`, durationMs: 100 + index }]));
  sprite.cels = Object.fromEntries(ids.map((frameId, index) => {
    const current = { ...cel, id: `cel-${index}`, frameId, chunks: {} };
    writePixels(current, [{ x: 0, y: 0, index: index + 1 }]); return [current.id, current];
  }));
  if (bounce) sprite.tags = [{ id: 'bounce', name: 'Bounce', fromFrameId: ids[0], toFrameId: ids.at(-1)!, direction: 'ping-pong', color: '#ffffff' }];
  return { document, sprite };
}

describe('sprite-sheet exact entry identity and order', () => {
  it.each([
    { ids: ['10', '2', '1'], bounce: false },
    { ids: ['constructor', 'toString', 'hasOwnProperty'], bounce: false },
    { ids: ['a', 'b', 'b#3'], bounce: true },
  ])('reimports $ids in authored order without dropping colliding occurrences', async ({ ids, bounce }) => {
    const f = fixture(ids, bounce);
    // Exercise sheet keys separately from absent-override lookup: these exact
    // frame IDs have explicitly authored palettes, including prototype names.
    if (ids[0] === 'constructor') f.sprite.paletteOverrides = Object.fromEntries(ids.map((id) => [id, structuredClone(f.document.palette)]));
    expect(migrateDocument(structuredClone(f.document))).toMatchObject({ kind: 'pixel' });
    const artifact = await exportDocument(f.document, 'sprite-sheet', { animationTagId: bounce ? 'bounce' : undefined });
    const metadata = JSON.parse(artifact.companion!.data.toString());
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'aidraw-sheet-order-'))); directories.push(directory);
    await writeFile(join(directory, metadata.meta.image), artifact.data); await writeFile(join(directory, 'sheet.json'), artifact.companion!.data);
    const result = (await importDocument(join(directory, 'sheet.json'), true)).documents[0]; if (result.kind !== 'pixel') throw new Error('Expected pixel document');
    const sprite = result.pixelAssets[result.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    const expected = bounce ? [1, 2, 3, 2] : [1, 2, 3];
    expect(sprite.frameIds.map((id) => sprite.frames[id].name)).toEqual(expected.map((value) => `Pose ${value}`));
    expect(sprite.frameIds.map((id) => sprite.frames[id].durationMs)).toEqual(expected.map((value) => 99 + value));
    expect(sprite.frameIds.map((id) => readPixel(Object.values(sprite.cels).find((cel) => cel.frameId === id)!, 0, 0))).toEqual(expected);
    expect(metadata.meta.entryOrder.map((key: string) => metadata.frames[key].sourceFrameId)).toEqual(expected.map((value) => ids[value - 1]));
    expect(new Set(metadata.meta.entryOrder).size).toBe(expected.length);
    if (!bounce) expect(metadata.meta.entryOrder).toEqual(ids);
  });

  it('uses a complete explicit key order and applies numeric tag endpoints to that same order', () => {
    const frames = { a: { name: 'A', frame: { x: 0, y: 0, w: 1, h: 1 } }, b: { name: 'B', frame: { x: 1, y: 0, w: 1, h: 1 } } };
    const plan = planMetadataSpriteSheet({ frames, meta: { entryOrder: ['b', 'a'], tags: [{ name: 'First', from: 0, to: 0 }] } }, 'atlas.png');
    expect(plan.frames.map((frame) => [frame.name, frame.packed.x])).toEqual([['B', 1], ['A', 0]]);
    expect(plan.tags[0]).toMatchObject({ fromIndex: 0, toIndex: 0 });
  });

  it.each([[], ['a'], ['a', 'a'], ['a', 'missing'], ['a', 1], ['a', '__proto__'], 'a,b'].map((entryOrder) => ({ entryOrder })))('refuses incomplete, duplicate or unavailable entryOrder $entryOrder', ({ entryOrder }) => {
    const frame = { frame: { x: 0, y: 0, w: 1, h: 1 } };
    expect(() => planMetadataSpriteSheet({ frames: { a: frame, b: frame }, meta: { entryOrder } }, 'atlas.png')).toThrow(/entryOrder/);
  });

  it('refuses object-key ordering for array frames rather than guessing a filename identity', () => {
    expect(() => planMetadataSpriteSheet({ frames: [{ frame: { x: 0, y: 0, w: 1, h: 1 } }], meta: { entryOrder: ['0'] } }, 'atlas.png')).toThrow(/entryOrder/);
  });
});
