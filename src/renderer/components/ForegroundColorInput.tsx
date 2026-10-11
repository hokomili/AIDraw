import { pixelFramePaletteOverride, type AIDrawDocument, type CanvasOperation } from '@aidraw/core';
import type { ChangeEvent, InputHTMLAttributes, RefObject } from 'react';
import { paletteSelectionIndex } from '../../common/palette-selection-index';
import { paletteColorWithRgb } from '../../common/palette-color';

interface ForegroundColorInputProps {
  document: AIDrawDocument;
  primaryColor: string;
  pixelIndex: number;
  animation?: { activeAssetId?: string; activeFrameId?: string };
  inputRef?: RefObject<HTMLInputElement | null>;
  focusHandlers?: Pick<InputHTMLAttributes<HTMLInputElement>, 'onFocus' | 'onBlur'>;
  setColor(color: string): void;
  apply(label: string, operations: CanvasOperation[], documentId?: string, documentRevision?: number): Promise<boolean>;
}

/** Indexed paint uses the current palette slot; it has no independent RGB color. */
export function ForegroundColorInput({ document, primaryColor, pixelIndex, animation, inputRef, focusHandlers, setColor, apply }: ForegroundColorInputProps) {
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
  const change = (source: HTMLInputElement, event: ChangeEvent<HTMLInputElement>) => {
    if (!source?.isConnected || (inputRef && inputRef.current !== source)) return;
    const rgb = event.target.value;
    if (document.kind === 'illustration') { setColor(rgb); return; }
    if (!palette || !entry) return;
    const nextPalette = structuredClone(palette);
    nextPalette[index] = { ...entry, color: paletteColorWithRgb(entry.color, rgb, index) };
    if (nextPalette[index].color.toLowerCase() === entry.color.toLowerCase()) return;
    const operation: CanvasOperation = asset?.type === 'sprite' && frameId && override
      ? { kind: 'pixel.frame.palette.replace', spriteId: asset.id, frameId, paletteOverride: nextPalette, expectedRevision: asset.revision }
      : { kind: 'pixel.palette.replace', palette: nextPalette };
    void apply('Update foreground palette color', [operation], document.id, document.revision);
  };
  const colorOwner = document.kind === 'pixel'
    ? JSON.stringify([document.id, override ? ['frame-palette', asset?.id, frameId] : ['document-palette'], entry?.id, index])
    : 'illustration-foreground';
  return <input key={colorOwner} ref={inputRef} {...focusHandlers} aria-label="Foreground color" title={document.kind === 'pixel' ? 'Change RGB; existing opacity is preserved' : undefined} type="color" value={color.slice(0, 7)} disabled={document.kind === 'pixel' && !entry} onChange={(event) => change(event.currentTarget, event)} />;
}
