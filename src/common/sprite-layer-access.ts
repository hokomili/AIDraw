import type { CanvasOperation, PixelDocument, PixelSprite } from '@aidraw/core';

export function isWritableSpriteLayer(sprite: PixelSprite, layerId: string): boolean {
  let layer = sprite.layers[layerId];
  if (layer?.type !== 'pixel') return false;
  const visited = new Set<string>();
  while (layer) {
    if (visited.has(layer.id) || !layer.visible || layer.locked) return false;
    visited.add(layer.id);
    if (!layer.parentId) return sprite.layerIds.includes(layer.id);
    const parent = sprite.layers[layer.parentId];
    if (parent?.type !== 'group' || !parent.childIds?.includes(layer.id)) return false;
    layer = parent;
  }
  return false;
}

export function spriteCelEditDocumentRevision(document: PixelDocument, operations: readonly CanvasOperation[]): number | undefined {
  let editsPixels = false;
  for (const operation of operations) {
    if (operation.kind !== 'pixel.cel.set' && operation.kind !== 'pixel.cel.region') continue;
    editsPixels = true;
    const sprite = document.pixelAssets[operation.spriteId];
    const cel = sprite?.type === 'sprite' ? sprite.cels[operation.celId] : undefined;
    if (!sprite || sprite.type !== 'sprite' || !cel || !isWritableSpriteLayer(sprite, cel.layerId)) {
      throw new Error('Select a visible, unlocked pixel layer with visible, unlocked parent groups before editing. No pixels changed.');
    }
  }
  return editsPixels ? document.revision : undefined;
}
