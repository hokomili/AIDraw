import type { IllustrationDocument, IllustrationLayer, VectorLayer } from '@aidraw/core';
import { createIllustrationSelectionEligibility } from '../../common/illustration-selection-eligibility';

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

/** An explicit selection owns the destination; never fall through to unrelated artwork. */
export function resolveIllustrationVectorLayer(document: IllustrationDocument, selection: readonly string[] = []): VectorLayer | undefined {
  if (selection.length) {
    const eligible = createIllustrationSelectionEligibility(document);
    const owners = selection.map((id) => Object.hasOwn(document.layers, id) ? id
      : Object.hasOwn(document.objects, id) && eligible(document.objects[id]) ? document.objects[id].layerId : undefined);
    const layerId = owners[0];
    return layerId && owners.every((owner) => owner === layerId) ? editableVectorLayer(document, layerId) : undefined;
  }
  for (const layer of Object.values(document.layers)) {
    const target = editableVectorLayer(document, layer.id);
    if (target) return target;
  }
  return undefined;
}
