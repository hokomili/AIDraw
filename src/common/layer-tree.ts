import { applyLayerTreeMove, planLayerTreeMove, type LayerTreeEntry } from '@aidraw/core';
export { layerTreeDescendants, type LayerTreeEntry } from '@aidraw/core';

export function flattenLayerTree<T extends LayerTreeEntry>(entries: Record<string, T>, rootIds: string[], collapsed = new Set<string>()): Array<{ entry: T; depth: number }> {
  const result: Array<{ entry: T; depth: number }> = []; const visited = new Set<string>();
  const hide = (id: string) => { if (visited.has(id)) return; visited.add(id); for (const childId of entries[id]?.childIds ?? []) hide(childId); };
  const visit = (id: string, depth: number) => { const entry = entries[id]; if (!entry || visited.has(id)) return; visited.add(id); result.push({ entry, depth }); if (entry.type === 'group') { if (collapsed.has(id)) for (const childId of entry.childIds ?? []) hide(childId); else for (const childId of [...(entry.childIds ?? [])].reverse()) visit(childId, depth + 1); } };
  for (const id of [...rootIds].reverse()) visit(id, 0);
  for (const entry of Object.values(entries)) if (!visited.has(entry.id)) visit(entry.id, 0);
  return result;
}

/** Storage runs bottom-to-top, so a visual upward step has direction +1. */
export function layerSiblingMoveIndex<T extends LayerTreeEntry>(entries: Record<string, T>, rootIds: readonly string[], id: string, direction: -1 | 1): number | undefined {
  const entry = entries[id];
  if (!entry) return undefined;
  const parent = entry.parentId ? entries[entry.parentId] : undefined;
  if (entry.parentId && parent?.type !== 'group') return undefined;
  const siblings = parent ? parent.childIds ?? [] : rootIds;
  const index = siblings.indexOf(id);
  const next = index + direction;
  return index < 0 || next < 0 || next >= siblings.length ? undefined : next;
}

export function moveLayerTreeEntry<T extends LayerTreeEntry>(entries: Record<string, T>, rootIds: string[], id: string, parentId?: string, index?: number): { entries: Record<string, T>; rootIds: string[] } {
  const plan = planLayerTreeMove(entries, rootIds, id, parentId, index);
  const next = structuredClone(entries); applyLayerTreeMove(next, plan);
  return { entries: next, rootIds: plan.rootIds };
}
