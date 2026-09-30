import { CelInputSchema, pixelCelContent, type CanvasOperation, type PixelSprite } from '@aidraw/core';

type CelContentReplacement = Extract<CanvasOperation, { kind: 'pixel.cels.content.replace' | 'pixel.asset.replace' }>;

/** Retain the existing complete-asset path when prior cel records lack a strict inverse. */
export function celContentReplacementOperation(sprite: PixelSprite, planned: PixelSprite, celIds: string[]): CelContentReplacement {
  const restorable = celIds.length > 0 && celIds.length <= 10_000 && new Set(celIds).size === celIds.length && celIds.every(id =>
    Object.hasOwn(sprite.cels, id) && sprite.cels[id].id === id && CelInputSchema.safeParse(sprite.cels[id]).success &&
    Object.hasOwn(planned.cels, id) && planned.cels[id].id === id && CelInputSchema.safeParse(planned.cels[id]).success);
  if (restorable) return { kind: 'pixel.cels.content.replace', spriteId: sprite.id, cels: celIds.map(id => pixelCelContent(planned.cels[id])), expectedRevision: sprite.revision };
  return { kind: 'pixel.asset.replace', asset: planned, expectedRevision: sprite.revision };
}
