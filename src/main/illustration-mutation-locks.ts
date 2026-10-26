import type { CanvasOperation, Id, IllustrationDocument } from '@aidraw/core';

/** Include structural owners and moved subtrees without locking unrelated siblings. */
export function illustrationMutationTargets(document: IllustrationDocument, operations: readonly CanvasOperation[]): {
  objectIds: Set<Id>; layerIds: Set<Id>;
} {
  const objectIds = new Set<Id>(), layerIds = new Set<Id>();
  const expandedObjects = new Set<Id>(), expandedLayers = new Set<Id>();
  const objectAt = (id: Id) => Object.hasOwn(document.objects, id) ? document.objects[id] : undefined;
  const layerAt = (id: Id) => Object.hasOwn(document.layers, id) ? document.layers[id] : undefined;
  const parents = new Map<Id, Id[]>();
  for (const object of Object.values(document.objects)) {
    if (object.type !== 'group') continue;
    for (const id of object.childIds) parents.set(id, [...(parents.get(id) ?? []), object.id]);
  }
  function layerAncestors(id: Id): void {
    for (let cursor: Id | undefined = id; cursor && !layerIds.has(cursor); cursor = layerAt(cursor)?.parentId) {
      layerIds.add(cursor);
    }
  }
  function objectAncestors(id: Id): void {
    const pending = [id];
    while (pending.length) {
      const current = pending.pop()!;
      if (objectIds.has(current)) continue;
      objectIds.add(current);
      const object = objectAt(current);
      if (object) layerAncestors(object.layerId);
      pending.push(...(parents.get(current) ?? []));
    }
  }
  function objectTree(id: Id): void {
    const pending = [id];
    while (pending.length) {
      const current = pending.pop()!;
      if (expandedObjects.has(current)) continue;
      expandedObjects.add(current); objectAncestors(current);
      const object = objectAt(current);
      if (object?.type === 'group') pending.push(...object.childIds);
    }
  }
  function layerTree(id: Id): void {
    const pending = [id];
    while (pending.length) {
      const current = pending.pop()!;
      if (expandedLayers.has(current)) continue;
      expandedLayers.add(current); layerAncestors(current);
      const layer = layerAt(current);
      if (layer?.type === 'group') pending.push(...layer.childIds);
      if (layer?.type === 'vector') for (const objectId of layer.objectIds) objectTree(objectId);
    }
  }
  for (const operation of operations) {
    switch (operation.kind) {
      case 'illustration.object.add':
      case 'illustration.object.replace':
        objectTree(operation.object.id); layerAncestors(operation.object.layerId);
        if (operation.object.type === 'group') for (const id of operation.object.childIds) objectTree(id);
        if (operation.kind === 'illustration.object.add' && operation.parentGroupId) objectAncestors(operation.parentGroupId);
        break;
      case 'illustration.object.move':
        objectTree(operation.objectId); layerAncestors(operation.layerId);
        if (operation.parentGroupId) objectAncestors(operation.parentGroupId);
        break;
      case 'illustration.object.delete':
        objectTree(operation.objectId);
        break;
      case 'illustration.layer.add':
      case 'illustration.layer.replace':
        layerTree(operation.layer.id);
        if (operation.layer.parentId) layerAncestors(operation.layer.parentId);
        if (operation.layer.type === 'group') for (const id of operation.layer.childIds) layerTree(id);
        break;
      case 'illustration.layer.move':
        layerTree(operation.layerId);
        if (operation.parentId) layerAncestors(operation.parentId);
        break;
      case 'illustration.layer.delete':
        layerTree(operation.layerId);
        break;
      case 'illustration.paint.stroke':
        layerAncestors(operation.layerId);
        break;
      case 'illustration.artboard.translate':
      case 'illustration.artboard.replace':
        for (const id of Object.keys(document.layers)) layerTree(id);
        break;
    }
  }
  return { objectIds, layerIds };
}
