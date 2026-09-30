import type { PixelCel, PixelLayer, PixelSprite } from './model';
import type { PixelCelContentChange } from './operations';
import { CelInputSchema, PixelCelContentsInputSchema } from './schemas';
import { assertPixelCelsUsePalette } from './palette';
import { assertAcyclicReferences } from './reference-graph';

/** Require complete writable ownership without changing the cel's frame/layer membership. */
function requireWritableCel(sprite: PixelSprite, celId: string): PixelCel {
  const cel = Object.hasOwn(sprite.cels, celId) ? sprite.cels[celId] : undefined;
  if (!cel || cel.id !== celId) throw new Error(`Cel ${celId} does not exist or has an aliased ID.`);
  if (!Object.hasOwn(sprite.frames, cel.frameId) || sprite.frames[cel.frameId].id !== cel.frameId || !sprite.frameIds.includes(cel.frameId)) throw new Error(`Cel ${celId} has no owned frame.`);
  const selectedLayer = Object.hasOwn(sprite.layers, cel.layerId) ? sprite.layers[cel.layerId] : undefined;
  if (!selectedLayer || selectedLayer.id !== cel.layerId || selectedLayer.type !== 'pixel') throw new Error(`Cel ${celId} has no owned pixel layer.`);
  let layer: PixelLayer = selectedLayer;
  const visited = new Set<string>();
  while (true) {
    if (visited.has(layer.id)) throw new Error(`Cel ${celId} has cyclic group ancestry.`);
    visited.add(layer.id);
    if (!layer.visible || layer.locked) throw new Error(`Show and unlock layer “${layer.name}” and its parent groups before changing cel content.`);
    if (!layer.parentId) { if (!sprite.layerIds.includes(layer.id)) throw new Error(`Cel ${celId} belongs to a detached layer.`); return cel; }
    const parent: PixelLayer | undefined = Object.hasOwn(sprite.layers, layer.parentId) ? sprite.layers[layer.parentId] : undefined;
    if (!parent || parent.id !== layer.parentId || parent.type !== 'group' || !parent.childIds?.includes(layer.id)) throw new Error(`Cel ${celId} has invalid parent ownership.`);
    layer = parent;
  }
}

export function pixelCelContent(cel: PixelCel): PixelCelContentChange {
  return { celId: cel.id, chunks: structuredClone(cel.chunks), ...(cel.linkedToCelId !== undefined ? { linkedToCelId: cel.linkedToCelId } : {}) };
}

/** Preflight every replacement and the resulting complete link graph before mutation. */
export function preparePixelCelContents(sprite: PixelSprite, changes: readonly PixelCelContentChange[], paletteLength: number) {
  const states = PixelCelContentsInputSchema.parse(changes); const candidateCels = { ...sprite.cels }; const previous: PixelCelContentChange[] = []; const replacements: PixelCel[] = [];
  for (const state of states) {
    const cel = requireWritableCel(sprite, state.celId); CelInputSchema.parse(cel); previous.push(pixelCelContent(cel));
    const replacement = { ...cel, chunks: structuredClone(state.chunks) };
    if (state.linkedToCelId === undefined) delete replacement.linkedToCelId; else replacement.linkedToCelId = state.linkedToCelId;
    Object.defineProperty(candidateCels, cel.id, { value: replacement, enumerable: true, writable: true, configurable: true }); replacements.push(replacement);
  }
  for (const [id, cel] of Object.entries(candidateCels)) {
    if (cel.id !== id) throw new Error(`Cel ${id} has an aliased ID.`);
    if (cel.linkedToCelId && !Object.hasOwn(candidateCels, cel.linkedToCelId)) throw new Error(`Cel ${id} references missing linked cel ${cel.linkedToCelId}.`);
  }
  assertAcyclicReferences(candidateCels, cel => cel.linkedToCelId ? [cel.linkedToCelId] : [], 'Cel content replacement creates a cyclic link graph.');
  assertPixelCelsUsePalette(replacements, paletteLength, 'Cel content replacement');
  return { previous, replacements };
}
