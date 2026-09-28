import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import {
  HUMAN_ACTOR,
  IDENTITY_TRANSFORM,
  applyTransaction,
  createId,
  createIllustrationDocument,
  createPixelDocument,
  nowIso,
  readPixel,
  writePixels,
  type AIDrawDocument,
  type ShapeObject,
} from '@aidraw/core';
import { exportIllustrationFragment, MAX_FRAGMENT_BYTES, type PixelSelectionFragment } from '@common/document-fragment';
import {
  AIDRAW_CLIPBOARD_HTML_VERSION,
  MAX_CLIPBOARD_FRAGMENT_BASE64_CHARACTERS,
  MAX_CLIPBOARD_HTML_BYTES,
  MAX_CLIPBOARD_TEXT_BYTES,
  assertClipboardImageGeometry,
  clipboardPngAsset,
  copyPixelSelectionToClipboard,
  copySelectionToClipboard,
  parseAIDrawClipboardHtml,
  pasteFromClipboard,
  pixelSelectionPngDocument,
  readPixelSelectionFromClipboard,
  serializeAIDrawClipboardHtml,
  writeClipboardText,
  type ClipboardPng,
  type ClipboardWorkflowDependencies,
  type ClipboardWriteData,
} from '@main/clipboard-workflows';
import { exportDocument } from '@main/export-document';
import { DocumentService } from '@main/document-service';
import { RecoveryJournal } from '@main/journal';
import { quantizeImageToPalette } from '@main/quantize-image';
import { MAX_INLINE_ASSET_BYTES } from '@main/transaction-policy';
import { describe, expect, it, vi } from 'vitest';

describe('bounded native clipboard text', () => {
  it('preserves JSON, Unicode, whitespace and the exact UTF-8 size boundary', () => {
    const clipboard = { writeText: vi.fn() };
    for (const text of ['{\n  "font": "Tiny Ω 字"\n}\n', '', 'é'.repeat(MAX_CLIPBOARD_TEXT_BYTES / 2)]) {
      clipboard.writeText.mockClear();
      expect(writeClipboardText(clipboard, text)).toEqual({ copied: true });
      expect(clipboard.writeText).toHaveBeenCalledExactlyOnceWith(text);
    }
  });

  it('rejects wrong types, oversized UTF-8 and null characters before touching the clipboard', () => {
    const clipboard = { writeText: vi.fn() };
    for (const value of [null, {}, ['text'], 1, 'a'.repeat(MAX_CLIPBOARD_TEXT_BYTES + 1), 'é'.repeat(MAX_CLIPBOARD_TEXT_BYTES / 2) + 'é', 'prefix\0suffix']) {
      expect(() => writeClipboardText(clipboard, value)).toThrow();
      expect(clipboard.writeText).not.toHaveBeenCalled();
    }
  });

  it('propagates native failure without reporting success', () => {
    const clipboard = { writeText: vi.fn(() => { throw new Error('Native clipboard unavailable'); }) };
    expect(() => writeClipboardText(clipboard, 'font JSON')).toThrow('Native clipboard unavailable');
    expect(clipboard.writeText).toHaveBeenCalledExactlyOnceWith('font JSON');
  });
});

function illustrationFixture(): { document: ReturnType<typeof createIllustrationDocument>; shape: ShapeObject } {
  const document = createIllustrationDocument('Clipboard illustration');
  document.artboard = { ...document.artboard, width: 32, height: 24, background: null };
  const layer = Object.values(document.layers).find((entry) => entry.type === 'vector');
  if (!layer || layer.type !== 'vector') throw new Error('Expected vector layer');
  const timestamp = nowIso();
  const shape: ShapeObject = {
    id: 'clipboard-shape', revision: 0, name: 'Clipboard rectangle', createdAt: timestamp, updatedAt: timestamp,
    createdBy: HUMAN_ACTOR.id, layerId: layer.id, visible: true, locked: false, opacity: 1, blendMode: 'normal',
    transform: { ...IDENTITY_TRANSFORM, x: 3, y: 4 }, type: 'shape', shape: 'rectangle', width: 8, height: 6,
    fill: { kind: 'solid', color: '#ff6b7a' },
    stroke: { paint: { kind: 'none' }, width: 0, opacity: 1, lineCap: 'round', lineJoin: 'round', dash: [] },
  };
  document.objects[shape.id] = shape;
  layer.objectIds.push(shape.id);
  return { document, shape };
}

function tinyPng(width = 2, height = 1): ClipboardPng {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#ff6b7a';
  context.fillRect(0, 0, width, height);
  return { bytes: canvas.toBuffer('image/png'), width, height };
}

function pixelSelectionFragment(): PixelSelectionFragment {
  return {
    version: 1,
    kind: 'pixel-selection',
    sourceDocumentId: 'clipboard-pixel-source',
    palette: ['#00000000', '#ff6b7a'],
    grid: { version: 1, originX: 2, originY: 3, width: 1, height: 1, cells: [{ x: 0, y: 0, value: 1 }] },
  };
}

