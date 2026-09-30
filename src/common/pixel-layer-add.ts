import { HUMAN_ACTOR, createId, nowIso, pixelCelName, type CanvasOperation, type PixelCel, type PixelLayer, type PixelSprite, type PixelTilemap, type TilemapLayer } from '@aidraw/core';

/** Plan the new records only; existing artwork is never copied into the request. */
export function planNativePixelLayerAddition(asset: PixelSprite | PixelTilemap, kind: 'pixel' | 'tile' | 'object' | 'group'): Extract<CanvasOperation, { kind: 'pixel.layer.add' }> {
  const timestamp = nowIso();
  if (asset.type === "sprite") {
    const layer: PixelLayer = {
      id: createId("layer"),
      revision: 0,
      name:
        kind === "group"
          ? `Group ${asset.layerIds.length + 1}`
          : `Pixels ${asset.layerIds.length + 1}`,
      createdAt: timestamp,
      updatedAt: timestamp,
      createdBy: HUMAN_ACTOR.id,
      type: kind === "group" ? "group" : "pixel",
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: "normal",
      ...(kind === "group" ? { childIds: [] } : {}),
    };
    const cels: PixelCel[] = [];
    if (layer.type === "pixel")
      for (const frameId of asset.frameIds) {
        const id = createId("cel");
        cels.push({
          id,
          revision: 0,
          name: pixelCelName(layer.name, asset.frames[frameId].name),
          createdAt: timestamp,
          updatedAt: timestamp,
          createdBy: HUMAN_ACTOR.id,
          layerId: layer.id,
          frameId,
          chunks: {},
        });
      }
    return { kind: 'pixel.layer.add', assetId: asset.id, layer, cels, expectedRevision: asset.revision };
  } else {
    const mapKind = kind === "pixel" ? "tile" : kind;
    const layer: TilemapLayer = {
      id: createId("map-layer"),
      revision: 0,
      name: `${mapKind === "tile" ? "Tiles" : mapKind === "object" ? "Objects" : "Group"} ${asset.layerIds.length + 1}`,
      createdAt: timestamp,
      updatedAt: timestamp,
      createdBy: HUMAN_ACTOR.id,
      type: mapKind,
      visible: true,
      locked: false,
      opacity: 1,
      ...(mapKind === "tile" ? { chunks: {} } : mapKind === "object" ? { objects: [] } : { childIds: [] }),
      offsetX: 0,
      offsetY: 0,
      parallaxX: 1,
      parallaxY: 1,
    };
    return { kind: 'pixel.layer.add', assetId: asset.id, layer, cels: [], expectedRevision: asset.revision };
  }
}

/** Retain the existing whole-asset helper for callers that require a replacement. */
export function addNativePixelLayer(asset: PixelSprite | PixelTilemap, kind: 'pixel' | 'tile' | 'object' | 'group'): PixelSprite | PixelTilemap {
  const addition = planNativePixelLayerAddition(asset, kind); const next = structuredClone(asset);
  Object.defineProperty(next.layers, addition.layer.id, { value: addition.layer, enumerable: true, writable: true, configurable: true }); next.layerIds.push(addition.layer.id);
  if (next.type === 'sprite') for (const cel of addition.cels) next.cels[cel.id] = cel;
  return next;
}
