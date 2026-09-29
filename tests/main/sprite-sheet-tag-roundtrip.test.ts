import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPixelDocument, pixelAnimationSequence, readPixel, writePixels, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it } from 'vitest';
import { exportDocument } from '../../src/main/export-document';
import { importDocument } from '../../src/main/import-document';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });

function fixture(direction: 'forward' | 'reverse' | 'ping-pong', single = false) {
  const document = createPixelDocument('sprite', 'Tagged sheet');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  sprite.width = 2; sprite.height = 1;
  const frame = sprite.frames[sprite.frameIds[0]]; const cel = Object.values(sprite.cels)[0];
  sprite.frames = {}; sprite.cels = {}; sprite.frameIds = ['f1', 'f2', 'f3', 'f4'];
  sprite.frameIds.forEach((id, index) => {
    sprite.frames[id] = { ...frame, id, name: `Pose ${index + 1}`, durationMs: 75 + index * 25 };
    const celId = `c${index}`; sprite.cels[celId] = { ...cel, id: celId, frameId: id, chunks: {} };
    writePixels(sprite.cels[celId], [{ x: 0, y: 0, index: index + 1 }]);
  });
  sprite.tags = [
    { id: 'selected', name: 'Shared', fromFrameId: 'f2', toFrameId: single ? 'f2' : 'f4', direction, color: '#123456' },
    { id: 'outside', name: 'Outside', fromFrameId: 'f1', toFrameId: 'f1', direction: 'forward', color: '#ffffff' },
    { id: 'overlap', name: 'Shared', fromFrameId: 'f3', toFrameId: 'f4', direction: 'reverse', color: '#abcdef' },
  ];
  return { document, sprite };
}

async function roundTrip(document: ReturnType<typeof createPixelDocument>, animationTagId?: string) {
  const artifact = await exportDocument(document, 'sprite-sheet', { animationTagId });
  const metadata = JSON.parse(artifact.companion!.data.toString());
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'aidraw-sheet-tags-'))); directories.push(directory);
  await writeFile(join(directory, metadata.meta.image), artifact.data);
  await writeFile(join(directory, 'sheet.json'), artifact.companion!.data);
  const imported = (await importDocument(join(directory, 'sheet.json'), true)).documents[0];
  if (imported?.kind !== 'pixel') throw new Error('Expected pixel document');
  const sprite = imported.pixelAssets[imported.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return { sprite, metadata, artifact };
}

function sequence(sprite: PixelSprite, ids: string[]) {
  return ids.map((id) => {
    const cel = Object.values(sprite.cels).find((entry) => entry.frameId === id)!;
    return { name: sprite.frames[id].name, duration: sprite.frames[id].durationMs, pixels: [readPixel(cel, 0, 0), readPixel(cel, 1, 0)] };
  });
}

describe('sprite-sheet tags address exported sequence', () => {
  it.each([
    ['forward', false], ['reverse', false], ['ping-pong', false], ['reverse', true],
  ] as const)('reimports the selected %s tag (single frame: %s) without missing or ambiguous endpoints', async (direction, single) => {
    const f = fixture(direction, single); const before = structuredClone(f.document);
    const expectedIds = pixelAnimationSequence(f.sprite, 'selected');
    const expected = sequence(f.sprite, expectedIds);
    const result = await roundTrip(f.document, 'selected');
    expect(sequence(result.sprite, result.sprite.frameIds)).toEqual(expected);
    expect(result.sprite.tags).toHaveLength(1);
    const tag = result.sprite.tags[0];
    expect(tag).toMatchObject({ name: 'Shared', color: '#123456', direction: 'forward', fromFrameId: result.sprite.frameIds[0], toFrameId: result.sprite.frameIds.at(-1) });
    expect(sequence(result.sprite, pixelAnimationSequence(result.sprite, tag.id))).toEqual(expected);
    expect(result.metadata.meta).toMatchObject({ selectedTagId: 'selected', frameOrder: expectedIds, sourceTags: f.sprite.tags });
    expect(result.artifact.report.warnings).toContain('The sheet contains the selected animation in playback order. Other source tags are retained as reference metadata.');
    expect(f.document).toEqual(before);
  });

  it('keeps every overlapping source tag and its original direction when exporting the full timeline', async () => {
    const f = fixture('ping-pong'); const result = await roundTrip(f.document);
    expect(result.metadata.meta.tags).toEqual(f.sprite.tags);
    expect(result.metadata.meta.sourceTags).toBeUndefined();
    expect(result.sprite.tags).toHaveLength(3);
    f.sprite.tags.forEach((tag, index) => {
      const importedTag = result.sprite.tags[index];
      expect(importedTag).toMatchObject({ name: tag.name, direction: tag.direction, color: tag.color });
      expect(sequence(result.sprite, pixelAnimationSequence(result.sprite, importedTag.id))).toEqual(sequence(f.sprite, pixelAnimationSequence(f.sprite, tag.id)));
    });
  });

  it('keeps repeated ping-pong source identities from becoming ambiguous playable tag endpoints', async () => {
    const f = fixture('ping-pong'); f.sprite.tags = f.sprite.tags.filter((tag) => tag.id !== 'outside');
    const expected = sequence(f.sprite, pixelAnimationSequence(f.sprite, 'selected'));
    const result = await roundTrip(f.document, 'selected');
    expect(result.sprite.tags).toHaveLength(1);
    expect(sequence(result.sprite, pixelAnimationSequence(result.sprite, result.sprite.tags[0].id))).toEqual(expected);
    expect(result.metadata.meta.sourceTags).toEqual(f.sprite.tags);
  });
});
