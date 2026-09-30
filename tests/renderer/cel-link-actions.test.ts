import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { CanvasTransactionSchema, HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, duplicatePixelFrame, migrateDocument, nowIso, pixelRawCelForFrame, readPixel, reorderPixelFrame, resolvePixelCel, setPixelCelLinked, setPixelFrameCelsLinked, writePixels, type CanvasOperation, type PixelSprite } from '@aidraw/core';
import { isWritableSpriteLayer } from '../../src/common/sprite-layer-access';
import { planSpriteCelExposureLink, planSpriteFrameCelLink } from '../../src/common/sprite-frame-cel-link';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: string, context: Record<string, unknown>): (...args: string[]) => Promise<void> {
  let expression = '';
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(parsed);
  if (!expression) throw new Error(`Missing callback ${name}`);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
function fixture() {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId] as PixelSprite;
  const layerId = sprite.layerIds[0]; const frameId = sprite.frameIds[0]; const first = pixelRawCelForFrame(sprite, layerId, frameId)!;
  writePixels(first, [{ x: 1, y: 2, index: 5 }]);
  const duplicate = duplicatePixelFrame(sprite, frameId, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
  sprite.frames[duplicate.frame.id] = duplicate.frame; sprite.frameIds.push(duplicate.frame.id);
  for (const cel of duplicate.cels) sprite.cels[cel.id] = cel;
  const apply = vi.fn<(label: string, operations: CanvasOperation[]) => Promise<boolean>>(async () => true);
  const notify = vi.fn(); const beginFrameAction = vi.fn();
  const context = { sprite, activeFrameId: duplicate.frame.id, apply, notify, beginFrameAction, currentTimelineSprite: (): PixelSprite => context.sprite, isCurrentFrameSource: () => true, beginFrameEdit: () => { beginFrameAction(); return { complete: () => undefined }; }, pixelRawCelForFrame, isWritableSpriteLayer, planSpriteCelExposureLink, planSpriteFrameCelLink, Error };
  return { document, sprite, frameId, layerId, first, secondFrameId: duplicate.frame.id, context };
}

describe('native cel linking actions', () => {
  it.each(['toggleCelExposureLink', 'toggleCelLink'])('%s reports the reordered dependency without dispatch or action ownership changes', async (name) => {
    const f = fixture(); const linked = setPixelFrameCelsLinked(f.sprite, f.secondFrameId, true);
    f.context.sprite = reorderPixelFrame(linked, f.secondFrameId, -1); f.context.activeFrameId = f.frameId;
    const before = structuredClone(f.context.sprite);
    await expect(callback(name, f.context)(f.layerId, f.frameId)).resolves.toBeUndefined();
    expect(f.context.notify).toHaveBeenCalledWith(expect.stringMatching(/previous exposure/), 'warning');
    expect(f.context.apply).not.toHaveBeenCalled(); expect(f.context.beginFrameAction).not.toHaveBeenCalled();
    expect(f.context.sprite).toEqual(before);
  });

  it.each(['link', 'unlink', 'reordered unlink'] as const)('retains individual %s and canonical Undo', async (mode) => {
    const linked = mode !== 'link';
    const f = fixture();
    if (linked) f.context.sprite = setPixelCelLinked(f.sprite, f.layerId, f.secondFrameId, true);
    if (mode === 'reordered unlink') f.context.sprite = reorderPixelFrame(f.context.sprite, f.secondFrameId, -1);
    f.document.pixelAssets[f.sprite.id] = f.context.sprite; const before = structuredClone(f.context.sprite);
    await callback('toggleCelExposureLink', f.context)(f.layerId, f.secondFrameId);
    expect(f.context.notify).not.toHaveBeenCalled(); expect(f.context.beginFrameAction).toHaveBeenCalledOnce();
    const operations = f.context.apply.mock.calls[0][1];
    const applied = applyTransaction(f.document, CanvasTransactionSchema.parse({ id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Cel exposure', operations }));
    if (applied.document.kind !== 'pixel') throw new Error('Expected pixel document');
    const sprite = applied.document.pixelAssets[f.sprite.id] as PixelSprite; const cel = pixelRawCelForFrame(sprite, f.layerId, f.secondFrameId)!;
    expect(Boolean(cel.linkedToCelId)).toBe(!linked); expect(readPixel(resolvePixelCel(sprite, cel.id)!, 1, 2)).toBe(5);
    migrateDocument(applied.document);
    const restored = applyTransaction(applied.document, CanvasTransactionSchema.parse(applied.inverse));
    if (restored.document.kind !== 'pixel') throw new Error('Expected pixel document');
    const restoredSprite = restored.document.pixelAssets[f.sprite.id] as PixelSprite;
    for (const [id, original] of Object.entries(before.cels)) expect(restoredSprite.cels[id]).toEqual(id === cel.id ? { ...original, revision: original.revision + 2, updatedAt: restoredSprite.cels[id].updatedAt } : original);
    expect(f.context.sprite).toEqual(before);
  });
});
