import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPixelDocument, readPixel, writePixels } from '@aidraw/core';
import { afterEach, describe, expect, it } from 'vitest';
import { exportDocument } from '../../src/main/export-document';
import { importDocument } from '../../src/main/import-document';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });

function fixture(names: string[]) {
  const document = createPixelDocument('sprite', 'Named frames');
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  sprite.width = 2; sprite.height = 1;
  const firstFrame = sprite.frames[sprite.frameIds[0]];
  const firstCel = Object.values(sprite.cels)[0];
  sprite.frameIds = []; sprite.frames = {}; sprite.cels = {};
  names.forEach((name, index) => {
    const frameId = `frame-${index + 1}`; const celId = `cel-${index + 1}`;
    sprite.frameIds.push(frameId);
    sprite.frames[frameId] = { ...firstFrame, id: frameId, name, durationMs: 75 + index * 25 };
    sprite.cels[celId] = { ...firstCel, id: celId, frameId, chunks: {} };
    writePixels(sprite.cels[celId], [{ x: 0, y: 0, index: index + 1 }]);
  });
  return { document, sprite };
}

describe('sprite-sheet frame names', () => {
  it.each([
    ['Idle / 呼吸', 'Idle / 呼吸', 'Landing ✨'],
    ['a'.repeat(200), '__proto__', 'constructor'],
  ])('retains authored names, order, durations and pixels through actual export and import (%s)', async (...names) => {
    const { document, sprite } = fixture(names);
    const before = structuredClone(document);
    const artifact = await exportDocument(document, 'sprite-sheet');
    const metadata = JSON.parse(artifact.companion!.data.toString());
    expect(Object.keys(metadata.frames)).toEqual(sprite.frameIds);
    expect(metadata.meta.frameOrder).toEqual(sprite.frameIds);
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'aidraw-frame-names-')));
    directories.push(directory);
    await writeFile(join(directory, metadata.meta.image), artifact.data);
    await writeFile(join(directory, 'sheet.json'), artifact.companion!.data);
    const imported = (await importDocument(join(directory, 'sheet.json'), true)).documents[0];
    if (imported?.kind !== 'pixel') throw new Error('Expected imported pixel document');
    const result = imported.pixelAssets[imported.activeAssetId];
    if (result.type !== 'sprite') throw new Error('Expected imported sprite');
    expect(result.frameIds.map((id) => result.frames[id].name)).toEqual(names);
    expect(result.frameIds.map((id) => result.frames[id].durationMs)).toEqual([75, 100, 125]);
    expect(result.frameIds.map((id) => {
      const cel = Object.values(result.cels).find((entry) => entry.frameId === id)!;
      return [readPixel(cel, 0, 0), readPixel(cel, 1, 0)];
    })).toEqual([[1, 0], [2, 0], [3, 0]]);
    expect(document).toEqual(before);
  });

  it('retains stable keys and each occurrence name when ping-pong repeats a frame', async () => {
    const { document, sprite } = fixture(['Shared', 'Shared', 'Turn']);
    sprite.tags = [{ id: 'bounce', name: 'Bounce', fromFrameId: 'frame-1', toFrameId: 'frame-3', direction: 'ping-pong', color: '#ffffff' }];
    const artifact = await exportDocument(document, 'sprite-sheet', { animationTagId: 'bounce' });
    const metadata = JSON.parse(artifact.companion!.data.toString());
    expect(Object.keys(metadata.frames)).toEqual(['frame-1', 'frame-2', 'frame-3', 'frame-2#3']);
    expect(metadata.meta.frameOrder).toEqual(['frame-1', 'frame-2', 'frame-3', 'frame-2']);
    expect(Object.values(metadata.frames).map((entry) => {
      const frame = entry as { name: string; sourceFrameId: string; duration: number };
      return [frame.name, frame.sourceFrameId, frame.duration];
    })).toEqual([['Shared', 'frame-1', 75], ['Shared', 'frame-2', 100], ['Turn', 'frame-3', 125], ['Shared', 'frame-2', 100]]);
  });
});
