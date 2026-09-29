import { HUMAN_ACTOR, createId, generatedEntityName, nowIso, type CanvasOperation, type IllustrationDocument, type IllustrationObject } from '@aidraw/core';

/** Copy one outliner subtree beside its source, preserving local geometry and mask ownership. */
export function planIllustrationObjectDuplicate(document: IllustrationDocument, objectId: string): { operations: CanvasOperation[]; objectId: string } {
  const source = Object.hasOwn(document.objects, objectId) ? document.objects[objectId] : undefined;
  if (!source) throw new Error('The object to duplicate no longer exists.');
  const layer = document.layers[source.layerId];
  if (!layer || layer.type !== 'vector' || !layer.objectIds.includes(source.id)) throw new Error('The object must belong to a vector layer.');
  const originals = new Map<string, IllustrationObject>();
  const collect = (id: string) => {
    if (originals.has(id)) return;
    const object = Object.hasOwn(document.objects, id) ? document.objects[id] : undefined;
    if (!object || object.layerId !== layer.id) throw new Error('The group contains a missing object or an object in another layer.');
    if (originals.size === 256) throw new Error('Duplicate is limited to 256 objects; choose a smaller group.');
    originals.set(id, object);
    if (object.type === 'group') object.childIds.forEach(collect);
  };
  collect(source.id);
  const ids = new Map([...originals.keys()].map((id) => [id, createId('object')]));
  const parent = Object.values(document.objects).find((object) => object.type === 'group' && object.childIds.includes(source.id));
  const timestamp = nowIso(); const operations: CanvasOperation[] = [];
  const visiting = new Set<string>(); const added = new Set<string>();
  const append = (id: string) => {
    if (added.has(id)) return;
    if (visiting.has(id)) throw new Error('The copied group contains a cyclic object or mask dependency.');
    visiting.add(id);
    const original = originals.get(id)!;
    if (original.type === 'group') original.childIds.forEach(append);
    if (original.maskObjectId && originals.has(original.maskObjectId)) append(original.maskObjectId);
    const object = structuredClone(original);
    object.id = ids.get(id)!; object.revision = 0; object.createdAt = timestamp; object.updatedAt = timestamp; object.createdBy = HUMAN_ACTOR.id;
    if (id === source.id) object.name = generatedEntityName(object.name, { suffix: ' copy' });
    if (object.type === 'group') object.childIds = object.childIds.map((childId) => ids.get(childId)!);
    if (object.maskObjectId) object.maskObjectId = ids.get(object.maskObjectId) ?? object.maskObjectId;
    operations.push({
      kind: 'illustration.object.add', object, index: layer.objectIds.indexOf(source.id) + 1 + operations.length,
      ...(id === source.id && parent?.type === 'group' ? { parentGroupId: parent.id, groupIndex: parent.childIds.indexOf(source.id) + 1 } : {}),
    });
    visiting.delete(id); added.add(id);
  };
  append(source.id);
  return { operations, objectId: ids.get(source.id)! };
}
