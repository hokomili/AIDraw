import type { IllustrationDocument, IllustrationLayer, VectorLayer } from '@aidraw/core';

function editableVectorLayer(document: IllustrationDocument, layerId: string): VectorLayer | undefined {
  const target = document.layers[layerId];
  if (target?.type !== 'vector') return undefined;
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

/** Retains canvas creation order while excluding protected or detached branches. */
export function resolveIllustrationVectorLayer(document: IllustrationDocument): VectorLayer | undefined {
  for (const layer of Object.values(document.layers)) {
    const target = editableVectorLayer(document, layer.id);
    if (target) return target;
  }
  return undefined;
}
