export interface ExposurePosition { frame: number; layer: number }

/** Navigate the complete sprite; pagination must not introduce keyboard dead ends. */
export function exposureNavigationTarget(
  key: string, current: ExposurePosition, frameCount: number, layerCount: number, wholeGrid = false,
): ExposurePosition | undefined {
  if (frameCount <= 0 || layerCount <= 0) return undefined;
  const frame = Math.max(0, Math.min(frameCount - 1, current.frame));
  const layer = Math.max(0, Math.min(layerCount - 1, current.layer));
  if (wholeGrid) {
    if (key === 'Home') return { frame: 0, layer: 0 };
    if (key === 'End') return { frame: frameCount - 1, layer: layerCount - 1 };
    return undefined;
  }
  if (key === 'ArrowLeft') return { frame: Math.max(0, frame - 1), layer };
  if (key === 'ArrowRight') return { frame: Math.min(frameCount - 1, frame + 1), layer };
  if (key === 'ArrowUp') return { frame, layer: Math.max(0, layer - 1) };
  if (key === 'ArrowDown') return { frame, layer: Math.min(layerCount - 1, layer + 1) };
  if (key === 'Home') return { frame: 0, layer };
  if (key === 'End') return { frame: frameCount - 1, layer };
  return undefined;
}
