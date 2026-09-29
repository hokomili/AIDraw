import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas } from '@napi-rs/canvas';
import { createPixelDocument, createPixelSprite, type CanvasOperation, type PixelSprite, writePixels } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { collectReplayMasks, replayPointKey, type ReplaySource, type ReplayMasks } from '../../src/renderer/replay';
import { drawPixelSpriteRegion } from '../../src/common/pixel-sprite-render';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let collect = ''; let link = '';
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'replayMasks') collect = node.initializer!.getText(parsed);
  if (ts.isIfStatement(node) && node.expression.getText(parsed) === 'sprite' && node.thenStatement.getText(parsed).includes('replayMasks.celPixels')) link = node.getText(parsed);
  ts.forEachChild(node, visit);
}; visit(parsed);
function masks(sprite: PixelSprite, playbacks: ReplaySource[]): ReplayMasks {
  return runInNewContext(ts.transpileModule(`(() => { const replayMasks = ${collect}; ${link}; return replayMasks; })()`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, { sprite, playbacks, collectReplayMasks });
}
function fixture(depth: number) {
  const document = createPixelDocument('project'); document.palette[2].color = '#ff0000ff'; const sprite = createPixelSprite('Replay target', 2, 1); const base = Object.values(sprite.cels)[0]; writePixels(base, [{ x: 0, y: 0, index: 2 }, { x: 1, y: 0, index: 2 }]);
  let target = base;
  for (let i = 0; i < depth; i++) {
    const id = `link-${i}`; const frameId = `frame-${i}`; sprite.frames[frameId] = { ...sprite.frames[sprite.frameIds[0]], id: frameId }; sprite.frameIds.push(frameId);
    sprite.cels[id] = { ...base, id, frameId, linkedToCelId: target.id, chunks: {} }; target = sprite.cels[id];
  }
  return { document, sprite, base, target };
}
function operation(spriteId: string, celId: string, region = false): CanvasOperation {
  return region ? { kind: 'pixel.cel.region', spriteId, celId, runs: [{ x: 0, y: 0, length: 1, index: 2 }] } : { kind: 'pixel.cel.set', spriteId, celId, changes: [{ x: 0, y: 0, index: 2 }] };
}
function pixels(f: ReturnType<typeof fixture>, mask: ReplayMasks) {
  const context = createCanvas(2, 1).getContext('2d'); drawPixelSpriteRegion(context, f.sprite, f.target.frameId, f.document.palette, { x: 0, y: 0, width: 2, height: 1 }, { skipPixel: (cel, x, y) => mask.celPixels.get(cel.id)?.has(replayPointKey(x, y)) ?? false });
  return [...context.getImageData(0, 0, 2, 1).data];
}

describe('active-sprite replay masking', () => {
  it.each([false, true])('ignores another sprite reusing the cel ID (region: %s)', (region) => {
    const f = fixture(0); const mask = masks(f.sprite, [{ replay: true, sourceOperations: [operation('other', f.base.id, region)] }]);
    expect(pixels(f, mask)).toEqual([255, 0, 0, 255, 255, 0, 0, 255]);
  });
  it.each([0, 1, 2, 3])('masks the resolved exposure at link depth %s', (depth) => {
    const f = fixture(depth); const before = structuredClone(f.sprite); const mask = masks(f.sprite, [{ replay: true, sourceOperations: [operation(f.sprite.id, f.target.id)] }]);
    expect(pixels(f, mask)).toEqual([0, 0, 0, 0, 255, 0, 0, 255]); expect(f.sprite).toEqual(before);
  });
  it('unions active linked masks and ignores ordinary playback and unrelated sprites', () => {
    const f = fixture(2); const mask = masks(f.sprite, [
      { replay: true, sourceOperations: [operation(f.sprite.id, f.target.id), operation(f.sprite.id, f.base.id, true)] },
      { replay: false, sourceOperations: [{ kind: 'pixel.cel.set', spriteId: f.sprite.id, celId: f.base.id, changes: [{ x: 1, y: 0, index: 2 }] }] },
      { replay: true, sourceOperations: [{ kind: 'pixel.cel.set', spriteId: 'other', celId: f.base.id, changes: [{ x: 1, y: 0, index: 2 }] }] },
    ]);
    expect(pixels(f, mask)).toEqual([0, 0, 0, 0, 255, 0, 0, 255]);
  });
  it.each(['missing', 'cycle', 'constructor'])('ignores a missing or invalid %s link without changing source', (target) => {
    const f = fixture(1); f.target.linkedToCelId = target === 'cycle' ? f.target.id : target; const before = structuredClone(f.sprite);
    expect(masks(f.sprite, [{ replay: true, sourceOperations: [operation(f.sprite.id, f.target.id)] }]).celPixels.size).toBe(0); expect(f.sprite).toEqual(before);
  });
});
