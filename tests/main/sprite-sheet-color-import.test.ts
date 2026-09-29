import { crc32, deflateSync } from 'node:zlib';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PALETTE, readPixel, type PixelDocument, type PixelSprite } from '@aidraw/core';
import { afterEach, describe, expect, it } from 'vitest';
import { importDocument, importSlicedSpriteSheetBytes } from '../../src/main/import-document';
import { inspectSpriteSheetBytes } from '../../src/main/sprite-sheet-preview';

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });
type Rgba = readonly [number, number, number, number];
function chunk(type: string, data: Buffer): Buffer {
  const result = Buffer.alloc(data.length + 12); result.writeUInt32BE(data.length); result.write(type, 4, 'ascii'); data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, result.length - 4)) >>> 0, result.length - 4); return result;
}
function png(frames: Rgba[][]): Buffer {
  const width = frames[0].length; const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(frames.length, 4); header[8] = 8; header[9] = 6;
  const rows = frames.map((frame) => Buffer.from([0, ...frame.flat()]));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
function pngVariant(width: number, depth: number, colorType: number, scanlines: number[], extras: Buffer[] = [], interlace = 0): Buffer {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(1, 4); header[8] = depth; header[9] = colorType; header[12] = interlace;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), ...extras, chunk('IDAT', deflateSync(Buffer.from(scanlines))), chunk('IEND', Buffer.alloc(0))]);
}
async function importFrames(frames: Rgba[][], bytes = png(frames)) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'aidraw-sheet-colors-'))); directories.push(directory);
  await writeFile(join(directory, 'atlas.png'), bytes);
  await writeFile(join(directory, 'atlas.json'), JSON.stringify({ frames: frames.map((frame, index) => ({ name: `Frame ${index + 1}`, duration: 100 + index, frame: { x: 0, y: index, w: frame.length, h: 1 } })), meta: { image: 'atlas.png' } }));
  return importDocument(join(directory, 'atlas.json'), true);
}
function pixelDocument(value: Awaited<ReturnType<typeof importDocument>>) {
  const document = value.documents[0]; if (document.kind !== 'pixel') throw new Error('Expected pixel document');
  const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return { document, sprite };
}
function colors(document: PixelDocument, sprite: PixelSprite) {
  return sprite.frameIds.map((frameId) => {
    const palette = sprite.paletteOverrides[frameId] ?? document.palette;
    const cel = Object.values(sprite.cels).find((entry) => entry.frameId === frameId)!;
    return Array.from({ length: sprite.width }, (_, x) => {
      const index = readPixel(cel, x, 0); if (!index) return [0, 0, 0, 0];
      const hex = palette[index].color.slice(1);
      return [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)).concat(hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) : 255);
    });
  });
}

describe('sprite-sheet import color fidelity', () => {
  it('preserves exact custom RGB and visible alpha without a Canvas premultiplication round trip', async () => {
    const frames: Rgba[][] = [
      [[17, 33, 65, 255], [17, 51, 85, 128], [90, 12, 43, 127], [0, 0, 0, 0]],
      [[21, 43, 67, 255], [101, 43, 205, 192], [0, 0, 0, 0], [17, 33, 65, 255]],
    ];
    const bytes = png(frames); const result = await importFrames(frames, bytes); const { document, sprite } = pixelDocument(result);
    const expected = structuredClone(frames); expected[0][2] = [0, 0, 0, 0];
    expect(colors(document, sprite)).toEqual(expected);
    expect(result.warnings).toEqual([]);
    expect(Object.values(document.assets)[0].data).toBe(bytes.toString('base64'));
    expect(sprite.frameIds.map((id) => sprite.frames[id].durationMs)).toEqual([100, 101]);
  });

  it('uses frame palettes when the animation union exceeds 255 colors but each frame fits', async () => {
    const frames = [0, 1].map((frame) => Array.from({ length: 150 }, (_, index): Rgba => [index, frame ? 151 : 73, 99, 255]));
    const result = await importFrames(frames); const { document, sprite } = pixelDocument(result);
    expect(colors(document, sprite)).toEqual(frames);
    expect(Object.keys(sprite.paletteOverrides)).toEqual([sprite.frameIds[1]]);
    expect(result.warnings).toEqual([]);
  });

  it('warns and retains the default-palette fallback for an overfull frame without mixing exact and quantized frames', async () => {
    const frames: Rgba[][] = [Array.from({ length: 256 }, (_, index) => [index, 73, 99, 255]), Array.from({ length: 256 }, () => [17, 33, 65, 255])];
    const bytes = png(frames); const result = await importFrames(frames, bytes); const { document, sprite } = pixelDocument(result);
    expect(result.warnings).toContain('One or more animation frames contain more than 255 visible RGBA colors after the alpha threshold; frames were quantized to the document palette and the original source remains embedded.');
    expect(document.palette).toEqual(DEFAULT_PALETTE); expect(sprite.paletteOverrides).toEqual({});
    expect(Object.values(document.assets)[0].data).toBe(bytes.toString('base64'));
  });

  it('rejects a truncated PNG companion instead of admitting blank pixels from its header', async () => {
    const frames: Rgba[][] = [[[17, 33, 65, 255]]];
    await expect(importFrames(frames, png(frames).subarray(0, 41))).rejects.toThrow(/PNG.*(boundary|complete)/);
  });

  it.each(['indexed', '16-bit', 'Adam7'])('retains decoded samples from a %s PNG companion', async (variant) => {
    let expected: Rgba[]; let bytes: Buffer;
    if (variant === 'indexed') {
      expected = [[17, 51, 85, 128], [23, 67, 91, 255], [0, 0, 0, 0]];
      bytes = pngVariant(3, 2, 3, [0, 0x60], [chunk('PLTE', Buffer.from([0, 0, 0, 17, 51, 85, 23, 67, 91])), chunk('tRNS', Buffer.from([0, 128, 255]))]);
    } else if (variant === '16-bit') {
      expected = [[17, 51, 85, 128]];
      bytes = pngVariant(1, 16, 6, [0, 17, 199, 51, 1, 85, 77, 128, 90]);
    } else {
      expected = [[17, 51, 85, 128], [23, 67, 91, 255], [101, 43, 205, 192]];
      bytes = pngVariant(3, 8, 6, [0, ...expected[0], 0, ...expected[2], 0, ...expected[1]], [], 1);
    }
    const result = await importFrames([expected], bytes); const { document, sprite } = pixelDocument(result);
    expect(colors(document, sprite)).toEqual([expected]); expect(result.warnings).toEqual([]);
  });
});

