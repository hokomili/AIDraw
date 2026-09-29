import type { IllustrationDocument } from '@aidraw/core';

/** Remove mask owners before their selected mask targets; the transaction owns other guards. */
export function illustrationObjectDeletionOrder(document: IllustrationDocument, objectIds: readonly string[], limit = 256): string[] {
  const ids = new Set(objectIds);
  if (ids.size > limit) throw new Error(`This delete action is limited to ${limit} objects; choose a smaller selection.`);
  const dependents = new Map<string, string[]>();
  for (const id of ids) {
    const object = Object.hasOwn(document.objects, id) ? document.objects[id] : undefined;
    if (!object) throw new Error('An object to delete no longer exists.');
    if (object.maskObjectId && ids.has(object.maskObjectId)) {
      const owners = dependents.get(object.maskObjectId) ?? [];
      owners.push(id); dependents.set(object.maskObjectId, owners);
    }
  }
  const result: string[] = []; const visiting = new Set<string>(); const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error('The selected objects contain a cyclic mask dependency.');
    visiting.add(id);
    dependents.get(id)?.forEach(visit);
    result.push(id); visiting.delete(id); visited.add(id);
  };
  ids.forEach(visit);
  return result;
}
