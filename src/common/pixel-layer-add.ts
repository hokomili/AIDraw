import { HUMAN_ACTOR, createId, nowIso, pixelCelName, type PixelLayer, type PixelSprite, type PixelTilemap, type TilemapLayer } from '@aidraw/core';

/** Build the native Layers-panel replacement without mutating the current asset. */
export function addNativePixelLayer(asset: PixelSprite | PixelTilemap, kind: 'pixel' | 'tile' | 'object' | 'group'): PixelSprite | PixelTilemap {
  const next = structuredClone(asset);
  const timestamp = nowIso();
  if (next.type === "sprite") {
    const layer: PixelLayer = {
      id: createId("layer"),
      revision: 0,
      name:
        kind === "group"
          ? `Group ${next.layerIds.length + 1}`
          : `Pixels ${next.layerIds.length + 1}`,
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
    next.layers[layer.id] = layer;
    next.layerIds.push(layer.id);
    if (layer.type === "pixel")
      for (const frameId of next.frameIds) {
        const id = createId("cel");
        next.cels[id] = {
          id,
          revision: 0,
          name: pixelCelName(layer.name, next.frames[frameId].name),
          createdAt: timestamp,
          updatedAt: timestamp,
          createdBy: HUMAN_ACTOR.id,
          layerId: layer.id,
          frameId,
          chunks: {},
        };
      }
  } else {
    const mapKind = kind === "pixel" ? "tile" : kind;
    const layer: TilemapLayer = {
      id: createId("map-layer"),
      revision: 0,
      name: `${mapKind === "tile" ? "Tiles" : mapKind === "object" ? "Objects" : "Group"} ${next.layerIds.length + 1}`,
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
    next.layers[layer.id] = layer;
    next.layerIds.push(layer.id);
  }
  return next;
}