function sliceFrames(frames: Rgba[][], bytes = png(frames), trimAndSkip = false) {
  return importSlicedSpriteSheetBytes(bytes, 'Grid sheet', 'image/png', {
    frameWidth: frames[0].length, frameHeight: 1, frameCount: frames.length,
    marginX: 0, marginY: 0, spacingX: 0, spacingY: 0, order: 'rows',
    durationMs: 175, trimTransparent: trimAndSkip, skipEmpty: trimAndSkip,
  });
}

describe('grid-sheet colors and PNG admission', () => {
  it('retains exact frame colors after skipping an empty row and trimming the shared border', async () => {
    const clear: Rgba = [0, 0, 0, 0];
    const frames: Rgba[][] = [[clear, [17, 51, 85, 128], clear, clear], [clear, clear, clear, clear], [clear, clear, [101, 43, 205, 192], clear]];
    const bytes = png(frames); const result = await sliceFrames(frames, bytes, true); const { document, sprite } = pixelDocument(result);
    expect(colors(document, sprite)).toEqual([[[17, 51, 85, 128], clear], [clear, [101, 43, 205, 192]]]);
    expect([sprite.width, sprite.height]).toEqual([2, 1]);
    expect(sprite.frameIds.map((id) => [sprite.frames[id].name, sprite.frames[id].durationMs])).toEqual([['Frame 1', 175], ['Frame 3', 175]]);
    expect(result.warnings.join(' ')).toContain('Skipped 1 fully transparent frame');
    expect(result.warnings.join(' ')).toContain('Trimmed the shared transparent border');
    expect(result.warnings.join(' ')).not.toContain('quantized');
    expect(Object.values(document.assets)[0].data).toBe(bytes.toString('base64'));
  });

  it('keeps per-frame palettes for a sliced animation with more than 255 colors in its union', async () => {
    const frames = [0, 1].map((frame) => Array.from({ length: 150 }, (_, index): Rgba => [index, frame ? 151 : 73, 99, 255]));
    const result = await sliceFrames(frames); const { document, sprite } = pixelDocument(result);
    expect(colors(document, sprite)).toEqual(frames); expect(Object.keys(sprite.paletteOverrides)).toHaveLength(1);
    expect(result.warnings.join(' ')).not.toContain('quantized');
  });

  it('keeps one consistent fallback when a sliced frame exceeds the exact palette limit', async () => {
    const frames: Rgba[][] = [Array.from({ length: 256 }, (_, index) => [index, 73, 99, 255])];
    const result = await sliceFrames(frames); const { document, sprite } = pixelDocument(result);
    expect(document.palette).toEqual(DEFAULT_PALETTE); expect(sprite.paletteOverrides).toEqual({});
    expect(result.warnings).toContain('One or more animation frames contain more than 255 visible RGBA colors after the alpha threshold; frames were quantized to the document palette and the original source remains embedded.');
  });

  it.each(['preview', 'slice'])('rejects incomplete PNG bytes before %s can produce blank content', async (route) => {
    const frames: Rgba[][] = [[[17, 33, 65, 255]]]; const bytes = png(frames).subarray(0, 41);
    // Reduce unexpected success to a scalar so a failed regression never prints source assets.
    const result = route === 'preview' ? inspectSpriteSheetBytes(bytes) : sliceFrames(frames, bytes);
    await expect(result.then(() => 'accepted')).rejects.toThrow(/PNG.*(boundary|complete)/);
  });
});
