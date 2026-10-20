import type { IllustrationDocument, IllustrationLayer, IllustrationObject } from '@aidraw/core';

/** Query-local eligibility for one immutable illustration snapshot. Geometry stays with the caller. */
export function createIllustrationSelectionEligibility(document: IllustrationDocument, options: { includeHiddenAndLocked?: boolean } = {}): (object: IllustrationObject) => boolean {
  const objects = document.objects, layers = document.layers, includeHiddenAndLocked = options.includeHiddenAndLocked === true;
  const objectAt = (id: string) => Object.hasOwn(objects, id) ? objects[id] : undefined;
  const layerAt = (id: string) => Object.hasOwn(layers, id) ? layers[id] : undefined;
  const parentByChild = new Map<string, string>(), ambiguous = new Set<string>();
  for (const candidate of Object.values(objects)) {
    if (candidate.type !== 'group') continue;
    for (const id of candidate.childIds) {
      if (parentByChild.has(id)) ambiguous.add(id);
      else parentByChild.set(id, candidate.id);
    }
  }
  const rootLayers = new Set(document.layerIds), vectorMembers = new Map<string, Set<string>>(), layerChildren = new Map<string, Set<string>>();
  for (const layer of Object.values(layers)) {
    if (layer.type === 'vector') vectorMembers.set(layer.id, new Set(layer.objectIds));
    else if (layer.type === 'group') layerChildren.set(layer.id, new Set(layer.childIds));
  }
  const layerCache = new Map<string, boolean>(), objectCache = new Map<string, boolean>();
  const selectableLayer = (id: string): boolean => {
    const path: string[] = [], seen = new Set<string>(); let cursor = id, result = false;
    for (;;) {
      if (layerCache.has(cursor)) { result = layerCache.get(cursor)!; break; }
      if (seen.has(cursor)) break;
      seen.add(cursor); path.push(cursor);
      const layer: IllustrationLayer | undefined = layerAt(cursor);
      if (!layer || layer.id !== cursor || (!includeHiddenAndLocked && (!layer.visible || layer.locked))) break;
      if (!layer.parentId) { result = rootLayers.has(layer.id); break; }
      const parent = layerAt(layer.parentId);
      if (parent?.type !== 'group' || parent.id !== layer.parentId || !layerChildren.get(parent.id)?.has(layer.id)) break;
      cursor = parent.id;
    }
    for (const item of path) layerCache.set(item, result);
    return result;
  };
  return (object) => {
    if (objectAt(object.id) !== object) return false;
    const path: string[] = [], seen = new Set<string>(); let cursor = object.id, result = false;
    for (;;) {
      if (objectCache.has(cursor)) { result = objectCache.get(cursor)!; break; }
      if (seen.has(cursor)) break;
      seen.add(cursor); path.push(cursor);
      const current = objectAt(cursor);
      if (!current || current.id !== cursor || (!includeHiddenAndLocked && (!current.visible || current.locked)) || ambiguous.has(cursor)) break;
      const parentId = parentByChild.get(cursor);
      if (parentId !== undefined) {
        const parent = objectAt(parentId);
        if (parent?.type !== 'group' || parent.id !== parentId || parent.layerId !== current.layerId) break;
        cursor = parent.id; continue;
      }
      const layer = layerAt(current.layerId);
      result = layer?.type === 'vector' && Boolean(vectorMembers.get(layer.id)?.has(current.id)) && selectableLayer(layer.id);
      break;
    }
    for (const item of path) objectCache.set(item, result);
    return result;
  };
}