function workflowDependencies(
  document: AIDrawDocument,
  options: {
    html?: string;
    png?: ClipboardPng;
    readPng?: () => ClipboardPng | undefined;
    write?: (data: ClipboardWriteData) => void;
    renderPng?: (source: AIDrawDocument) => Promise<Buffer>;
    quantizePng?: ClipboardWorkflowDependencies['raster']['quantizePng'];
    apply?: ClipboardWorkflowDependencies['apply'];
  } = {},
): ClipboardWorkflowDependencies {
  return {
    getActiveDocument: () => document,
    apply: options.apply ?? (async () => ({ status: 'committed' })),
    clipboard: {
      write: options.write ?? (() => undefined),
      readHtml: () => options.html ?? '',
      readPng: options.readPng ?? (() => options.png),
    },
    raster: {
      renderPng: options.renderPng ?? (async () => tinyPng().bytes),
      quantizePng: options.quantizePng ?? (async () => []),
    },
  };
}

describe('clipboard workflows', () => {
  it('refuses malformed or stale Paste bindings before reading the clipboard', async () => {
    const { document } = illustrationFixture(); const dependencies = workflowDependencies(document); const readHtml = vi.spyOn(dependencies.clipboard, 'readHtml'); const apply = vi.spyOn(dependencies, 'apply');
    for (const source of [null, {}, { documentId: 'other', revision: 0 }, { documentId: document.id, revision: document.revision + 1 }, { documentId: document.id, revision: 0, extra: true }]) {
      await expect(pasteFromClipboard(dependencies, source)).resolves.toMatchObject({ status: 'conflict' });
    }
    expect(readHtml).not.toHaveBeenCalled(); expect(apply).not.toHaveBeenCalled();
    await expect(pasteFromClipboard(dependencies, { documentId: document.id, revision: document.revision })).resolves.toMatchObject({ status: 'conflict', message: 'Clipboard has no AIDraw objects or image.' }); expect(readHtml).toHaveBeenCalledOnce();
  });

  it('lets canonical revision admission reject a change queued after clipboard planning', async () => {
    const { document, shape } = illustrationFixture(); const latest = { ...document, revision: document.revision + 1 };
    const html = serializeAIDrawClipboardHtml(exportIllustrationFragment(document, [shape.id]), '<svg></svg>');
    const dependencies = workflowDependencies(document, { html, apply: async (transaction) => {
      try { applyTransaction(latest, transaction); return { status: 'committed' }; }
      catch (error) { return { status: 'conflict', message: (error as Error).message }; }
    } });
    await expect(pasteFromClipboard(dependencies)).resolves.toMatchObject({ status: 'conflict' }); expect(Object.keys(latest.objects)).toEqual([shape.id]);
  });

  it('binds a pasted illustration fragment to its planning document revision', async () => {
    const { document, shape } = illustrationFixture(); const apply = vi.fn(async () => ({ status: 'committed' as const }));
    const html = serializeAIDrawClipboardHtml(exportIllustrationFragment(document, [shape.id]), '<svg></svg>');
    await pasteFromClipboard(workflowDependencies(document, { html, apply }));
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ documentId: document.id, expectedDocumentRevision: document.revision }));
  });

  it.each(['revision', 'document', 'closed'] as const)('refuses a delayed PNG plan after %s changes before conversion completes', async (change) => {
    const original = createPixelDocument('sprite'); let live: AIDrawDocument | undefined = original; let finish!: (changes: Array<{ x: number; y: number; index: number }>) => void;
    const quantizePng = vi.fn(() => new Promise<Array<{ x: number; y: number; index: number }>>((resolve) => { finish = resolve; }));
    const apply = vi.fn(async () => ({ status: 'committed' as const }));
    const dependencies = workflowDependencies(original, { png: tinyPng(), quantizePng, apply }); dependencies.getActiveDocument = () => live;
    const pending = pasteFromClipboard(dependencies); expect(quantizePng).toHaveBeenCalledOnce();
    live = change === 'closed' ? undefined : change === 'document' ? { ...original, id: 'other' } : { ...original, revision: original.revision + 1 }; finish([{ x: 0, y: 0, index: 1 }]);
    await expect(pending).resolves.toMatchObject({ status: 'conflict' }); expect(apply).not.toHaveBeenCalled();
  });

  it('binds a guarded copy to the requested document and revision before rendering or writing', async () => {
    const { document, shape } = illustrationFixture(); const write = vi.fn(); const renderPng = vi.fn(async () => tinyPng().bytes);
    const dependencies = workflowDependencies(document, { write, renderPng });
    for (const source of [{ documentId: 'other-document', revision: document.revision }, { documentId: document.id, revision: document.revision + 1 }]) {
      await expect(copySelectionToClipboard(dependencies, [shape.id], source)).rejects.toThrow('changed before');
    }
    expect(renderPng).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled();
    await expect(copySelectionToClipboard(dependencies, [shape.id], { documentId: document.id, revision: document.revision })).resolves.toEqual({ copied: true, kind: 'illustration-objects' });
    expect(renderPng).toHaveBeenCalledOnce(); expect(write).toHaveBeenCalledOnce();
    expect(parseAIDrawClipboardHtml(write.mock.calls[0][0].html)).toMatchObject({ status: 'valid', fragment: { objects: [shape] } });
  });

  it('refuses malformed copy bindings and an absent requested document without clipboard effects', async () => {
    const { document, shape } = illustrationFixture(); const write = vi.fn(); const renderPng = vi.fn(async () => tinyPng().bytes);
    const dependencies = workflowDependencies(document, { write, renderPng });
    for (const source of [null, [], 'source', {}, { documentId: '', revision: 0 }, { documentId: document.id, revision: -1 }, { documentId: document.id, revision: NaN }, { documentId: document.id, revision: 0.5 }, { documentId: document.id, revision: 0, extra: true }]) {
      await expect(copySelectionToClipboard(dependencies, [shape.id], source)).rejects.toThrow('exact document');
    }
    dependencies.getActiveDocument = () => undefined;
    await expect(copySelectionToClipboard(dependencies, [shape.id], { documentId: document.id, revision: document.revision })).rejects.toThrow('changed before');
    expect(renderPng).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled();
  });

  it('forwards the optional copy binding through the production preload and IPC handler', async () => {
    const preload = await readFile(new URL('../../src/preload/preload.ts', import.meta.url), 'utf8');
    const main = await readFile(new URL('../../src/main/main.ts', import.meta.url), 'utf8');
    expect(preload.includes('ipcRenderer.invoke(IPC.copySelection, objectIds, source)')).toBe(true);
    expect(preload.includes('ipcRenderer.invoke(IPC.pasteClipboard, source)')).toBe(true);
    expect(main.includes('pasteFromClipboard(clipboardDependencies(), source)')).toBe(true);
    expect(main.includes('handle(IPC.pasteClipboard, (_event, source?: unknown) => pasteClipboard(source))')).toBe(true);
    expect(main.includes('copySelectionToClipboard(clipboardDependencies(), objectIds, source)')).toBe(true);
    expect(main.includes('copySelection(Array.isArray(objectIds) ? objectIds : [], source)')).toBe(true);
  });

  it('round-trips the versioned, checksummed private HTML envelope and rejects tampering', () => {
    const { document, shape } = illustrationFixture();
    const fragment = exportIllustrationFragment(document, [shape.id]);
    const html = serializeAIDrawClipboardHtml(fragment, '<svg aria-label="Clipboard preview"></svg>');
    const json = Buffer.from(JSON.stringify(fragment));
    const digest = createHash('sha256').update(json).digest('hex');

    expect(html).toContain(`data-aidraw-version="${AIDRAW_CLIPBOARD_HTML_VERSION}"`);
    expect(html).toContain(`data-aidraw-sha256="${digest}"`);
    expect(parseAIDrawClipboardHtml(html)).toEqual({ status: 'valid', fragment });

    const tampered = html.replace(/data-aidraw="([A-Za-z0-9+/])/u, (_match, first: string) => `data-aidraw="${first === 'A' ? 'B' : 'A'}`);
    expect(parseAIDrawClipboardHtml(tampered)).toEqual({
      status: 'invalid',
      message: 'AIDraw clipboard data is invalid: fragment SHA-256 does not match.',
    });
  });

  it('publishes a private indexed selection plus an exact transparent-hole PNG and gives the private marker precedence', async () => {
    const fragment: PixelSelectionFragment = {
      version: 1,
      kind: 'pixel-selection',
      sourceDocumentId: 'clipboard-pixel-source',
      palette: ['#00000000', '#ff0000', '#00ff00'],
      grid: {
        version: 1,
        originX: 2,
        originY: 3,
        width: 3,
        height: 2,
        cells: [{ x: 0, y: 0, value: 1 }, { x: 0, y: 1, value: 0 }, { x: 2, y: 1, value: 2 }],
      },
    };
    const document = createPixelDocument('sprite', 'Clipboard copy');
    const beforeDocument = structuredClone(document);
    const beforeFragment = structuredClone(fragment);
    const write = vi.fn<(data: ClipboardWriteData) => void>();
    const dependencies = workflowDependencies(document, {
      write,
      renderPng: async (source) => (await exportDocument(source, 'png')).data,
    });
    await expect(copyPixelSelectionToClipboard(dependencies, fragment)).resolves.toEqual({ copied: true });
    expect(write).toHaveBeenCalledOnce();
    const written = write.mock.calls[0][0];
    expect(written.pngSize).toEqual({ width: 3, height: 2 });
    const image = await loadImage(written.png!);
    const decoded = createCanvas(image.width, image.height);
    const context = decoded.getContext('2d');
    context.drawImage(image, 0, 0);
    const rgba = [...context.getImageData(0, 0, 3, 2).data];
    expect([image.width, image.height]).toEqual([3, 2]);
    expect(rgba.slice(0, 4)).toEqual([255, 0, 0, 255]);
    expect(rgba.slice(4, 12)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(rgba.slice(12, 20)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(rgba.slice(20, 24)).toEqual([0, 255, 0, 255]);
    expect(JSON.parse(written.text)).toEqual(fragment);
    const privateReadPng = vi.fn(() => tinyPng());
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, { html: written.html, readPng: privateReadPng }))).resolves.toEqual({ status: 'valid', fragment });
    expect(privateReadPng).not.toHaveBeenCalled();
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, { html: '<p>ordinary HTML</p>' }))).resolves.toMatchObject({ status: 'absent' });
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, { html: '<p>ordinary HTML</p>', png: tinyPng(2, 1) }))).resolves.toEqual({ status: 'png', width: 2, height: 1 });

    const illustration = illustrationFixture();
    const incompatible = serializeAIDrawClipboardHtml(exportIllustrationFragment(illustration.document, [illustration.shape.id]), '<svg></svg>');
    const incompatiblePng = vi.fn(() => tinyPng());
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, { html: incompatible, readPng: incompatiblePng }))).resolves.toMatchObject({ status: 'incompatible', message: expect.stringContaining('whole artwork') });
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, { html: '<div data-aidraw="abcd===="></div>', readPng: incompatiblePng }))).resolves.toMatchObject({ status: 'invalid' });
    const checksumMismatch = written.html.replace(/data-aidraw-sha256="([0-9a-f])/u, (_match, first: string) => `data-aidraw-sha256="${first === '0' ? '1' : '0'}`);
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, { html: checksumMismatch, readPng: incompatiblePng }))).resolves.toMatchObject({ status: 'invalid', message: expect.stringContaining('SHA-256') });
    expect(incompatiblePng).not.toHaveBeenCalled();
    expect(pixelSelectionPngDocument(fragment).palette.map((entry) => entry.color)).toEqual(fragment.palette);
    expect(fragment).toEqual(beforeFragment);
    expect(document).toEqual(beforeDocument);
  });

  it('accepts the exact legacy private attribute while failing malformed or amplified envelopes closed', () => {
    const { document, shape } = illustrationFixture();
    const fragment = exportIllustrationFragment(document, [shape.id]);
    const encoded = Buffer.from(JSON.stringify(fragment)).toString('base64');
    expect(parseAIDrawClipboardHtml(`<div data-aidraw="${encoded}">legacy</div>`)).toEqual({ status: 'valid', fragment });
    expect(parseAIDrawClipboardHtml('<p>ordinary clipboard HTML</p>')).toEqual({ status: 'absent' });
    expect(parseAIDrawClipboardHtml(`<div x-data-aidraw="${encoded}"></div>`)).toEqual({ status: 'absent' });
    expect(parseAIDrawClipboardHtml(`<div data-aidraw="${encoded}" data-aidraw="${encoded}"></div>`)).toMatchObject({ status: 'invalid', message: expect.stringContaining('duplicate') });
    expect(parseAIDrawClipboardHtml(`<div data-aidraw="${encoded}" data-aidraw=${encoded}></div>`)).toMatchObject({ status: 'invalid', message: expect.stringContaining('duplicate') });
    expect(parseAIDrawClipboardHtml('<div data-aidraw="abcd===="></div>')).toMatchObject({ status: 'invalid', message: expect.stringContaining('canonical base64') });
    expect(parseAIDrawClipboardHtml(`<div data-aidraw-version="1" data-aidraw="${encoded}"></div>`)).toMatchObject({ status: 'invalid', message: expect.stringContaining('SHA-256') });
    expect(parseAIDrawClipboardHtml(serializeAIDrawClipboardHtml(fragment, '<svg></svg>').replace('data-aidraw-version="1"', 'data-aidraw-version="2"'))).toMatchObject({ status: 'invalid', message: expect.stringContaining('version') });
    const invalidUtf8 = Buffer.from(JSON.stringify(fragment));
    invalidUtf8[invalidUtf8.indexOf('Clipboard')] = 0xff;
    expect(parseAIDrawClipboardHtml(`<div data-aidraw="${invalidUtf8.toString('base64')}"></div>`)).toMatchObject({ status: 'invalid', message: expect.stringContaining('JSON or canonical content') });
    expect(parseAIDrawClipboardHtml(`<div data-aidraw="${'A'.repeat(MAX_CLIPBOARD_FRAGMENT_BASE64_CHARACTERS + 4)}"></div>`)).toMatchObject({ status: 'invalid', message: expect.stringContaining('2 MiB') });
    expect(parseAIDrawClipboardHtml(`<div data-aidraw="${encoded}">${'x'.repeat(MAX_CLIPBOARD_HTML_BYTES)}</div>`)).toMatchObject({ status: 'invalid', message: expect.stringContaining('16 MiB') });
    const boundedSerialization = serializeAIDrawClipboardHtml(fragment, 'x'.repeat(MAX_CLIPBOARD_HTML_BYTES));
    expect(Buffer.byteLength(boundedSerialization)).toBeLessThan(MAX_CLIPBOARD_HTML_BYTES);
    expect(boundedSerialization).toContain('<span>AIDraw artwork</span>');
    expect(parseAIDrawClipboardHtml(boundedSerialization)).toEqual({ status: 'valid', fragment });
    expect(MAX_CLIPBOARD_FRAGMENT_BASE64_CHARACTERS).toBe(Math.ceil(MAX_FRAGMENT_BYTES / 3) * 4);
  });

  it('does not reinterpret a corrupt private fragment as a bitmap paste', async () => {
    const readPng = vi.fn(() => tinyPng());
    const apply = vi.fn<ClipboardWorkflowDependencies['apply']>(async () => ({ status: 'committed' }));
    const response = await pasteFromClipboard(workflowDependencies(createIllustrationDocument(), {
      html: '<div data-aidraw="abcd===="></div>',
      readPng,
      apply,
    }));
    expect(response).toMatchObject({ status: 'conflict', message: expect.stringContaining('canonical base64') });
    expect(readPng).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });

  it('does not reinterpret an indexed-selection fragment as whole artwork or a bitmap paste', async () => {
    const readPng = vi.fn(() => tinyPng());
    const apply = vi.fn<ClipboardWorkflowDependencies['apply']>(async () => ({ status: 'committed' }));
    const response = await pasteFromClipboard(workflowDependencies(createPixelDocument('sprite'), {
      html: serializeAIDrawClipboardHtml(pixelSelectionFragment(), '<span>selection</span>'),
      readPng,
      apply,
    }));
    expect(response).toMatchObject({ status: 'conflict', message: expect.stringContaining('sprite selection controls') });
    expect(readPng).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });

  it('admits only canonical bounded PNG bytes whose decoded and native geometry agree', () => {
    const png = tinyPng(2, 1);
    const asset = clipboardPngAsset(png);
    expect(asset).toMatchObject({
      name: 'Clipboard image', mimeType: 'image/png', byteLength: png.bytes.byteLength,
      sha256: createHash('sha256').update(png.bytes).digest('hex'), source: 'imported', data: png.bytes.toString('base64'),
    });
    expect(() => clipboardPngAsset({ ...png, width: 1 })).toThrow(/decoded geometry/);
    expect(() => assertClipboardImageGeometry(8_193, 1)).toThrow(/8192px/);
    expect(() => assertClipboardImageGeometry(4_097, 4_096)).toThrow(/16,777,216 pixels/);
    expect(() => clipboardPngAsset({ bytes: Buffer.alloc(MAX_INLINE_ASSET_BYTES + 1), width: 1, height: 1 })).toThrow(/editable-asset limit/);
  });

  it('plans an arbitrary standard PNG into the active frame palette at the requested origin with transparent clearing, clipping, and exact inverse', async () => {
    const document = createPixelDocument('sprite', 'Standard PNG selection target');
    const sprite = document.pixelAssets[document.activeAssetId];
    if (!sprite || sprite.type !== 'sprite') throw new Error('Expected sprite');
    sprite.width = 4;
    sprite.height = 3;
    const frameId = sprite.frameIds[0];
    const cel = Object.values(sprite.cels)[0];
    sprite.paletteOverrides[frameId] = structuredClone(document.palette);
    sprite.paletteOverrides[frameId][1].color = '#00ff00';
    writePixels(cel, [{ x: 3, y: 2, index: 2 }]);

    const canvas = createCanvas(3, 2);
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, 3, 2);
    context.fillStyle = '#00ff00';
    context.fillRect(0, 0, 1, 1);
    context.fillRect(1, 1, 1, 1);
    context.fillStyle = document.palette[2].color;
    context.fillRect(2, 0, 1, 2);
    const png = { bytes: canvas.toBuffer('image/png'), width: 3, height: 2 };
    const beforePlanning = structuredClone(document);
    const quantizePng = vi.fn<ClipboardWorkflowDependencies['raster']['quantizePng']>(quantizeImageToPalette);
    const result = await readPixelSelectionFromClipboard(workflowDependencies(document, { png, quantizePng }), {
      documentId: document.id,
      expectedDocumentRevision: document.revision,
      spriteId: sprite.id,
      frameId,
      celId: cel.id,
      origin: { x: 3, y: 1 },
    });
    expect(quantizePng).toHaveBeenCalledWith(png.bytes, 3, 2, sprite.paletteOverrides[frameId], {
      alphaThreshold: document.conversionDefaults.alphaThreshold,
      dithering: document.conversionDefaults.dithering,
      includeTransparent: true,
    });
    expect(result).toMatchObject({
      status: 'png',
      width: 3,
      height: 2,
      plan: {
        expectedDocumentRevision: document.revision,
        bounds: { x: 3, y: 1, width: 1, height: 2 },
        selection: [{ x: 3, y: 1 }, { x: 3, y: 2 }],
        dropped: 4,
        addedPaletteEntries: 0,
        operations: [expect.objectContaining({
          kind: 'pixel.cel.set',
          celId: cel.id,
          changes: [{ x: 3, y: 1, index: 1 }, { x: 3, y: 2, index: 0 }],
        })],
      },
    });
    expect(document).toEqual(beforePlanning);
    if (result.status !== 'png' || !result.plan) throw new Error('Expected standard PNG plan');
    const transaction = {
      id: 'standard-png-paste', clientOperationId: 'standard-png-paste-client', documentId: document.id,
      expectedDocumentRevision: result.plan.expectedDocumentRevision,
      actor: HUMAN_ACTOR, label: 'Paste standard PNG selection', createdAt: nowIso(), operations: result.plan.operations,
      playback: { mode: 'instant' as const, speed: 1 },
    };
    const committed = applyTransaction(document, transaction);
    if (committed.document.kind !== 'pixel') throw new Error('Expected pixel document');
    expect(committed.document.revision).toBe(document.revision + 1);
    expect(committed.document.activity.at(-1)).toMatchObject({
      transactionId: transaction.id,
      actor: HUMAN_ACTOR,
      operationCount: 1,
    });
    expect(committed.document.palette).toEqual(document.palette);
    const committedSprite = committed.document.pixelAssets[sprite.id];
    if (!committedSprite || committedSprite.type !== 'sprite') throw new Error('Expected committed sprite');
    expect(committedSprite.frames).toEqual(sprite.frames);
    expect(committedSprite.paletteOverrides).toEqual(sprite.paletteOverrides);
    expect(readPixel(committedSprite.cels[cel.id], 3, 1)).toBe(1);
    expect(readPixel(committedSprite.cels[cel.id], 3, 2)).toBe(0);
    const undone = applyTransaction(committed.document, committed.inverse, { recordActivity: false });
    if (undone.document.kind !== 'pixel') throw new Error('Expected undone pixel document');
    const undoneSprite = undone.document.pixelAssets[sprite.id];
    if (!undoneSprite || undoneSprite.type !== 'sprite') throw new Error('Expected undone sprite');
    expect(readPixel(undoneSprite.cels[cel.id], 3, 1)).toBe(0);
    expect(readPixel(undoneSprite.cels[cel.id], 3, 2)).toBe(2);
  });

  it('refuses a stale PNG plan at the canonical boundary after palette drift during supervised quantization without adding paste history', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aidraw-clipboard-png-document-guard-'));
    const service = new DocumentService(new RecoveryJournal(root), '1.0.0');
    try {
      const document = createPixelDocument('sprite', 'Guarded PNG paste');
      const sprite = document.pixelAssets[document.activeAssetId]; if (!sprite || sprite.type !== 'sprite') throw new Error('Expected sprite');
      const frameId = sprite.frameIds[0]; const cel = Object.values(sprite.cels)[0];
      writePixels(cel, [{ x: 0, y: 0, index: 2 }]);
      service.addDocument(document);

      let markQuantizationStarted!: () => void;
      const quantizationStarted = new Promise<void>((resolve) => { markQuantizationStarted = resolve; });
      let finishQuantization!: (changes: Array<{ x: number; y: number; index: number }>) => void;
      const quantizationResult = new Promise<Array<{ x: number; y: number; index: number }>>((resolve) => { finishQuantization = resolve; });
      const quantizePng = vi.fn<ClipboardWorkflowDependencies['raster']['quantizePng']>(async () => {
        markQuantizationStarted();
        return quantizationResult;
      });
      const dependencies = workflowDependencies(document, { png: tinyPng(1, 1), quantizePng });
      dependencies.getActiveDocument = () => service.getDocument(document.id);
      dependencies.apply = (transaction) => service.apply(transaction);

      const planning = readPixelSelectionFromClipboard(dependencies, {
        documentId: document.id,
        expectedDocumentRevision: document.revision,
        spriteId: sprite.id,
        frameId,
        celId: cel.id,
        origin: { x: 0, y: 0 },
      });
      await quantizationStarted;
      const palette = structuredClone(document.palette); palette[1].color = '#123456';
      await expect(service.apply({
        id: createId('tx'), clientOperationId: createId('human-op'), documentId: document.id,
        actor: HUMAN_ACTOR, label: 'Change palette while PNG quantizes', createdAt: nowIso(),
        operations: [{ kind: 'pixel.palette.replace', palette }],
      })).resolves.toMatchObject({ status: 'committed', revision: document.revision + 1 });
      finishQuantization([{ x: 0, y: 0, index: 1 }]);

      const result = await planning;
      if (result.status !== 'png' || !result.plan) throw new Error('Expected standard PNG plan');
      expect(result.plan.expectedDocumentRevision).toBe(document.revision);
      await expect(service.apply({
        id: createId('tx'), clientOperationId: createId('human-op'), documentId: document.id,
        expectedDocumentRevision: result.plan.expectedDocumentRevision,
        actor: HUMAN_ACTOR, label: 'Paste stale standard PNG', createdAt: nowIso(), operations: result.plan.operations,
      })).resolves.toMatchObject({
        status: 'conflict',
        message: 'Document revision changed before the transaction could be applied',
        conflict: { entityId: document.id, expectedRevision: document.revision, actualRevision: document.revision + 1, retryable: true },
      });

      const current = service.getDocument(document.id); if (current?.kind !== 'pixel') throw new Error('Expected pixel document');
      const currentSprite = current.pixelAssets[sprite.id]; if (currentSprite.type !== 'sprite') throw new Error('Expected sprite');
      expect(readPixel(currentSprite.cels[cel.id], 0, 0)).toBe(2);
      expect(current.activity.map(({ label }) => label)).toEqual(['Change palette while PNG quantizes']);
      expect(service.snapshot().canUndo).toBe(true);
      await expect(service.undo(document.id, HUMAN_ACTOR)).resolves.toMatchObject({ status: 'committed' });
      expect(service.snapshot()).toMatchObject({ canUndo: false, canRedo: true });
      const restored = service.getDocument(document.id); if (restored?.kind !== 'pixel') throw new Error('Expected pixel document');
      const restoredSprite = restored.pixelAssets[sprite.id]; if (restoredSprite.type !== 'sprite') throw new Error('Expected sprite');
      expect(readPixel(restoredSprite.cels[cel.id], 0, 0)).toBe(2);
      expect(restored.palette).toEqual(document.palette);
    } finally {
      await service.flushRecovery();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails malformed or oversized standard PNG fallback inputs before quantization and never consults them for private ownership', async () => {
    const document = createPixelDocument('sprite', 'Refusal target');
    const quantizePng = vi.fn<ClipboardWorkflowDependencies['raster']['quantizePng']>(async () => []);
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, {
      png: { ...tinyPng(2, 1), width: 1 },
      quantizePng,
    }), {
      documentId: document.id, expectedDocumentRevision: document.revision, spriteId: document.activeAssetId, frameId: 'frame', celId: 'cel', origin: { x: 0, y: 0 },
    })).resolves.toMatchObject({ status: 'invalid', message: expect.stringContaining('decoded geometry') });
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, {
      png: { bytes: Buffer.alloc(MAX_INLINE_ASSET_BYTES + 1), width: 1, height: 1 },
      quantizePng,
    }))).resolves.toMatchObject({ status: 'invalid', message: expect.stringContaining('editable-asset limit') });
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, {
      png: tinyPng(1_001, 1_000),
      quantizePng,
    }), {
      documentId: document.id,
      expectedDocumentRevision: document.revision,
      spriteId: document.activeAssetId,
      frameId: 'frame',
      celId: 'cel',
      origin: { x: 0, y: 0 },
    })).resolves.toMatchObject({ status: 'invalid', message: expect.stringContaining('one million cells') });
    const sprite = document.pixelAssets[document.activeAssetId];
    if (!sprite || sprite.type !== 'sprite') throw new Error('Expected sprite');
    const cel = Object.values(sprite.cels)[0];
    await expect(readPixelSelectionFromClipboard(workflowDependencies(document, { png: tinyPng(), quantizePng }), {
      documentId: document.id,
      expectedDocumentRevision: document.revision + 1,
      spriteId: sprite.id,
      frameId: sprite.frameIds[0],
      celId: cel.id,
      origin: { x: 0, y: 0 },
    })).resolves.toMatchObject({ status: 'invalid', message: expect.stringContaining('observe it again') });
    expect(quantizePng).not.toHaveBeenCalled();
  });

  it('does not write a partial indexed clipboard when supervised PNG rendering or admission fails', async () => {
    const document = createPixelDocument('sprite', 'Copy failure target');
    const write = vi.fn<(data: ClipboardWriteData) => void>();
    await expect(copyPixelSelectionToClipboard(workflowDependencies(document, {
      write,
      renderPng: async () => Buffer.alloc(MAX_INLINE_ASSET_BYTES + 1),
    }), pixelSelectionFragment())).rejects.toThrow(/editable-asset limit/);
    expect(write).not.toHaveBeenCalled();
  });

  it('renders copy output through the injected raster lane and writes private plus standard fallbacks', async () => {
    const { document, shape } = illustrationFixture();
    const png = tinyPng();
    const write = vi.fn<(data: ClipboardWriteData) => void>();
    const renderPng = vi.fn<ClipboardWorkflowDependencies['raster']['renderPng']>(async () => png.bytes);
    const quantizePng = vi.fn<ClipboardWorkflowDependencies['raster']['quantizePng']>(async () => []);
    const result = await copySelectionToClipboard(workflowDependencies(document, { write, renderPng, quantizePng }), [shape.id]);

    expect(result).toEqual({ copied: true, kind: 'illustration-objects' });
    expect(renderPng).toHaveBeenCalledOnce();
    const rendered = renderPng.mock.calls[0][0];
    expect(rendered).not.toBe(document);
    expect(Object.keys(rendered.kind === 'illustration' ? rendered.objects : {})).toEqual([shape.id]);
    expect(write).toHaveBeenCalledOnce();
    const written = write.mock.calls[0][0];
    expect(written.png).toEqual(png.bytes);
    expect(written.text).toContain('<svg');
    expect(parseAIDrawClipboardHtml(written.html)).toMatchObject({ status: 'valid', fragment: { kind: 'illustration-objects' } });
    expect(quantizePng).not.toHaveBeenCalled();
  });

  it('imports a valid private fragment without consulting the bitmap fallback', async () => {
    const source = illustrationFixture();
    const fragment = exportIllustrationFragment(source.document, [source.shape.id]);
    const target = createIllustrationDocument('Clipboard target');
    const readPng = vi.fn(() => tinyPng());
    const quantizePng = vi.fn<ClipboardWorkflowDependencies['raster']['quantizePng']>(async () => []);
    const apply = vi.fn<ClipboardWorkflowDependencies['apply']>(async () => ({ status: 'committed' }));
    const response = await pasteFromClipboard(workflowDependencies(target, {
      html: serializeAIDrawClipboardHtml(fragment, '<svg></svg>'), readPng, quantizePng, apply,
    }));

    expect(response.status).toBe('committed');
    expect(readPng).not.toHaveBeenCalled();
    expect(quantizePng).not.toHaveBeenCalled();
    expect(apply).toHaveBeenCalledOnce();
    expect(apply.mock.calls[0][0].operations).toHaveLength(1);
    expect(apply.mock.calls[0][0].operations[0].kind).toBe('illustration.object.add');
  });

  it('pastes illustration PNGs as assets but routes pixel PNG conversion through the injected raster lane', async () => {
    const png = tinyPng(2, 1);
    const illustration = createIllustrationDocument('Bitmap illustration target');
    const illustrationApply = vi.fn<ClipboardWorkflowDependencies['apply']>(async () => ({ status: 'committed' }));
    const illustrationQuantize = vi.fn<ClipboardWorkflowDependencies['raster']['quantizePng']>(async () => []);
    expect((await pasteFromClipboard(workflowDependencies(illustration, { png, apply: illustrationApply, quantizePng: illustrationQuantize }))).status).toBe('committed');
    expect(illustrationApply.mock.calls[0][0].operations.map((operation) => operation.kind)).toEqual(['asset.add', 'illustration.object.add']);
    expect(illustrationQuantize).not.toHaveBeenCalled();

    const pixel = createPixelDocument('sprite', 'Bitmap pixel target');
    const sprite = pixel.pixelAssets[pixel.activeAssetId];
    if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    sprite.width = 2;
    sprite.height = 1;
    const changes = [{ x: 1, y: 0, index: 4 }];
    const pixelApply = vi.fn<ClipboardWorkflowDependencies['apply']>(async () => ({ status: 'committed' }));
    const pixelQuantize = vi.fn<ClipboardWorkflowDependencies['raster']['quantizePng']>(async () => changes);
    expect((await pasteFromClipboard(workflowDependencies(pixel, { png, apply: pixelApply, quantizePng: pixelQuantize }))).status).toBe('committed');
    expect(pixelQuantize).toHaveBeenCalledWith(png.bytes, 2, 1, pixel.palette, {
      alphaThreshold: pixel.conversionDefaults.alphaThreshold,
      dithering: pixel.conversionDefaults.dithering,
    });
    expect(pixelApply.mock.calls[0][0].operations).toEqual([
      expect.objectContaining({ kind: 'pixel.cel.set', changes }),
    ]);
  });

  it('returns native clipboard-read failures as bounded conflicts before transaction construction', async () => {
    const apply = vi.fn<ClipboardWorkflowDependencies['apply']>(async () => ({ status: 'committed' }));
    const response = await pasteFromClipboard(workflowDependencies(createIllustrationDocument(), {
      readPng: () => { throw new Error('Clipboard image dimensions must fit the safety limit.'); },
      apply,
    }));
    expect(response).toEqual({ status: 'conflict', message: 'Clipboard image dimensions must fit the safety limit.' });
    expect(apply).not.toHaveBeenCalled();
  });

  it('wires production copy rendering and pixel quantization through the supervised raster utilities', async () => {
    const source = await readFile(join(process.cwd(), 'src/main/main.ts'), 'utf8');
    expect(source).toContain("rasterUtilities.exportDocument(document, 'png')");
    expect(source).toContain('rasterUtilities.quantizeImage(bytes, width, height, palette, settings)');
    expect(source).toContain('assertClipboardImageGeometry(size.width, size.height)');
    expect(source).toContain('if (!data.png) { clipboard.write({ text: data.text, html: data.html }); return; }');
    expect(source).toContain('size.width !== data.pngSize.width || size.height !== data.pngSize.height');
    expect(source).toContain('handle(IPC.writePixelSelectionClipboard');
    expect(source).toContain('handle(IPC.readPixelSelectionClipboard');
    expect(source).toContain('readPixelSelectionFromClipboard(clipboardDependencies(), request)');
    expect(source).not.toContain('quantizeToPalette');
  });
});
