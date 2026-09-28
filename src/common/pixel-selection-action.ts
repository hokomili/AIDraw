import { pixelGestureContextMatches, type PixelGestureContext } from './pixel-gesture';

export interface PixelSelectionAction {
  context: PixelGestureContext;
  selection: readonly { x: number; y: number }[];
  epoch: number;
}

/** After dispatch, preserve a newer UI choice even if the old transaction committed. */
export function pixelSelectionActionMatches(
  captured: PixelSelectionAction,
  current: { context?: PixelGestureContext; selection: PixelSelectionAction['selection']; epoch: number },
  committed = false,
): boolean {
  if (captured.epoch !== current.epoch || captured.selection !== current.selection || !current.context) return false;
  const revision = current.context.documentRevision;
  if (committed && revision !== captured.context.documentRevision && revision !== captured.context.documentRevision + 1) return false;
  return pixelGestureContextMatches(captured.context, committed ? { ...current.context, documentRevision: captured.context.documentRevision } : current.context);
}
