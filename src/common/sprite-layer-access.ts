import type { CanvasOperation, PixelDocument, PixelLayer, PixelSprite } from '@aidraw/core';

export function isWritableSpriteLayer(sprite: PixelSprite, layerId: string): boolean {
  let layer = Object.hasOwn(sprite.layers, layerId) ? sprite.layers[layerId] : undefined;
  if (layer?.type !== 'pixel' || layer.id !== layerId) return false;
  const visited = new Set<string>();
  while (layer) {
    if (visited.has(layer.id) || !layer.visible || layer.locked) return false;
    visited.add(layer.id);
    if (!layer.parentId) return sprite.layerIds.includes(layer.id);
    const parent: PixelLayer | undefined = Object.hasOwn(sprite.layers, layer.parentId) ? sprite.layers[layer.parentId] : undefined;
    if (parent?.type !== 'group' || parent.id !== layer.parentId || !parent.childIds?.includes(layer.id)) return false;
    layer = parent;
  }
  return false;
}

export function spriteCelEditDocumentRevision(document: PixelDocument, operations: readonly CanvasOperation[]): number | undefined {
  let editsPixels = false;
  for (const operation of operations) {
    if (operation.kind !== 'pixel.cel.set' && operation.kind !== 'pixel.cel.region' && operation.kind !== 'pixel.cels.content.replace') continue;
    editsPixels = true;
    const sprite = Object.hasOwn(document.pixelAssets, operation.spriteId) ? document.pixelAssets[operation.spriteId] : undefined;
    const ids = operation.kind === 'pixel.cels.content.replace' ? operation.cels.map(cel => cel.celId) : [operation.celId];
    if (!sprite || sprite.type !== 'sprite' || sprite.id !== operation.spriteId || ids.some(id => {
      const cel = Object.hasOwn(sprite.cels, id) ? sprite.cels[id] : undefined;
      return !cel || cel.id !== id || !isWritableSpriteLayer(sprite, cel.layerId);
    })) {
      throw new Error('Select a visible, unlocked pixel layer with visible, unlocked parent groups before editing. No pixels changed.');
    }
  }
  return editsPixels ? document.revision : undefined;
}
