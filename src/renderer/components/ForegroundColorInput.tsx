import { pixelFramePaletteOverride, type AIDrawDocument, type CanvasOperation } from '@aidraw/core';
import { paletteSelectionIndex } from '../../common/palette-selection-index';
import { paletteColorWithRgb } from '../../common/palette-color';

interface ForegroundColorInputProps {
  document: AIDrawDocument;
  primaryColor: string;
  pixelIndex: number;
  animation?: { activeAssetId?: string; activeFrameId?: string };
  setColor(color: string): void;
  apply(label: string, operations: CanvasOperation[], documentId?: string, documentRevision?: number): Promise<boolean>;
}

/** Indexed paint uses the current palette slot; it has no independent RGB color. */
export function ForegroundColorInput({ document, primaryColor, pixelIndex, animation, setColor, apply }: ForegroundColorInputProps) {
  const activeAsset = document.kind === 'pixel' ? document.pixelAssets[document.activeAssetId] : undefined;
  const asset = document.kind === 'pixel' && activeAsset?.type === 'tileset' && activeAsset.spriteAssetId
    ? document.pixelAssets[activeAsset.spriteAssetId] : activeAsset;
  const frameId = asset?.type === 'sprite'
    ? animation?.activeAssetId === asset.id && asset.frameIds.includes(animation.activeFrameId ?? '')
      ? animation.activeFrameId : asset.frameIds[0]
    : undefined;
  const override = asset?.type === 'sprite' && frameId ? pixelFramePaletteOverride(asset, frameId) : undefined;
  const palette = document.kind === 'pixel' ? override ?? document.palette : undefined;
  const index = paletteSelectionIndex(pixelIndex, palette?.length ?? 0);
  const entry = palette?.[index];
  const color = document.kind === 'pixel' ? entry?.color ?? '#000000' : primaryColor;
  const change = (rgb: string) => {
    if (document.kind === 'illustration') { setColor(rgb); return; }
    if (!palette || !entry) return;
    const nextPalette = structuredClone(palette);
    nextPalette[index] = { ...entry, color: paletteColorWithRgb(entry.color, rgb, index) };
    if (nextPalette[index].color.toLowerCase() === entry.color.toLowerCase()) return;
    const operation: CanvasOperation = asset?.type === 'sprite' && frameId && override
      ? { kind: 'pixel.asset.replace', asset: { ...asset, paletteOverrides: { ...asset.paletteOverrides, [frameId]: nextPalette } }, expectedRevision: asset.revision }
      : { kind: 'pixel.palette.replace', palette: nextPalette };
    void apply('Update foreground palette color', [operation], document.id, document.revision);
  };
  return <input aria-label="Foreground color" title={document.kind === 'pixel' ? 'Change RGB; existing opacity is preserved' : undefined} type="color" value={color.slice(0, 7)} disabled={document.kind === 'pixel' && !entry} onChange={(event) => change(event.target.value)} />;
}
