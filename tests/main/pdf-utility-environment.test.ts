import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { runImportUtilityRequest } from '@main/utility-import';
import { renderDocument } from '@main/render-document';

// PDF.js evaluates its environment once. Reproduce Electron's utility-process
// identity before its first import, in this isolated Vitest worker (no app).
const originalEnvironment = vi.hoisted(() => {
  const electron = Object.getOwnPropertyDescriptor(process.versions, 'electron');
  const type = Object.getOwnPropertyDescriptor(process, 'type');
  Object.defineProperty(process.versions, 'electron', { configurable: true, value: '41.5.0' });
  Object.defineProperty(process, 'type', { configurable: true, value: 'utility' });
  return { electron, type };
});
afterAll(() => {
  for (const [object, key, descriptor] of [
    [process.versions, 'electron', originalEnvironment.electron],
    [process, 'type', originalEnvironment.type],
  ] as const) {
    if (descriptor) Object.defineProperty(object, key, descriptor);
    else Reflect.deleteProperty(object, key);
  }
  vi.restoreAllMocks();
});

describe('PDF import without browser globals in an Electron utility environment', () => {
  it('renders the maintained clipped-transparency PDF and preserves editable text without fetching a worker', async () => {
    expect(typeof window).toBe('undefined'); expect(typeof document).toBe('undefined');
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected PDF network request.'));
    const fixture = fileURLToPath(new URL('../fixtures/pdf/libreoffice-clipped-transparency.pdf', import.meta.url));
    const result = await runImportUtilityRequest({ id: 'utility-pdf-environment', kind: 'import-document', filePath: fixture, pixelMode: false });
    expect(result.documents).toHaveLength(1);
    const imported = result.documents[0];
    if (imported.kind !== 'illustration') throw new Error('Expected illustration import.');
    expect(imported.artboard).toMatchObject({ width: 241, height: 151 });
    const textLayer = Object.values(imported.layers).find((layer) => layer.interchangeRole === 'pdf-extracted-text');
    expect(textLayer?.visible).toBe(false);
    expect(Object.values(imported.objects).flatMap((object) => object.type === 'text' ? [object.text] : [])).toEqual([
      'LibreOffice PDF', 'CLIPPED TRANSPARENCY', 'external producer fixture',
    ]);
    const actual = await renderDocument(imported);
    const goldenImage = await loadImage(await readFile(new URL('../fixtures/pdf/libreoffice-clipped-transparency-poppler.png', import.meta.url)));
    const golden = createCanvas(goldenImage.width, goldenImage.height); golden.getContext('2d').drawImage(goldenImage, 0, 0);
    const actualPixels = actual.getContext('2d').getImageData(0, 0, actual.width, actual.height).data;
    const goldenPixels = golden.getContext('2d').getImageData(0, 0, golden.width, golden.height).data;
    expect(actualPixels.length).toBe(goldenPixels.length);
    let delta = 0; let large = 0;
    actualPixels.forEach((value, index) => { const difference = Math.abs(value - goldenPixels[index]); delta += difference; if (difference > 32) large += 1; });
    expect(delta / actualPixels.length).toBeLessThan(8); expect(large / actualPixels.length).toBeLessThan(0.05);
    expect(fetch).not.toHaveBeenCalled();
  });
});
