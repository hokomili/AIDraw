import { createCanvas, DOMMatrix, ImageData, Path2D, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { MAX_INLINE_IMAGE_DIMENSION, MAX_INLINE_IMAGE_PIXELS } from './transaction-policy';

type PdfSurface = { canvas: Canvas | null; context: SKRSContext2D | null };

function assertSurfaceSize(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > MAX_INLINE_IMAGE_DIMENSION || height > MAX_INLINE_IMAGE_DIMENSION || width * height > MAX_INLINE_IMAGE_PIXELS) {
    throw new Error('PDF intermediate canvas exceeds the 8192px/16MP import limit.');
  }
}

// Electron utility processes have Node facilities but PDF.js intentionally does
// not classify them as Node. Supply native adapters instead of browser globals.
class PdfCanvasFactory {
  create(width: number, height: number) {
    assertSurfaceSize(width, height);
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext('2d') };
  }
  reset(surface: PdfSurface, width: number, height: number): void {
    assertSurfaceSize(width, height);
    if (!surface.canvas) throw new Error('PDF canvas is not available.');
    surface.canvas.width = width; surface.canvas.height = height;
  }
  destroy(surface: PdfSurface): void {
    if (surface.canvas) { surface.canvas.width = 1; surface.canvas.height = 1; }
    surface.canvas = null; surface.context = null;
  }
}

// Matches PDF.js's Node filter fallback: no DOM SVG filter construction.
class PdfFilterFactory {
  addFilter() { return 'none'; }
  addHCMFilter() { return 'none'; }
  addAlphaFilter() { return 'none'; }
  addLuminosityFilter() { return 'none'; }
  addKnockoutFilter() { return 'none'; }
  addHighlightHCMFilter() { return 'none'; }
  addSelectionHCMFilter() { return 'none'; }
  addSelectionFilter() { return 'none'; }
  createSelectionStyle() { return null; }
  destroy() { /* No native resources. */ }
}

class PdfBinaryDataFactory {
  async fetch(): Promise<never> {
    // Import has no external font/CMap/Wasm directory or network authority.
    // PDF.js retains its normal embedded-data and missing-resource fallbacks.
    throw new Error('External PDF font, CMap and Wasm resources are unavailable.');
  }
}

export async function loadPdfDocument(bytes: Buffer) {
  Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });
  // This statically resolvable import includes the parser in the package and
  // registers its WorkerMessageHandler. It runs inside our supervised utility
  // process, without a browser Worker, worker URL or additional process.
  await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs.getDocument({
    data: Uint8Array.from(bytes),
    CanvasFactory: PdfCanvasFactory,
    FilterFactory: PdfFilterFactory,
    BinaryDataFactory: PdfBinaryDataFactory,
    disableFontFace: true,
    useSystemFonts: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    useWorkerFetch: false,
  });
}
