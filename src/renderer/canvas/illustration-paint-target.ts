import type { IllustrationDocument, IllustrationLayer, PaintLayer } from '@aidraw/core';

function writablePaintLayer(document: IllustrationDocument, layerId: string): PaintLayer | undefined {
  const target = document.layers[layerId];
  if (target?.type !== 'paint') return undefined;
  let layer: IllustrationLayer | undefined = target;
  const seen = new Set<string>();
  while (layer) {
    if (seen.has(layer.id) || !layer.visible || layer.locked) return undefined;
    seen.add(layer.id);
    if (!layer.parentId) return document.layerIds.includes(layer.id) ? target : undefined;
    const parent: IllustrationLayer | undefined = document.layers[layer.parentId];
    if (parent?.type !== 'group' || !parent.childIds.includes(layer.id)) return undefined;
    layer = parent;
  }
  return undefined;
}

/** Explicit layer selection never redirects paint into another layer. */
export function resolveIllustrationPaintLayer(document: IllustrationDocument, selectedIds: readonly string[]): PaintLayer | undefined {
  const selectedLayers = selectedIds.filter((id) => document.layers[id]);
  if (selectedLayers.length) return selectedLayers.length === 1 ? writablePaintLayer(document, selectedLayers[0]) : undefined;
  if (selectedIds.some((id) => !document.objects[id])) return undefined;
  for (const layer of Object.values(document.layers)) {
    const target = writablePaintLayer(document, layer.id);
    if (target) return target;
  }
  return undefined;
}
