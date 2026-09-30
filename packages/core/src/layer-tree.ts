export interface LayerTreeEntry {
  id: string;
  type: string;
  parentId?: string;
  childIds?: string[];
}

export function layerTreeDescendants(entries: Record<string, LayerTreeEntry>, id: string): Set<string> {
  const result = new Set<string>();
  const pending = [...(Object.hasOwn(entries, id) ? entries[id].childIds ?? [] : [])].reverse();
  while (pending.length) {
    const current = pending.pop()!;
    if (result.has(current)) continue;
    result.add(current);
    if (Object.hasOwn(entries, current)) {
      const children = entries[current].childIds ?? [];
      for (let index = children.length - 1; index >= 0; index--) pending.push(children[index]);
    }
  }
  return result;
}

export interface LayerTreeMovePlan {
  id: string;
  parentId?: string;
  rootIds: string[];
  children: Map<string, string[]>;
}

/** Plan only ordered membership; artwork and other layer fields are never copied. */
export function planLayerTreeMove(entries: Record<string, LayerTreeEntry>, rootIds: readonly string[], id: string, parentId?: string, index?: number): LayerTreeMovePlan {
  if (!Object.hasOwn(entries, id)) throw new Error(`Layer ${id} does not exist.`);
  if (parentId) {
    if (!Object.hasOwn(entries, parentId) || entries[parentId].type !== 'group') throw new Error(`Layer ${parentId} is not a group.`);
    if (parentId === id || layerTreeDescendants(entries, id).has(parentId)) throw new Error('A layer cannot move into itself or one of its descendants.');
  }
  const roots = rootIds.filter((entryId) => entryId !== id);
  const children = new Map(Object.entries(entries).filter(([, entry]) => entry.childIds !== undefined).map(([entryId, entry]) => [entryId, entry.childIds!.filter((entryId) => entryId !== id)]));
  const siblings = parentId ? children.get(parentId) ?? [] : roots;
  const insertion = Math.max(0, Math.min(index ?? siblings.length, siblings.length));
  siblings.splice(insertion, 0, id);
  if (parentId) children.set(parentId, siblings);
  return { id, parentId, rootIds: roots, children };
}

export function applyLayerTreeMove(entries: Record<string, LayerTreeEntry>, plan: LayerTreeMovePlan): void {
  entries[plan.id].parentId = plan.parentId;
  for (const [id, children] of plan.children) entries[id].childIds = children;
}
