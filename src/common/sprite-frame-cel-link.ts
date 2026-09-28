import { setPixelFrameCelsLinked, type CanvasOperation, type PixelSprite } from '@aidraw/core';
import { isWritableSpriteLayer } from './sprite-layer-access';

export function spriteFrameCelLinkBlockReason(sprite: PixelSprite, frameId: string, linked: boolean): string | undefined {
  const frameIndex = sprite.frameIds.indexOf(frameId);
  if (frameIndex < 0) return 'That frame is no longer available.';
  if (linked && frameIndex === 0) return 'The first frame has no previous cels to link.';
  const cels = Object.values(sprite.cels).filter((cel) => cel.frameId === frameId);
  if (!cels.length) return 'This frame has no cel exposures to change.';
  if (cels.some((cel) => !isWritableSpriteLayer(sprite, cel.layerId))) {
    return 'Show and unlock every affected pixel layer and its parent groups first. Use Cel exposure to change an individual writable cel.';
  }
  return undefined;
}

/** Whole-frame human linking is atomic: never silently skip a protected layer. */
export function planSpriteFrameCelLink(sprite: PixelSprite, frameId: string, linked: boolean): CanvasOperation {
  const blocked = spriteFrameCelLinkBlockReason(sprite, frameId, linked);
  if (blocked) throw new Error(blocked);
  return { kind: 'pixel.asset.replace', asset: setPixelFrameCelsLinked(sprite, frameId, linked), expectedRevision: sprite.revision };
}
