import type { Id, PixelSprite, PixelTilemap } from './model';
import type { CanvasOperation } from './operations';
import { CanvasOperationSchema } from './schemas';

export interface PixelLayerDeletionPlan {
  rootIds: Id[];
  removedCelIds: ReadonlySet<Id>;
  inverse: Extract<CanvasOperation, { kind: 'pixel.layer.add' }>;
  compactInverse: boolean;
}

/** Validate deletion and exact restoration without copying surviving artwork. */
export function planPixelLayerDeletion(asset: PixelSprite | PixelTilemap, layerId: Id): PixelLayerDeletionPlan {
  if (!Object.hasOwn(asset.layers, layerId)) throw new Error(`Layer ${layerId} does not exist.`);
  const layer = asset.layers[layerId];
  if (layer.childIds?.length) throw new Error('Delete only a leaf or empty group; remove its children first.');
  if ((layer.type === 'pixel' || layer.type === 'tile') && !Object.entries(asset.layers).some(([id, entry]) => id !== layerId && (entry.type === 'pixel' || entry.type === 'tile'))) throw new Error('This asset must keep at least one editable pixel or tile layer.');
  const rootIds = asset.layerIds.filter((id) => id !== layerId);
  if (!rootIds.length) throw new Error('This asset must keep at least one root layer.');
  const parent = layer.parentId && Object.hasOwn(asset.layers, layer.parentId) ? asset.layers[layer.parentId] : undefined;
  const siblings = layer.parentId ? parent?.childIds ?? [] : asset.layerIds;
  const index = siblings.indexOf(layerId);
  const removed = asset.type === 'sprite' ? Object.entries(asset.cels).filter(([, cel]) => cel.layerId === layerId) : [];
  const removedCelIds = new Set(removed.map(([id]) => id));
  if (asset.type === 'sprite' && Object.entries(asset.cels).some(([id, cel]) => !removedCelIds.has(id) && cel.linkedToCelId && removedCelIds.has(cel.linkedToCelId))) throw new Error('Surviving cels link to this layer; resolve those links before deleting it.');
  const inverse: PixelLayerDeletionPlan['inverse'] = { kind: 'pixel.layer.add', assetId: asset.id, layer: structuredClone(layer), cels: removed.map(([, cel]) => structuredClone(cel)), index, expectedRevision: asset.revision + 1 };
  const rootCount = asset.layerIds.filter((id) => id === layerId).length;
  const childReferences = Object.entries(asset.layers).flatMap(([id, entry]) => (entry.childIds ?? []).filter((childId: string) => childId === layerId).map(() => id));
  const restorableCels = asset.type !== 'sprite' || (removed.length === 0 || layer.type === 'pixel') && new Set(removed.map(([, cel]) => cel.frameId)).size === removed.length
    && removed.every(([, cel]) => asset.frameIds.includes(cel.frameId) && Object.hasOwn(asset.frames, cel.frameId));
  const exactPlacement = asset.type !== 'tilemap' || asset.layers[layerId].offsetX !== undefined && asset.layers[layerId].offsetY !== undefined;
  const compactInverse = layer.id === layerId && index >= 0 && (layer.parentId ? parent?.type === 'group' && rootCount === 0 && childReferences.length === 1 && childReferences[0] === layer.parentId : rootCount === 1 && childReferences.length === 0)
    && restorableCels && exactPlacement && removed.every(([id, cel]) => id === cel.id && id !== '__proto__') && CanvasOperationSchema.safeParse(inverse).success;
  return { rootIds, removedCelIds, inverse, compactInverse };
}
