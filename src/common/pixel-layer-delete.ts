import { planPixelLayerDeletion, resolvePixelCel, type CanvasOperation, type PixelCel, type PixelSprite, type PixelTilemap } from '@aidraw/core';

/** Choose a compact native request only when the existing delete path needs no materialization. */
export function compactNativePixelLayerDeletion(asset: PixelSprite | PixelTilemap, layerId: string): Extract<CanvasOperation, { kind: 'pixel.layer.delete' }> | undefined {
  try {
    const plan = planPixelLayerDeletion(asset, layerId);
    if (!plan.compactInverse || plan.inverse.layer.id === '__proto__') return;
    // Native deletion has always refused every unresolved surviving linked chain,
    // even one unrelated to the removed layer. Preserve that admission boundary.
    if (asset.type === 'sprite') {
      // Removed missing links may still be deletable through exact legacy restoration.
      if (plan.inverse.cels.some((cel) => cel.linkedToCelId && !resolvePixelCel(asset, cel.id))) return;
      for (const [id, cel] of Object.entries(asset.cels)) {
        if (plan.removedCelIds.has(id) || !cel.linkedToCelId) continue;
        let resolved: PixelCel | undefined = cel;
        const visited = new Set<string>();
        while (resolved?.linkedToCelId) {
          if (visited.has(resolved.id)) return;
          visited.add(resolved.id);
          resolved = Object.hasOwn(asset.cels, resolved.linkedToCelId) ? asset.cels[resolved.linkedToCelId] : undefined;
        }
        if (!resolved) return;
      }
    }
    return { kind: 'pixel.layer.delete', assetId: asset.id, layerId, expectedRevision: asset.revision };
  } catch { return; }
}
