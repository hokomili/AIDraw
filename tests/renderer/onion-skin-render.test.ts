import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createCanvas } from '@napi-rs/canvas';
import { validateNormalizedPixelDocument, createPixelDocument, createPixelSprite, cycledPaletteIndex, pixelFramePaletteOverride, writePixels } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { drawPixelSpriteRegion, drawPixelSpriteSampledRegion } from '../../src/common/pixel-sprite-render';
import { replayPointKey } from '../../src/renderer/replay';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name: string, context: Record<string, unknown>): (...args: any[]) => any {
  const expressions: string[] = [];
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expressions.push(node.initializer.getText(parsed)); ts.forEachChild(node, visit); };
  visit(parsed); if (expressions.length !== 1) throw new Error(`Expected one ${name} callback`);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = (${expressions[0]});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
const zooms = [{ zoom: 'integer', scale: 1, width: 4, height: 2 }, { zoom: 'sampled', scale: 0.5, width: 2, height: 1 }] as const;
const sides = ['previous', 'next'] as const, origins = ['document', 'override'] as const, exposures = ['raw', 'linked'] as const, cycles = ['off', 'named', 'whole'] as const, alphas = ['00', '40', '80', 'ff'] as const;
function fixture(view: typeof zooms[number], side: typeof sides[number] = 'previous', origin: typeof origins[number] = 'override', exposure: typeof exposures[number] = 'raw', cycle: typeof cycles[number] = 'off', alpha: string = '80') {
  const document = createPixelDocument('sprite', 'Onion alpha'), sprite = createPixelSprite('Authored opacity', 4, 2), activeFrameId = sprite.frameIds[0], activeCel = Object.values(sprite.cels)[0], layer = sprite.layers[sprite.layerIds[0]], targetFrame = side === 'previous' ? 'before-frame' : 'after-frame';
  sprite.frames['before-frame'] = { ...sprite.frames[activeFrameId], id: 'before-frame', name: 'Before' }; sprite.frames['after-frame'] = { ...sprite.frames[activeFrameId], id: 'after-frame', name: 'After' }; sprite.frameIds = ['before-frame', activeFrameId, 'after-frame'];
  const points = Array.from({ length: 8 }, (_, offset) => ({ x: offset % 4, y: Math.floor(offset / 4), index: 2 })); writePixels(activeCel, points);
  const targetCel = { ...structuredClone(activeCel), id: 'onion-cel', frameId: targetFrame, ...(exposure === 'linked' ? { linkedToCelId: activeCel.id, chunks: {} } : {}) }; sprite.cels[targetCel.id] = targetCel;
  sprite.layers.group = { ...layer, id: 'group', name: 'Group', type: 'group', opacity: 0.5, childIds: [layer.id] }; layer.parentId = 'group'; layer.opacity = 0.5; sprite.layerIds = ['group'];
  const slot = cycle === 'off' ? 2 : 3; document.palette[2].color = '#00ff00ff'; document.palette[3].color = '#00ff00ff'; if (origin === 'document') document.palette[slot].color = '#00ff00' + alpha;
  sprite.paletteOverrides[activeFrameId] = structuredClone(document.palette); sprite.paletteOverrides[activeFrameId][2].color = '#0000ffff'; sprite.paletteOverrides[activeFrameId][3].color = '#0000ffff';
  if (origin === 'override') { sprite.paletteOverrides[targetFrame] = structuredClone(document.palette); sprite.paletteOverrides[targetFrame][slot].color = '#00ff00' + alpha; }
  document.pixelAssets = { [sprite.id]: sprite }; document.assetIds = [sprite.id]; document.activeAssetId = sprite.id; validateNormalizedPixelDocument(structuredClone(document));
  const canvas = createCanvas(view.width, view.height), context = canvas.getContext('2d'), masks = new Map<string, Set<string>>();
  const environment: Record<string, unknown> = { document, sprite, activeFrameId, canvas, context, view, paletteCycling: cycle !== 'off', activePaletteCycle: cycle === 'named' ? { id: 'cycle', name: 'Two slots', fromIndex: 2, toIndex: 3, stepMs: 100, direction: 'forward' } : undefined, paletteOffset: 1, pixelFramePaletteOverride, cycledPaletteIndex, baseRasterViewportRegion: { x: 0, y: 0, width: 4, height: 2 }, drawPixelSpriteRegion, drawPixelSpriteSampledRegion, replayMasks: { celPixels: masks }, replayPointKey };
  environment.paletteColor = callback('paletteColor', environment); const draw = callback('drawFrame', environment);
  const pixels = () => Buffer.from(context.getImageData(0, 0, canvas.width, canvas.height).data);
  const expected = (color: string) => { const reference = createCanvas(view.width, view.height), paint = reference.getContext('2d'); paint.globalAlpha = 0.125; paint.fillStyle = color; paint.fillRect(0, 0, view.width, view.height); return Buffer.from(paint.getImageData(0, 0, view.width, view.height).data); };
  return { document, sprite, activeFrameId, targetFrame, activeCel, targetCel, sourceCel: exposure === 'linked' ? activeCel : targetCel, layer, slot, points, draw, masks, pixels, expected };
}
const scenes = zooms.flatMap(view => sides.flatMap(side => origins.flatMap(origin => exposures.flatMap(exposure => cycles.flatMap(cycle => alphas.map(alpha => ({ view, zoom: view.zoom, side, origin, exposure, cycle, alpha })))))));
describe('onion skin source palette alpha', () => {
  it.each(scenes)('preserves $zoom $side $origin $exposure $cycle palette alpha $alpha under tint', scene => {
    const f = fixture(scene.view, scene.side, scene.origin, scene.exposure, scene.cycle, scene.alpha), before = structuredClone(f.document); f.draw(f.targetFrame, 0.5, '#ff0000');
    expect(f.pixels()).toEqual(f.expected('#ff0000' + scene.alpha)); expect(f.document).toEqual(before); expect(f.sprite.paletteOverrides[f.activeFrameId][f.slot].color).toBe('#0000ffff');
  });
  it.each(zooms.flatMap(view => cycles.flatMap(cycle => ['#0000ff', '#0000ff80', '#0000ff00'].map(color => ({ view, zoom: view.zoom, cycle, color })))))('preserves current $zoom $cycle active frame color $color without tint', scene => {
    const f = fixture(scene.view, 'previous', 'override', 'linked', scene.cycle); f.sprite.paletteOverrides[f.activeFrameId][f.slot].color = scene.color; const before = structuredClone(f.document); f.draw(f.activeFrameId, 0.5);
    expect(f.pixels()).toEqual(f.expected(scene.color)); expect(f.document).toEqual(before);
  });
  it.each(zooms.flatMap(view => (['index-zero', 'hidden-layer', 'replay-mask'] as const).map(hidden => ({ view, zoom: view.zoom, hidden }))))('keeps $zoom $hidden pixels absent under onion tint', scene => {
    const f = fixture(scene.view, 'previous', 'override', 'linked', 'named', 'ff');
    if (scene.hidden === 'index-zero') writePixels(f.sourceCel, f.points.map(point => ({ ...point, index: 0 })));
    else if (scene.hidden === 'hidden-layer') f.layer.visible = false;
    else f.masks.set(f.sourceCel.id, new Set(f.points.map(point => replayPointKey(point.x, point.y))));
    const before = structuredClone(f.document); f.draw(f.targetFrame, 0.5, '#ff0000'); expect(f.pixels()).toEqual(Buffer.alloc(scene.view.width * scene.view.height * 4)); expect(f.document).toEqual(before);
  });
});
