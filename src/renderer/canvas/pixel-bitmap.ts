import {
  pixelFramePaletteOverride,
  createPixelCelReader,
  decodePixelChunk,
  pixelCelForFrame,
  type PixelCel,
  type PixelDocument,
  type PixelSprite,
} from '@aidraw/core';
import { drawPixelSpriteRegion, pixelSpriteRegionPlan, type PixelSpriteRegion } from '../../common/pixel-sprite-render';
import { isWritableSpriteLayer } from '../../common/sprite-layer-access';

export function recordValues<T>(value: unknown): T[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.values(value as Record<string, unknown>).filter((entry) => Boolean(entry) && typeof entry === 'object') as T[];
}

export function visibleSpriteLayers(sprite: PixelSprite): Array<{ layer: PixelSprite['layers'][string]; opacity: number }> {
  const result: Array<{ layer: PixelSprite['layers'][string]; opacity: number }> = [];
  const visit = (id: string, opacity = 1) => {
    const layer = sprite.layers?.[id];
    if (!layer?.visible) return;
    const combined = opacity * layer.opacity;
    if (layer.type === 'group') for (const childId of layer.childIds ?? []) visit(childId, combined);
    else result.push({ layer, opacity: combined });
  };
  for (const id of sprite.layerIds ?? []) visit(id);
  return result;
}

export function editableSpriteLayer(sprite: PixelSprite, selectedLayerId?: string): PixelSprite['layers'][string] | undefined {
  const selected = selectedLayerId ? sprite.layers[selectedLayerId] : undefined;
  if (selected) return isWritableSpriteLayer(sprite, selected.id) ? selected : undefined;
  const pending = [...sprite.layerIds];
  const visited = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const layer = sprite.layers[id];
    if (!layer?.visible || layer.locked) continue;
    if (layer.type === 'group') pending.push(...(layer.childIds ?? []));
    else if (isWritableSpriteLayer(sprite, layer.id)) return layer;
  }
  return undefined;
}

export function safeDecodePixelChunk(value: unknown): Uint8Array | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const chunk = value as PixelCel['chunks'][string];
  if (![chunk.x, chunk.y, chunk.width, chunk.height].every(Number.isFinite) || chunk.width !== 32 || chunk.height !== 32 || typeof chunk.data !== 'string') return undefined;
  try {
    const decoded = decodePixelChunk(chunk);
    return decoded.length === chunk.width * chunk.height ? decoded : undefined;
  } catch {
    return undefined;
  }
}

export function drawSpriteRegion(
  context: CanvasRenderingContext2D,
  sprite: PixelSprite,
  frameId: string,
  palette: PixelDocument['palette'],
  source: { x: number; y: number; width: number; height: number },
): void {
  drawPixelSpriteRegion(context, sprite, frameId, palette, source, { invalidChunk: 'skip' });
}

export function drawSpriteThumbnail(
  context: CanvasRenderingContext2D,
  sprite: PixelSprite,
  frameId: string,
  palette: PixelDocument['palette'],
  outputWidth: number,
  outputHeight: number,
): void {
  drawSpriteRegionThumbnail(context, sprite, frameId, palette, { x: 0, y: 0, width: sprite.width, height: sprite.height }, outputWidth, outputHeight);
}

export function drawSpriteRegionThumbnail(
  context: CanvasRenderingContext2D,
  sprite: PixelSprite,
  frameId: string,
  palette: PixelDocument['palette'],
  source: { x: number; y: number; width: number; height: number },
  outputWidth: number,
  outputHeight: number,
): void {
  if (!Number.isInteger(outputWidth) || outputWidth < 1 || !Number.isInteger(outputHeight) || outputHeight < 1) throw new Error('Sprite thumbnail dimensions must be positive integers.');
  if (![source.x, source.y, source.width, source.height].every(Number.isInteger) || source.width < 1 || source.height < 1) throw new Error('Sprite thumbnail source rectangles must use positive integer geometry.');
  context.save();
  context.clearRect(0, 0, outputWidth, outputHeight);
  context.imageSmoothingEnabled = false;
  const colors = pixelFramePaletteOverride(sprite, frameId) ?? palette;
  for (const { layer, opacity } of visibleSpriteLayers(sprite)) {
    if (layer.type !== 'pixel') continue;
    const cel = pixelCelForFrame(sprite, layer.id, frameId);
    if (!cel) continue;
    const read = createPixelCelReader(cel);
    context.globalAlpha = opacity;
    context.globalCompositeOperation = layer.blendMode === 'normal' ? 'source-over' : layer.blendMode;
    for (let y = 0; y < outputHeight; y += 1) {
      const sourceY = source.y + Math.min(source.height - 1, Math.floor(y * source.height / outputHeight));
      if (sourceY < 0 || sourceY >= sprite.height) continue;
      for (let x = 0; x < outputWidth; x += 1) {
        const sourceX = source.x + Math.min(source.width - 1, Math.floor(x * source.width / outputWidth));
        if (sourceX < 0 || sourceX >= sprite.width) continue;
        const index = read(sourceX, sourceY);
        if (!index) continue;
        context.fillStyle = colors[index]?.color ?? '#ff00ff';
        context.fillRect(x, y, 1, 1);
      }
    }
  }
  context.restore();
}

export interface SpriteRegionBitmap {
  canvas: HTMLCanvasElement;
  sample: PixelSpriteRegion;
}

export function spriteRegionBitmap(sprite: PixelSprite, frameId: string, palette: PixelDocument['palette'], source: PixelSpriteRegion): SpriteRegionBitmap {
  const plan = pixelSpriteRegionPlan(sprite, source);
  const canvas = window.document.createElement('canvas');
  canvas.width = plan.render.width;
  canvas.height = plan.render.height;
  const context = canvas.getContext('2d')!;
  if (!plan.empty) drawSpriteRegion(context, sprite, frameId, palette, plan.render);
  return { canvas, sample: plan.sample };
}
