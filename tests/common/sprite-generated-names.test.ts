import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as core from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { addNativePixelLayer } from '../../src/common/pixel-layer-add';

function spriteOf(document: core.PixelDocument) {
  const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  return sprite;
}
function fixture(frameName: string, layerName: string) {
  const document = core.createPixelDocument('sprite'); const sprite = spriteOf(document);
  sprite.frames[sprite.frameIds[0]].name = frameName; sprite.layers[sprite.layerIds[0]].name = layerName;
  core.writePixels(Object.values(sprite.cels)[0], [{ x: 1, y: 2, index: 4 }]);
  core.migrateDocument(structuredClone(document));
  return { document, sprite };
}
function commit(document: core.PixelDocument, operations: core.CanvasOperation[]) {
  const transaction = core.CanvasTransactionSchema.parse({
    id: core.createId('tx'), clientOperationId: core.createId('op'), documentId: document.id,
    actor: core.HUMAN_ACTOR, createdAt: core.nowIso(), label: 'Create sprite content', operations,
  });
  const applied = core.applyTransaction(document, transaction);
  core.migrateDocument(structuredClone(applied.document));
  const undone = core.applyTransaction(applied.document, applied.inverse).document as core.PixelDocument;
  const restored = spriteOf(undone); const source = spriteOf(document);
  expect(restored.frames).toEqual(source.frames); expect(restored.cels).toEqual(source.cels); expect(restored.layers).toEqual(source.layers);
  return spriteOf(applied.document as core.PixelDocument);
}
function expectName(name: string) {
  expect(name.length).toBeLessThanOrEqual(200); expect(name.length).toBeGreaterThan(0);
  expect(Buffer.from(name).toString('utf8')).toBe(name);
}

const canvasSource = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', canvasSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let addFrameSource = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'addFrame') addFrameSource = node.initializer!.getText(parsed);
  ts.forEachChild(node, visit);
}
visit(parsed);

describe('generated sprite names fit the canonical entity limit', () => {
  it.each([
    { label: 'maximum frame', frameName: 'F'.repeat(200), layerName: 'Pixels' },
    { label: 'near-limit frame', frameName: 'F'.repeat(195), layerName: 'Pixels' },
    { label: 'maximum layer', frameName: 'Frame 1', layerName: 'L'.repeat(200) },
    { label: 'surrogate pairs', frameName: '🎨'.repeat(100), layerName: '🖌'.repeat(100) },
    { label: 'ordinary control', frameName: 'Walk', layerName: 'Body' },
  ])('duplicates $label names with exact artwork and reversible source state', ({ frameName, layerName }) => {
    const f = fixture(frameName, layerName); const before = structuredClone(f.document);
    const duplicate = core.duplicatePixelFrame(f.sprite, f.sprite.frameIds[0], { actorId: core.HUMAN_ACTOR.id, timestamp: core.nowIso() });
    const result = commit(f.document, [{ kind: 'pixel.frame.add', spriteId: f.sprite.id, ...duplicate, expectedRevision: f.sprite.revision }]);
    expectName(duplicate.frame.name); expect(duplicate.frame.name.endsWith(' copy')).toBe(true);
    for (const cel of duplicate.cels) { expectName(cel.name); expect(cel.name).toContain(' · '); }
    expect(core.readPixel(core.pixelCelForFrame(result, result.layerIds[0], duplicate.frame.id)!, 1, 2)).toBe(4);
    expect(f.document).toEqual(before);
    if (frameName === 'Walk') { expect(duplicate.frame.name).toBe('Walk copy'); expect(duplicate.cels[0].name).toBe('Body · Walk copy'); }
    const repeated = core.duplicatePixelFrame(result, duplicate.frame.id, { actorId: core.HUMAN_ACTOR.id, timestamp: core.nowIso() });
    commit({ ...f.document, pixelAssets: { ...f.document.pixelAssets, [result.id]: result } }, [{ kind: 'pixel.frame.add', spriteId: result.id, ...repeated, expectedRevision: result.revision }]);
  });

  it.each(['F'.repeat(200), 'Walk'])('adds a layer alongside an existing long or ordinary frame name', (frameName) => {
    const f = fixture(frameName, 'Body'); const next = addNativePixelLayer(f.sprite, 'pixel');
    const result = commit(f.document, [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: f.sprite.revision }]);
    const cel = core.pixelCelForFrame(result, result.layerIds.at(-1)!, result.frameIds[0])!;
    expectName(cel.name); expect(result.frames[result.frameIds[0]].name).toBe(frameName);
  });

  it.each([false, true])('adds a frame with a maximum-length layer name (linked: %s)', async (linked) => {
    const f = fixture('Walk', 'L'.repeat(200)); let committed: core.PixelSprite | undefined; const select = vi.fn();
    const callback = runInNewContext(`(() => { ${ts.transpileModule(`const callback = ${addFrameSource};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText} return callback; })()`, {
      ...core, sprite: f.sprite, activeFrameId: f.sprite.frameIds[0], celFor: core.pixelCelForFrame,
      beginFrameAction: () => () => true, setFrameId: select,
      apply: async (_label: string, operations: core.CanvasOperation[]) => { committed = commit(f.document, operations); return true; },
    });
    await callback(linked); expect(committed).toBeDefined();
    const frameId = committed!.frameIds.at(-1)!; const raw = core.pixelRawCelForFrame(committed!, committed!.layerIds[0], frameId)!;
    expectName(raw.name); expect(Boolean(raw.linkedToCelId)).toBe(linked);
    expect(core.readPixel(core.pixelCelForFrame(committed!, committed!.layerIds[0], frameId)!, 1, 2)).toBe(linked ? 4 : 0);
    expect(select).toHaveBeenCalledWith(frameId);
  });

  it('normalizes missing cels while preserving maximum-length authored frame and layer names', () => {
    const f = fixture('🎨'.repeat(100), '🖌'.repeat(100)); f.sprite.cels = {};
    const restored = spriteOf(core.migrateDocument(f.document) as core.PixelDocument);
    expectName(Object.values(restored.cels)[0].name);
    expect(restored.frames[restored.frameIds[0]].name).toBe('🎨'.repeat(100));
    expect(restored.layers[restored.layerIds[0]].name).toBe('🖌'.repeat(100));
  });

  it.each([undefined, ''])('reconstructs an existing cel with an absent or empty name without losing its pixels', (name) => {
    const f = fixture('🎨'.repeat(100), '🖌'.repeat(100)); const cel = Object.values(f.sprite.cels)[0];
    const source = { ...f.document, pixelAssets: { ...f.document.pixelAssets, [f.sprite.id]: { ...f.sprite, cels: { [cel.id]: { ...cel, name } } } } };
    const restored = spriteOf(core.migrateDocument(source) as core.PixelDocument);
    expectName(restored.cels[cel.id].name);
    expect(core.readPixel(restored.cels[cel.id], 1, 2)).toBe(4);
    expect(restored.frames).toEqual(f.sprite.frames); expect(restored.layers).toEqual(f.sprite.layers);
  });
});
