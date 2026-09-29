import type { CanvasOperation, IllustrationDocument } from '@aidraw/core';

/** Plan displayed sibling moves once per document, retaining parent and local geometry. */
export function planIllustrationObjectSiblingMoves(document: IllustrationDocument) {
  const result = new Map<string, { up?: CanvasOperation; down?: CanvasOperation }>();
  const groups = Object.values(document.objects).filter((entry) => entry.type === 'group');
  const childIds = new Set(groups.flatMap((entry) => entry.childIds));
  const positions = new Map<string, Map<string, number>>();
  for (const layer of Object.values(document.layers)) if (layer.type === 'vector') positions.set(layer.id, new Map(layer.objectIds.map((id, index) => [id, index])));
  const append = (siblings: string[], layerId: string, parentGroupId?: string) => {
    const indices = positions.get(layerId); if (!indices) return;
    siblings.forEach((objectId, current) => {
      const object = Object.hasOwn(document.objects, objectId) ? document.objects[objectId] : undefined;
      if (!object || object.layerId !== layerId || !indices.has(objectId)) return;
      const move = (target: number): CanvasOperation | undefined => {
        if (target < 0 || target >= siblings.length) return;
        return {
          kind: 'illustration.object.move', objectId, layerId,
          index: indices.get(parentGroupId ? objectId : siblings[target]),
          ...(parentGroupId ? { parentGroupId, groupIndex: target } : {}),
          expectedRevision: object.revision,
        };
      };
      result.set(objectId, { up: move(current - 1), down: move(current + 1) });
    });
  };
  for (const layer of Object.values(document.layers)) if (layer.type === 'vector') append([...layer.objectIds].reverse().filter((id) => !childIds.has(id)), layer.id);
  for (const group of groups) append(group.childIds, group.layerId, group.id);
  return result;
}
