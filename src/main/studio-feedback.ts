import type { AIDrawDocument, CanvasOperation, PixelDocument, PixelTilemap } from '@aidraw/core';
import { objectWorldBounds, type WorldBounds } from '../common/selection-transform';
import { isometricCellRect } from '../common/isometric-projection';
import { composedVisibleTilemapLayers } from '../common/tilemap-layer-composition';
import type { ObservationRequest } from './capture-observation';

export type PreviewMode = 'none' | 'after' | 'compare';
type Target = {
  documentId: string; revision: number; assetId?: string; frameId?: string; layerId?: string;
};
export interface EditDetails {
  target?: Target;
  affected?: WorldBounds & { unit: 'tiles' | 'pixels'; approximate?: boolean };
  references?: Record<string, unknown>;
}

function union(a: WorldBounds | undefined, b: WorldBounds): WorldBounds {
  if (!a) return b;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

function pixelDetails(doc: PixelDocument, assetId: string, layerId: string, frameId: string | undefined,
  bounds: WorldBounds): EditDetails {
  const asset = doc.pixelAssets[assetId];
  if (!asset || asset.type === 'tileset') return {};
  const layer = asset.layers[layerId];
  if (!layer) return {};
  const target = { documentId: doc.id, revision: doc.revision, assetId, layerId, frameId };
  const revisions = { assetRevision: asset.revision, layerRevision: layer.revision };
  if (asset.type === 'tilemap') {
    return { target, affected: { ...bounds, unit: 'tiles' }, references: { ...revisions, tilesetIds: asset.tilesetIds.slice(0, 16) } };
  }
  const cel = Object.values(asset.cels).find(c => c.layerId === layerId && c.frameId === frameId);
  if (!cel) return {};
  return { target, affected: { ...bounds, unit: 'pixels' }, references: {
    ...revisions, frameRevision: asset.frames[cel.frameId].revision, celId: cel.id, celRevision: cel.revision,
  } };
}

// Read the committed operations, including a cancelled playback's visible prefix.
// Never infer the region of a duplicate from a second caller's payload.
export function describeEdit(doc: AIDrawDocument, operations: CanvasOperation[], creation: boolean): EditDetails {
  if (doc.kind === 'illustration') {
    const objects = [];
    let bounds: WorldBounds | undefined;
    for (const op of operations) {
      if (op.kind !== 'illustration.object.add') return {};
      const object = doc.objects[op.object.id];
      if (!object) return {};
      objects.push(object);
      bounds = union(bounds, objectWorldBounds(object));
    }
    if (!bounds || !Object.values(bounds).every(Number.isFinite)) return {};
    const layerId = objects[0].layerId;
    const sameLayer = objects.every(object => object.layerId === layerId);
    return {
      target: sameLayer ? { documentId: doc.id, revision: doc.revision, layerId } : undefined,
      affected: { ...bounds, unit: 'pixels', approximate: true },
      references: {
        layerRevision: sameLayer ? doc.layers[layerId].revision : undefined,
        objectCount: objects.length, objects: objects.slice(0, 16).map(({ id, revision }) => ({ id, revision })),
      },
    };
  }
  if (creation) {
    const asset = doc.pixelAssets[doc.activeAssetId];
    if (!asset || asset.type === 'tileset') return {};
    return pixelDetails(doc, asset.id, asset.layerIds[0], asset.type === 'sprite' ? asset.frameIds[0] : undefined,
      { x: 0, y: 0, width: asset.width, height: asset.height });
  }

  let bounds: WorldBounds | undefined;
  let focus: { assetId: string; layerId: string; frameId?: string } | undefined;
  for (const op of operations) {
    let entry: typeof focus;
    if (op.kind === 'pixel.cel.region' || op.kind === 'pixel.cel.set') {
      const sprite = doc.pixelAssets[op.spriteId];
      const cel = sprite?.type === 'sprite' && sprite.cels[op.celId];
      if (!cel) return {};
      entry = { assetId: sprite.id, layerId: cel.layerId, frameId: cel.frameId };
    } else if (op.kind === 'pixel.tilemap.region' || op.kind === 'pixel.tilemap.set') {
      entry = { assetId: op.mapId, layerId: op.layerId };
    } else return {};
    if (focus && (entry.assetId !== focus.assetId || entry.layerId !== focus.layerId || entry.frameId !== focus.frameId)) return {};
    focus = entry;
    const rows = 'runs' in op ? op.runs : op.changes;
    for (const row of rows) bounds = union(bounds, { x: row.x, y: row.y, width: 'length' in row && typeof row.length === 'number' ? row.length : 1, height: 1 });
  }
  return focus && bounds ? pixelDetails(doc, focus.assetId, focus.layerId, focus.frameId, bounds) : {};
}

function projectedRegion(map: PixelTilemap, layerId: string, bounds: WorldBounds): WorldBounds {
  const { tileWidth, tileHeight } = map;
  const layer = composedVisibleTilemapLayers(map, layerId).find(entry => entry.layer.id === layerId);
  const left = layer?.offsetX ?? 0, top = layer?.offsetY ?? 0;
  if (map.orientation === 'orthogonal') return {
    x: left + bounds.x * tileWidth, y: top + bounds.y * tileHeight,
    width: bounds.width * tileWidth, height: bounds.height * tileHeight,
  };
  let rect: WorldBounds | undefined;
  for (const x of [bounds.x, bounds.x + bounds.width - 1]) {
    for (const y of [bounds.y, bounds.y + bounds.height - 1]) {
      rect = union(rect, isometricCellRect(x, y, map.height, tileWidth, tileHeight));
    }
  }
  return { ...rect!, x: rect!.x + left, y: rect!.y + top };
}

// Keep a margin around a stroke. Use the same projected crop for both images.
export function previewRequest(doc: AIDrawDocument, details: EditDetails, creation: boolean): ObservationRequest | undefined {
  const { target, affected } = details;
  const request: ObservationRequest = { scale: 1, background: 'document' };
  if (doc.kind !== 'pixel') return request;
  const asset = doc.pixelAssets[target?.assetId ?? doc.activeAssetId];
  if (!asset || asset.type === 'tileset') return request;
  request.assetId = asset.id;
  request.frameId = target?.frameId;
  const map = asset.type === 'tilemap' ? asset : undefined;
  const isometricSize = (asset.width + asset.height) / 2;
  let width = map ? Math.ceil((map.orientation === 'isometric' ? isometricSize : map.width) * map.tileWidth) : asset.width;
  let height = map ? Math.ceil((map.orientation === 'isometric' ? isometricSize : map.height) * map.tileHeight) : asset.height;
  if (!creation && affected && target?.layerId) {
    const rect = map ? projectedRegion(map, target.layerId, affected) : affected;
    if (rect.x >= width || rect.y >= height || rect.x + rect.width <= 0 || rect.y + rect.height <= 0) return undefined;
    const pad = map ? Math.max(map.tileWidth, map.tileHeight) : 4;
    const x = Math.max(0, Math.floor(rect.x - pad)), y = Math.max(0, Math.floor(rect.y - pad));
    width = Math.min(width, Math.ceil(rect.x + rect.width + pad)) - x;
    height = Math.min(height, Math.ceil(rect.y + rect.height + pad)) - y;
    request.region = { x, y, width, height };
  }
  request.scale = Math.max(1, Math.min(16, Math.floor(256 / Math.max(width, height))));
  return request;
}
