import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { CanvasOperationSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, nowIso, pixelFramePaletteOverride, setPixelFramePaletteOverride, type CanvasOperation, type PixelDocument } from '@aidraw/core';
import { paletteColorWithRgb } from '../../src/common/palette-color';
import { MAX_TRANSACTION_SERIALIZED_BYTES } from '../../src/common/transaction-limits';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => Promise<void> {
  let expression = ''; const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed);
    if (name === 'eyedropper' && ts.isIfStatement(node) && node.expression.getText(parsed) === "tool === 'eyedropper' && sprite && activeFrameId") expression = `() => ${node.thenStatement.getText(parsed)}`;
    ts.forEachChild(node, visit);
  }; visit(parsed);
  if (!expression) throw new Error(`Missing callback ${name}`);
  return runInNewContext(`(${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.replace(/^const action = /, '').trim().replace(/;$/, '')})`, context);
}
function transaction(document: PixelDocument, operations: CanvasOperation[], expectedDocumentRevision?: number) {
  return { id: createId('tx'), clientOperationId: createId('op'), documentId: document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Frame palette', operations, expectedDocumentRevision };
}
function fixture(override = true, index = 1) {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  document.revision = 4; const activeFrameId = sprite.frameIds[0];
  if (override) sprite.paletteOverrides[activeFrameId] = structuredClone(document.palette);
  const apply = vi.fn<(label: string, operations: CanvasOperation[], revision?: number) => Promise<boolean>>(async () => true);
  const beginFrameAction = vi.fn();
  const context = { document, sprite, activeFrameId, pixelIndex: index, apply, beginFrameAction, isCurrentFrameSource: () => true, beginFrameEdit: () => { beginFrameAction(); return { complete: () => undefined }; }, structuredClone, pixelFramePaletteOverride, setPixelFramePaletteOverride, paletteColorWithRgb };
  return { ...context, toggle: callback('togglePaletteOverride', context), change: callback('changeOverrideColor', context) };
}

describe('frame palette action admission', () => {
  it.each(['enable', 'clear', 'color'] as const)('keeps the production %s palette request below the transaction ceiling for large artwork', async (action) => {
    const f = fixture(action !== 'enable'); f.sprite.width = 1280; f.sprite.height = 1280;
    const cel = Object.values(f.sprite.cels)[0]; const data = Buffer.alloc(1024, 7).toString('base64');
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) cel.chunks[`${x},${y}`] = { x: x * 32, y: y * 32, width: 32, height: 32, data };
    expect(Buffer.byteLength(JSON.stringify(f.sprite))).toBeGreaterThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    if (action === 'color') await f.change('#abcdef'); else await f.toggle();
    const [, operations, revision] = f.apply.mock.calls[0];
    expect(Buffer.byteLength(JSON.stringify(operations))).toBeLessThan(MAX_TRANSACTION_SERIALIZED_BYTES);
    const applied = applyTransaction(f.document, transaction(f.document, operations, revision)).document as PixelDocument;
    const changed = applied.pixelAssets[f.sprite.id]; if (changed.type !== 'sprite') throw new Error('Expected sprite');
    expect(changed.cels).toEqual(f.sprite.cels); expect(changed.frames).toEqual(f.sprite.frames);
    expect(changed.paletteOverrides[f.activeFrameId]?.[1].color).toBe(action === 'clear' ? undefined : action === 'color' ? '#abcdef' : f.document.palette[1].color);
  });

  it.each(['#abcdef', '#12345680'])('shows the sampled frame override RGB %s while preserving its raw index', async (color) => {
    const f = fixture(); f.sprite.paletteOverrides[f.activeFrameId][1].color = color;
    const before = structuredClone(f.document); const setPixelIndex = vi.fn(); const setColor = vi.fn();
    await callback('eyedropper', { ...f, spritePoint: { x: 3, y: 4 }, pixelAt: () => 1, setPixelIndex, useEditorStore: { getState: () => ({ setColor }) }, pixelFramePaletteOverride })();
    expect(setPixelIndex).toHaveBeenCalledWith(1); expect(setColor).toHaveBeenCalledWith(color.slice(0, 7));
    expect(f.document).toEqual(before); expect(f.apply).not.toHaveBeenCalled();
  });

  it('samples the document color when the active frame has no override', async () => {
    const f = fixture(false); const setPixelIndex = vi.fn(); const setColor = vi.fn();
    await callback('eyedropper', { ...f, spritePoint: { x: 3, y: 4 }, pixelAt: () => 2, setPixelIndex, useEditorStore: { getState: () => ({ setColor }) }, pixelFramePaletteOverride })();
    expect(setPixelIndex).toHaveBeenCalledWith(2); expect(setColor).toHaveBeenCalledWith(f.document.palette[2].color.slice(0, 7));
  });

  it.each(['00', '80', 'ff'])('retains existing %s alpha during frame RGB edits', async (alpha) => {
    const f = fixture(); f.sprite.paletteOverrides[f.activeFrameId][1].color = '#112233' + alpha;
    await f.change('#112233'); expect(f.apply).not.toHaveBeenCalled();
    await f.change('#abcdef'); const operation = f.apply.mock.calls[0][1][0];
    if (operation.kind !== 'pixel.frame.palette.replace') throw new Error('Expected compact frame palette');
    expect(operation.paletteOverride![1].color).toBe('#abcdef' + alpha);
    const applied = applyTransaction(f.document, transaction(f.document, [operation], 4));
    const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument;
    const original = restored.pixelAssets[f.sprite.id]; if (original.type !== 'sprite') throw new Error('Expected sprite'); expect(original.paletteOverrides).toEqual(f.sprite.paletteOverrides);
  });

  it('preserves protected transparent index zero in the color picker request', async () => {
    const f = fixture(true, 0); await f.change('#123456'); const [, operations] = f.apply.mock.calls[0];
    expect(CanvasOperationSchema.safeParse(operations[0]).success).toBe(true);
    const result = applyTransaction(f.document, transaction(f.document, operations, f.apply.mock.calls[0][2]));
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel document');
    const changed = result.document.pixelAssets[f.sprite.id]; if (changed.type !== 'sprite') throw new Error('Expected sprite');
    expect(changed.paletteOverrides[f.activeFrameId][0].color).toBe('#12345600');
  });
  it('does not enable a stale copy after a newer base-palette color edit', async () => {
    const f = fixture(false); const palette = structuredClone(f.document.palette); palette[3].color = '#abcdef';
    let live = applyTransaction(f.document, transaction(f.document, [{ kind: 'pixel.palette.replace', palette }])).document as PixelDocument;
    expect(live.pixelAssets[f.sprite.id].revision).toBe(f.sprite.revision); const before = structuredClone(live);
    f.apply.mockImplementation(async (_label, operations, revision) => { try { live = applyTransaction(live, transaction(live, operations, revision)).document as PixelDocument; return true; } catch { return false; } });
    await f.toggle(); expect(live).toEqual(before);
  });
  it('omits an unchanged palette color edit, including transparent RGB', async () => {
    for (const index of [0, 1]) { const f = fixture(true, index); await f.change(f.document.palette[index].color.slice(0, 7)); expect(f.apply).not.toHaveBeenCalled(); expect(f.beginFrameAction).not.toHaveBeenCalled(); }
  });
  it('keeps exact color identity and canonical Undo while binding the source revision', async () => {
    const f = fixture(); await f.change('#abcdef'); expect(f.beginFrameAction).toHaveBeenCalledOnce();
    const [, operations, revision] = f.apply.mock.calls[0]; expect(revision).toBe(4);
    const changed = applyTransaction(f.document, transaction(f.document, operations, revision)); const restored = applyTransaction(changed.document, changed.inverse).document as PixelDocument;
    const sprite = restored.pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite'); expect(sprite.paletteOverrides).toEqual(f.sprite.paletteOverrides);
  });
  it.each([false, true])('binds enable/clear to the observed document revision (override=%s)', async (override) => {
    const f = fixture(override); await f.toggle(); const [, operations, revision] = f.apply.mock.calls[0]; expect(revision).toBe(4); expect(f.beginFrameAction).toHaveBeenCalledOnce();
    const applied = applyTransaction(f.document, transaction(f.document, operations, revision)); const sprite = (applied.document as PixelDocument).pixelAssets[f.sprite.id]; if (sprite.type !== 'sprite') throw new Error('Expected sprite');
    expect(sprite.paletteOverrides[f.activeFrameId]).toEqual(override ? undefined : f.document.palette);
    const restored = applyTransaction(applied.document, applied.inverse).document as PixelDocument; const original = restored.pixelAssets[f.sprite.id]; if (original.type !== 'sprite') throw new Error('Expected sprite'); expect(original.paletteOverrides).toEqual(f.sprite.paletteOverrides);
  });
  it('ignores an unavailable frame palette color', async () => {
    const f = fixture(false); await f.change('#abcdef'); expect(f.apply).not.toHaveBeenCalled();
  });
});
