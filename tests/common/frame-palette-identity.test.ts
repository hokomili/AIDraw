import { HUMAN_ACTOR, createPixelDocument, duplicatePixelFrame, migrateDocument, nowIso, writePixels } from '@aidraw/core';
import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import { exactNormalCompositeAnimationFrame } from '../../src/common/animation-palette';
import { planPixelSelectionPaste } from '../../src/common/pixel-selection-clipboard';
import { renderSprite } from '../../src/main/render-document';
import { drawSpriteThumbnail } from '../../src/renderer/canvas/pixel-bitmap';
import { ForegroundColorInput } from '../../src/renderer/components/ForegroundColorInput';

function fixture(frameId: string) {
  const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId];
  if (sprite.type !== 'sprite') throw new Error('Expected sprite');
  sprite.width = 1; sprite.height = 1;
  const frame = sprite.frames[sprite.frameIds[0]];
  sprite.frameIds = [frameId]; sprite.frames = Object.fromEntries([[frameId, { ...frame, id: frameId }]]);
  const cel = Object.values(sprite.cels)[0]; cel.frameId = frameId;
  writePixels(cel, [{ x: 0, y: 0, index: 4 }]);
  expect(migrateDocument(structuredClone(document))).toMatchObject({ kind: 'pixel' });
  return { document, sprite, frameId, cel };
}

describe('frame palettes use exact authored keys', () => {
  it.each(['constructor', 'toString', 'hasOwnProperty'])('duplicates %s on the document palette when no override was authored', (id) => {
    const f = fixture(id);
    const duplicate = duplicatePixelFrame(f.sprite, id, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
    expect(duplicate).not.toHaveProperty('paletteOverride');
    expect(duplicate.cels).toHaveLength(1);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty'])('renders %s consistently in exact output, Canvas and frame thumbnails', (id) => {
    const f = fixture(id); const expected = [255, 107, 122, 255];
    const exact = exactNormalCompositeAnimationFrame(f.document.palette, f.sprite, id);
    expect(exact ? Array.from(exact) : undefined).toEqual(expected);
    const rendered = renderSprite(f.document, f.sprite, id);
    expect(Array.from(rendered.getContext('2d').getImageData(0, 0, 1, 1).data)).toEqual(expected);
    const thumbnail = createCanvas(1, 1);
    drawSpriteThumbnail(thumbnail.getContext('2d') as unknown as CanvasRenderingContext2D, f.sprite, id, f.document.palette, 1, 1);
    expect(Array.from(thumbnail.getContext('2d').getImageData(0, 0, 1, 1).data)).toEqual(expected);
  });

  it('plans selection paste against the real document palette for a prototype-name frame', () => {
    const f = fixture('constructor');
    const plan = planPixelSelectionPaste({ document: f.document, spriteId: f.sprite.id, frameId: f.frameId, celId: f.cel.id, origin: { x: 0, y: 0 } }, {
      version: 1, kind: 'pixel-selection', sourceDocumentId: f.document.id,
      palette: f.document.palette.map((entry) => entry.color),
      grid: { version: 1, originX: 0, originY: 0, width: 1, height: 1, cells: [{ x: 0, y: 0, value: 4 }] },
    });
    expect(plan.addedPaletteEntries).toBe(0);
    expect(plan.operations).toEqual([expect.objectContaining({ kind: 'pixel.cel.set', changes: [{ x: 0, y: 0, index: 4 }] })]);
  });

  it('keeps the foreground control enabled and edits the document palette when no own override exists', () => {
    const f = fixture('constructor'); const apply = vi.fn(async () => true);
    const input = ForegroundColorInput({ document: f.document, primaryColor: '#000000', pixelIndex: 4, animation: { activeAssetId: f.sprite.id, activeFrameId: f.frameId }, apply, setColor: vi.fn() });
    expect(input.props.value).toBe('#ff6b7a'); expect(input.props.disabled).toBe(false);
    const element = { isConnected: true, value: '#123456' }; input.props.onChange({ currentTarget: element, target: element });
    expect(apply).toHaveBeenCalledWith('Update foreground palette color', [expect.objectContaining({ kind: 'pixel.palette.replace' })], f.document.id, f.document.revision);
  });

  it('retains a real own override even when its key matches a prototype name', () => {
    const f = fixture('constructor'); const palette = structuredClone(f.document.palette); palette[4].color = '#13579b';
    f.sprite.paletteOverrides = { constructor: palette };
    expect(Array.from(exactNormalCompositeAnimationFrame(f.document.palette, f.sprite, f.frameId)!)).toEqual([19, 87, 155, 255]);
    const duplicate = duplicatePixelFrame(f.sprite, f.frameId, { actorId: HUMAN_ACTOR.id, timestamp: nowIso() });
    expect(duplicate.paletteOverride).toEqual(palette); expect(duplicate.paletteOverride).not.toBe(palette);
  });
});
