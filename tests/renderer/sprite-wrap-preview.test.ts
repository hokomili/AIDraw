import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas } from '@napi-rs/canvas';
import { createPixelDocument, createPixelSprite, writePixels } from '@aidraw/core';
import { drawPixelSpriteRegion, drawPixelSpriteSampledRegion } from '../../src/common/pixel-sprite-render';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let draw = ''; let wrap = '';
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'drawFrame') draw = node.initializer!.getText(parsed);
  if (ts.isIfStatement(node) && node.expression.getText(parsed) === 'wrapEditing' && node.thenStatement.getText(parsed).includes('shiftedSource')) wrap = node.getText(parsed);
  ts.forEachChild(node, visit);
}; visit(parsed);
const script = ts.transpileModule(`const drawFrame = ${draw}; drawFrame(activeFrameId, 1); ${wrap}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

describe('sprite wraparound preview rendering', () => {
  it.each([1, 1.5, 2])('retains reduced-scale wrap placement and alpha at DPR %s', (dpr) => {
    const document = createPixelDocument('project'); document.palette[2].color = '#ff0000ff'; const sprite = createPixelSprite('Reduced wrap', 4, 4); const cel = Object.values(sprite.cels)[0];
    writePixels(cel, Array.from({ length: 16 }, (_, n) => ({ x: n % 4, y: Math.floor(n / 4), index: 2 })));
    const canvas = createCanvas(12 * dpr, 12 * dpr); const context = canvas.getContext('2d'); context.setTransform(dpr, 0, 0, dpr, 4 * dpr, 4 * dpr);
    runInNewContext(script, { context, canvas, sprite, activeFrameId: sprite.frameIds[0], document, view: { scale: 0.5 }, baseRasterViewportRegion: { x: -8, y: -8, width: 24, height: 24 }, drawPixelSpriteRegion, drawPixelSpriteSampledRegion, paletteColor: (index: number) => document.palette[index].color, replayMasks: { celPixels: new Map() }, replayPointKey: (x: number, y: number) => `${x},${y}`, wrapEditing: true });
    const reference = createCanvas(1, 1).getContext('2d'); reference.globalAlpha = 0.25; reference.fillStyle = '#ff0000'; reference.fillRect(0, 0, 1, 1); const alpha = reference.getImageData(0, 0, 1, 1).data[3];
    for (const [x, y] of [[2, 4], [6, 4], [4, 2], [4, 6]]) expect([...context.getImageData(x * dpr, y * dpr, 1, 1).data]).toEqual([255, 0, 0, alpha]);
    expect([...context.getImageData(4 * dpr, 4 * dpr, 1, 1).data]).toEqual([255, 0, 0, 255]); expect(context.getImageData(2 * dpr, 2 * dpr, 1, 1).data[3]).toBe(0);
  });
  it.each([1, 0.5, 0.25])('retains the preview multiplier with layer opacity %s', (opacity) => {
    const document = createPixelDocument('project'); document.palette[2].color = '#ff0000ff';
    const sprite = createPixelSprite('Wrap', 2, 2); const layer = sprite.layers[sprite.layerIds[0]]; layer.opacity = opacity;
    const cel = Object.values(sprite.cels)[0]; writePixels(cel, [{ x: 0, y: 0, index: 2 }]);
    const before = structuredClone(sprite); const canvas = createCanvas(6, 6); const context = canvas.getContext('2d'); context.translate(2, 2);
    runInNewContext(script, { context, sprite, activeFrameId: sprite.frameIds[0], document, view: { scale: 1 }, baseRasterViewportRegion: { x: -2, y: -2, width: 6, height: 6 }, drawPixelSpriteRegion, paletteColor: (index: number) => document.palette[index].color, replayMasks: { celPixels: new Map() }, replayPointKey: (x: number, y: number) => `${x},${y}`, wrapEditing: true });
    const alpha = (x: number, y: number) => context.getImageData(x, y, 1, 1).data[3];
    const expected = createCanvas(1, 1).getContext('2d'); expected.fillStyle = '#ff0000'; expected.globalAlpha = opacity * 0.25; expected.fillRect(0, 0, 1, 1); const previewAlpha = expected.getImageData(0, 0, 1, 1).data[3];
    for (const [x, y] of [[0, 2], [4, 2], [2, 0], [2, 4]]) expect(alpha(x, y)).toBe(previewAlpha);
    expected.clearRect(0, 0, 1, 1); expected.globalAlpha = opacity; expected.fillRect(0, 0, 1, 1);
    expect(alpha(2, 2)).toBe(expected.getImageData(0, 0, 1, 1).data[3]); expect(alpha(0, 0)).toBe(0); expect(alpha(3, 3)).toBe(0); expect(sprite).toEqual(before);
  });
  it('keeps the ordinary frame and replay mask when wrapping is off', () => {
    const document = createPixelDocument('project'); document.palette[2].color = '#00ff00ff'; const sprite = createPixelSprite('Ordinary', 2, 2); const cel = Object.values(sprite.cels)[0];
    writePixels(cel, [{ x: 0, y: 0, index: 2 }, { x: 1, y: 0, index: 2 }]);
    const canvas = createCanvas(6, 6); const context = canvas.getContext('2d'); context.translate(2, 2);
    runInNewContext(script, { context, sprite, activeFrameId: sprite.frameIds[0], document, view: { scale: 1 }, baseRasterViewportRegion: { x: -2, y: -2, width: 6, height: 6 }, drawPixelSpriteRegion, paletteColor: (index: number) => document.palette[index].color, replayMasks: { celPixels: new Map([[cel.id, new Set(['1,0'])]]) }, replayPointKey: (x: number, y: number) => `${x},${y}`, wrapEditing: false });
    expect([...context.getImageData(2, 2, 2, 1).data]).toEqual([0, 255, 0, 255, 0, 0, 0, 0]); expect([...context.getImageData(0, 2, 1, 1).data]).toEqual([0, 0, 0, 0]);
  });
});
