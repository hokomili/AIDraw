import { crc32, deflateSync } from 'node:zlib';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importEditableSvg } from '@main/svg-import';
import { importDocument } from '@main/import-document';
import { validatePngDefaultImage } from '@main/apng';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });
function chunk(type: string, data: Buffer): Buffer {
  const result = Buffer.alloc(data.length + 12); result.writeUInt32BE(data.length); result.write(type, 4, 'ascii'); data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, result.length - 4)) >>> 0, result.length - 4); return result;
}
function png(data = deflateSync(Buffer.alloc(16 * (16 * 4 + 1)))): Buffer {
  const header = Buffer.alloc(13); header.writeUInt32BE(16); header.writeUInt32BE(16, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]);
}

describe('import diagnostics from the final native campaign', () => {
  it('uses a documented SVG default instead of the native new-text size, and preserves explicit inheritance', () => {
    const source = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="96"><text x="8" y="80">QA vector</text></svg>';
    const result = importEditableSvg(source, 'Default SVG text');
    const text = Object.values(result.document.objects).find((object) => object.type === 'text')!;
    expect(text.type).toBe('text'); if (text.type !== 'text') throw new Error('Expected editable text.');
    expect(text.ranges[0].fontSize).toBe(16);
    expect(text.transform.y).toBe(64);
    expect(text.transform.x + text.width).toBeLessThan(128);
    expect(result.warnings).toContain('SVG default font size was resolved to 16px; external viewer preferences may differ.');
    const explicit = importEditableSvg('<svg xmlns="http://www.w3.org/2000/svg"><g font-size="23"><text y="40">Explicit<tspan font-size="12"> small</tspan></text></g></svg>', 'Inherited text');
    const inherited = Object.values(explicit.document.objects).find((object) => object.type === 'text')!;
    expect(inherited.type).toBe('text'); if (inherited.type !== 'text') throw new Error('Expected text.');
    expect(inherited.ranges.map((range) => range.fontSize)).toEqual([23, 12]);
    expect(explicit.warnings).toEqual([]);
  });

  it.each(['NaN', 'Infinity', '1e999', 'invalid'])('reports malformed SVG geometry %s while preserving valid neighbors', (width) => {
    const result = importEditableSvg('<svg xmlns="http://www.w3.org/2000/svg"><rect width="' + width + '" height="20"/><rect x="30" width="10" height="12"/></svg>', 'Invalid width');
    expect(result.warnings).toContain('Invalid SVG geometry on <rect> (width) was replaced with its default value.');
    expect(Object.values(result.document.objects)).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'shape', width: 0, height: 20 }), expect.objectContaining({ type: 'shape', width: 10, height: 12 })]));
  });

  it.each([false, true])('refuses the 41-byte truncated PNG in illustration/pixel mode=%s before creating content', async (pixelMode) => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-truncated-import-')); roots.push(root);
    const path = join(root, 'truncated.png'); await writeFile(path, png().subarray(0, 41));
    await expect(importDocument(path, pixelMode)).rejects.toThrow(/PNG.*(boundary|complete)/);
  });

  it('requires complete PNG chunks, valid CRC and a full bounded deflate stream, including transparent images', async () => {
    const valid = png(); expect(() => validatePngDefaultImage(valid)).not.toThrow();
    expect(() => validatePngDefaultImage(valid.subarray(0, valid.length - 12))).toThrow(/IEND/);
    const corrupt = Buffer.from(valid); corrupt[29] ^= 1;
    expect(() => validatePngDefaultImage(corrupt)).toThrow(/CRC/);
    expect(() => validatePngDefaultImage(png(Buffer.from([0x78, 0x9c])))).toThrow();
    expect(() => validatePngDefaultImage(png(deflateSync(Buffer.alloc(1))))).toThrow(/bytes instead of/);
    const root = await mkdtemp(join(tmpdir(), 'aidraw-valid-transparent-import-')); roots.push(root);
    const path = join(root, 'transparent.png'); await writeFile(path, valid);
    const result = await importDocument(path, false);
    expect(result.warnings).toEqual([]); expect(result.documents).toHaveLength(1);
    expect(Object.values(result.documents[0].assets)[0].data).toBe(valid.toString('base64'));
  });
});
