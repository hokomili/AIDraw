import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas } from '@napi-rs/canvas';
import { createPixelDocument, createPixelSprite, writePixels } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { drawPixelSpriteRegion, drawPixelSpriteSampledRegion } from '../../src/common/pixel-sprite-render';
import { clientPointToPixel } from '../../src/renderer/canvas/pixel-coordinates';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let viewExpression = ''; let drawExpression = ''; let fillExpression = ''; let strokeExpression = '';
const visit = (node: ts.Node) => {
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'view' && node.initializer?.getText(parsed).startsWith('useMemo(')) viewExpression = node.initializer.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'drawFrame') drawExpression = node.initializer!.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'fillRasterRect') fillExpression = node.initializer!.getText(parsed);
  if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'strokeGridCell') strokeExpression = node.initializer!.getText(parsed);
  ts.forEachChild(node, visit);
}; visit(parsed);
function evaluate(expression: string, context: Record<string, unknown>) { return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context); }
function view(width: number, height: number, zoom = 1, sprite = true) {
  return evaluate(viewExpression, { logical: { width, height }, size: { width: 1000, height: 700 }, pan: { x: 0, y: 0 }, zoom, sprite, useMemo: (create: () => unknown) => create() });
}

describe('sprite viewport zoom-out', () => {
  it.each([[8192, 8192], [4096, 512], [256, 4096]])('fits a %s by %s sprite within the workspace', (width, height) => {
    const actual = view(width, height); expect(width * actual.scale).toBeLessThanOrEqual(880); expect(height * actual.scale).toBeLessThanOrEqual(600); expect(actual.scale).toBeGreaterThan(0);
    expect(actual.offsetX).toBeGreaterThanOrEqual(60); expect(actual.offsetY).toBeGreaterThanOrEqual(50);
  });
  it('allows another zoom-out step after a large sprite fits', () => {
    expect(view(8192, 8192, 0.5).scale).toBe(view(8192, 8192).scale / 2);
  });
  it('retains integer magnification and the existing map scale floor', () => {
    expect(view(32, 32).scale).toBe(18); expect(view(32, 32, 2).scale).toBe(36);
    expect(view(8192, 8192, 0.5, false).scale).toBe(1); expect(view(32, 32, 0.5, false).scale).toBe(9);
  });
  it.each([
    { dpr: 1, scale: 0.5, offsetX: 2, offsetY: 1 }, { dpr: 1.5, scale: 0.5, offsetX: 2, offsetY: 1 }, { dpr: 2, scale: 0.5, offsetX: 2, offsetY: 1 },
    { dpr: 1.25, scale: 3 / 7, offsetX: -1, offsetY: 1 }, { dpr: 2, scale: 0.1, offsetX: 2, offsetY: 3 },
  ])('matches physical-pixel sampling to pointer coordinates (%j)', ({ dpr, ...viewport }) => {
    const document = createPixelDocument('project'); document.palette[2].color = '#ff0000ff'; document.palette[3].color = '#00ff00ff';
    const sprite = createPixelSprite('Zoomed source', 16, 16); const cel = Object.values(sprite.cels)[0];
    writePixels(cel, Array.from({ length: 256 }, (_, n) => ({ x: n % 16, y: Math.floor(n / 16), index: 2 + n % 2 })));
    const size = { width: 12, height: 12 }; const canvas = createCanvas(size.width * dpr, size.height * dpr); const context = canvas.getContext('2d'); context.setTransform(dpr, 0, 0, dpr, viewport.offsetX * dpr, viewport.offsetY * dpr);
    const draw = evaluate(drawExpression, { context, canvas, sprite, document, view: viewport, drawPixelSpriteRegion, drawPixelSpriteSampledRegion, paletteColor: (index: number) => document.palette[index].color, replayMasks: { celPixels: new Map() }, replayPointKey: (x: number, y: number) => `${x},${y}`, baseRasterViewportRegion: { x: -4, y: -2, width: 24, height: 24 } });
    draw(sprite.frameIds[0], 1);
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
      const point = clientPointToPixel((x + 0.5) / dpr, (y + 0.5) / dpr, { left: 0, top: 0, ...size }, size, viewport);
      const expected = point.x < 0 || point.x >= 16 || point.y < 0 || point.y >= 16 ? [0, 0, 0, 0] : point.x % 2 ? [0, 255, 0, 255] : [255, 0, 0, 255];
      expect([...context.getImageData(x, y, 1, 1).data], `pixel ${x},${y} samples ${point.x},${point.y}`).toEqual(expected);
    }
    expect(context.getTransform().a).toBe(dpr); expect(context.getTransform().e).toBe(viewport.offsetX * dpr);
  });
  it('retains reduced-scale onion tint/opacity and replay masking', () => {
    const document = createPixelDocument('project'); const sprite = createPixelSprite('Onion', 4, 4); const cel = Object.values(sprite.cels)[0];
    writePixels(cel, Array.from({ length: 16 }, (_, n) => ({ x: n % 4, y: Math.floor(n / 4), index: 2 })));
    const canvas = createCanvas(2, 2); const context = canvas.getContext('2d');
    const draw = evaluate(drawExpression, { context, canvas, sprite, document, view: { scale: 0.5 }, drawPixelSpriteRegion, drawPixelSpriteSampledRegion, paletteColor: () => '#ff0000ff', replayMasks: { celPixels: new Map([[cel.id, new Set(['1,1'])]]) }, replayPointKey: (x: number, y: number) => `${x},${y}`, baseRasterViewportRegion: { x: 0, y: 0, width: 4, height: 4 } });
    draw(sprite.frameIds[0], 0.2, '#0000ff');
    expect([...context.getImageData(0, 0, 1, 1).data]).toEqual([0, 0, 0, 0]);
    const reference = createCanvas(1, 1).getContext('2d'); reference.globalAlpha = 0.2; reference.fillStyle = '#0000ff'; reference.fillRect(0, 0, 1, 1);
    expect([...context.getImageData(1, 1, 1, 1).data]).toEqual([...reference.getImageData(0, 0, 1, 1).data]);
  });
  it.each([{ dpr: 1, scale: 0.5 }, { dpr: 1.5, scale: 0.5 }, { dpr: 2, scale: 0.3 }])('aligns sampled preview rectangles with sampled artwork (%j)', ({ dpr, scale }) => {
    const document = createPixelDocument('project'); document.palette[2].color = '#3377ffff'; const sprite = createPixelSprite('Preview', 8, 8); const cel = Object.values(sprite.cels)[0];
    const changes = Array.from({ length: 12 }, (_, n) => ({ x: 1 + n % 4, y: 2 + Math.floor(n / 4), index: 2 })); writePixels(cel, changes);
    const actual = createCanvas(12 * dpr, 12 * dpr); const context = actual.getContext('2d'); context.setTransform(dpr, 0, 0, dpr, 2 * dpr, 3 * dpr); context.fillStyle = document.palette[2].color;
    const fill = evaluate(fillExpression, { context, sprite, view: { scale } }); for (const change of changes) fill(change.x * scale, change.y * scale, scale, scale);
    const expected = createCanvas(actual.width, actual.height); const target = expected.getContext('2d'); target.setTransform(dpr, 0, 0, dpr, 2 * dpr, 3 * dpr);
    const draw = evaluate(drawExpression, { context: target, canvas: expected, sprite, document, view: { scale }, drawPixelSpriteRegion, drawPixelSpriteSampledRegion, paletteColor: (index: number) => document.palette[index].color, replayMasks: { celPixels: new Map() }, replayPointKey: (x: number, y: number) => `${x},${y}`, baseRasterViewportRegion: { x: 0, y: 0, width: 8, height: 8 } }); draw(sprite.frameIds[0], 1);
    expect([...context.getImageData(0, 0, actual.width, actual.height).data]).toEqual([...target.getImageData(0, 0, actual.width, actual.height).data]);
    expect(context.getTransform().e).toBe(2 * dpr);
  });
  it.each([0.1, 0.5, 1, 8])('keeps selection outlines nonnegative at scale %s', (scale) => {
    const context = { strokeRect: vi.fn() }; const point = { x: 2, y: 3 }; const gridCellRect = () => ({ x: point.x * scale, y: point.y * scale, width: scale, height: scale });
    evaluate(strokeExpression, { context, gridCellRect, tilemap: undefined })(point);
    const [x, y, width, height] = context.strokeRect.mock.calls[0]; expect(width).toBeGreaterThanOrEqual(0); expect(height).toBeGreaterThanOrEqual(0);
    expect(x + width / 2).toBeCloseTo(2.5 * scale); expect(y + height / 2).toBeCloseTo(3.5 * scale);
  });
});
