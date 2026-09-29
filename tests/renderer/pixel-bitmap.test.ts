import { createCanvas } from '@napi-rs/canvas';
import { createPixelDocument, createPixelSprite, createPixelTileset, writePixels } from '@aidraw/core';
import { describe, expect, it } from 'vitest';

import { tilesetTileSourceRect } from '../../src/common/tile-animation';
import { drawSpriteRegion, drawSpriteRegionThumbnail, drawSpriteThumbnail, editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';

describe('renderer pixel bitmap regions', () => {
  it.each(['left', 'right', 'top', 'bottom'] as const)('clips %s overflow in a linked, palette-overridden region thumbnail like the canonical compositor', (edge) => {
    const document = createPixelDocument('project', 'Clipped preview'); const sprite = createPixelSprite('Nominal source', 4, 2);
    const cel = Object.values(sprite.cels)[0]; const layer = sprite.layers[sprite.layerIds[0]];
    sprite.layers.group = { ...layer, id: 'group', name: 'Group', type: 'group', opacity: 0.5, childIds: [layer.id] };
    layer.parentId = 'group'; layer.opacity = 0.5; sprite.layerIds = ['group'];
    const source = edge === 'left' ? { x: -1, y: 0, width: 3, height: 2 }
      : edge === 'right' ? { x: 3, y: 0, width: 3, height: 2 }
        : edge === 'top' ? { x: 0, y: -1, width: 2, height: 3 }
          : { x: 0, y: 1, width: 2, height: 3 };
    writePixels(cel, [
      { x: 0, y: 0, index: 2 }, { x: 3, y: 0, index: 2 }, { x: 0, y: 1, index: 2 },
      { x: -1, y: 0, index: 3 }, { x: 4, y: 0, index: 3 }, { x: 0, y: -1, index: 3 }, { x: 0, y: 2, index: 3 },
    ]);
    const frameId = 'linked-frame'; sprite.frames[frameId] = { ...sprite.frames[sprite.frameIds[0]], id: frameId }; sprite.frameIds.push(frameId);
    sprite.cels.linked = { ...cel, id: 'linked', frameId, linkedToCelId: cel.id, chunks: {} };
    sprite.paletteOverrides[frameId] = structuredClone(document.palette);
    sprite.paletteOverrides[frameId][2].color = '#0000ffff'; sprite.paletteOverrides[frameId][3].color = '#ff0000ff';
    const before = structuredClone(sprite);
    const expected = createCanvas(source.width, source.height); const actual = createCanvas(source.width, source.height);
    drawSpriteRegion(expected.getContext('2d') as unknown as CanvasRenderingContext2D, sprite, frameId, document.palette, source);
    drawSpriteRegionThumbnail(actual.getContext('2d') as unknown as CanvasRenderingContext2D, sprite, frameId, document.palette, source, source.width, source.height);
    expect(Array.from(actual.getContext('2d').getImageData(0, 0, source.width, source.height).data)).toEqual(Array.from(expected.getContext('2d').getImageData(0, 0, source.width, source.height).data));
    expect(sprite).toEqual(before);
  });

  it('draws only the requested tileset frame through the shared layered sprite compositor', () => {
    const document = createPixelDocument('project', 'Preview palette');
    document.palette[2].color = '#ff0000ff';
    document.palette[3].color = '#00ff00ff';
    const sprite = createPixelSprite('Two preview tiles', 4, 2);
    const cel = Object.values(sprite.cels)[0];
    writePixels(cel, [
      { x: 0, y: 0, index: 2 }, { x: 1, y: 1, index: 2 },
      { x: 2, y: 0, index: 3 }, { x: 3, y: 1, index: 3 },
    ]);
    const tileset = createPixelTileset('Preview tiles', sprite.id, 2, 2, 2, 1);
    const canvas = createCanvas(2, 2);
    const context = canvas.getContext('2d');
    drawSpriteRegion(context as unknown as CanvasRenderingContext2D, sprite, sprite.frameIds[0], document.palette, tilesetTileSourceRect(tileset, 1));
    expect(Array.from(context.getImageData(0, 0, 2, 2).data)).toEqual([
      0, 255, 0, 255, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 255, 0, 255,
    ]);
  });

  it('samples a bounded whole-sheet thumbnail without allocating the source-sized bitmap', () => {
    const document = createPixelDocument('project', 'Thumbnail palette');
    document.palette[2].color = '#ff0000ff';
    document.palette[3].color = '#00ff00ff';
    const sprite = createPixelSprite('Wide source', 4, 2);
    const cel = Object.values(sprite.cels)[0];
    writePixels(cel, [{ x: 0, y: 0, index: 2 }, { x: 2, y: 0, index: 3 }]);
    const canvas = createCanvas(2, 1);
    const context = canvas.getContext('2d');

    drawSpriteThumbnail(context as unknown as CanvasRenderingContext2D, sprite, sprite.frameIds[0], document.palette, 2, 1);

    expect(Array.from(context.getImageData(0, 0, 2, 1).data)).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
  });

  it('samples only an addressed tile into a bounded thumbnail', () => {
    const document = createPixelDocument('project', 'Crop thumbnail palette');
    document.palette[2].color = '#ff0000ff';
    document.palette[3].color = '#00ff00ff';
    const sprite = createPixelSprite('Two large logical tiles', 4, 2);
    const cel = Object.values(sprite.cels)[0];
    writePixels(cel, [{ x: 0, y: 0, index: 2 }, { x: 2, y: 0, index: 3 }]);
    const canvas = createCanvas(1, 1);
    const context = canvas.getContext('2d');
    drawSpriteRegionThumbnail(context as unknown as CanvasRenderingContext2D, sprite, sprite.frameIds[0], document.palette, { x: 2, y: 0, width: 2, height: 2 }, 1, 1);
    expect(Array.from(context.getImageData(0, 0, 1, 1).data)).toEqual([0, 255, 0, 255]);
  });

  it('honors an explicitly selected editable layer and never falls through a locked or hidden selection', () => {
    const sprite = createPixelSprite('Layer selection', 2, 2);
    const first = Object.values(sprite.layers).find((layer) => layer.type === 'pixel')!;
    const selected = { ...structuredClone(first), id: 'selected-layer', name: 'Selected layer', parentId: undefined };
    sprite.layers[selected.id] = selected; sprite.layerIds.push(selected.id);
    expect(editableSpriteLayer(sprite, selected.id)?.id).toBe(selected.id);
    selected.locked = true;
    expect(editableSpriteLayer(sprite, selected.id)).toBeUndefined();
    selected.locked = false; selected.visible = false;
    expect(editableSpriteLayer(sprite, selected.id)).toBeUndefined();
    expect(editableSpriteLayer(sprite, 'missing')?.id).toBe(first.id);
  });
});
