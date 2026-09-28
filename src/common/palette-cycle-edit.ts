import type { CanvasOperation, PaletteCycle, PixelDocument } from '@aidraw/core';

export interface PaletteCycleEditSource {
  original?: PaletteCycle;
  paletteEntryIds: string[];
}

export function paletteCycleDraftError(draft: PaletteCycle, paletteLength: number): string | undefined {
  if (!draft.name.trim() || draft.name.trim().length > 200) return 'Enter a cycle name of 1–200 characters.';
  if (!Number.isInteger(draft.fromIndex) || !Number.isInteger(draft.toIndex) || draft.fromIndex < 1 || draft.toIndex < draft.fromIndex || draft.toIndex >= paletteLength) return 'Choose an ordered whole-index range inside the non-transparent palette.';
  if (!Number.isInteger(draft.stepMs) || draft.stepMs < 16 || draft.stepMs > 60_000) return 'Use a whole-number step time from 16 to 60,000 ms.';
  return undefined;
}

function sameCycle(left: PaletteCycle, right: PaletteCycle): boolean {
  return left.id === right.id && left.name === right.name && left.fromIndex === right.fromIndex && left.toIndex === right.toIndex && left.direction === right.direction && left.stepMs === right.stepMs;
}

/** Preserve the observed cycle and index identities while retaining unrelated live cycles. */
export function planPaletteCycleEdit(document: PixelDocument, source: PaletteCycleEditSource, draft: PaletteCycle): CanvasOperation[] {
  const error = paletteCycleDraftError(draft, document.palette.length);
  if (error) throw new Error(error);
  if (source.paletteEntryIds.length !== document.palette.length || source.paletteEntryIds.some((id, index) => document.palette[index].id !== id)) throw new Error('Palette slots changed. Reopen the cycle editor to review its range.');
  const current = document.paletteCycles.find((cycle) => cycle.id === draft.id);
  if (source.original ? !current || !sameCycle(current, source.original) || draft.id !== source.original.id : current) throw new Error('This cycle changed or was removed. Reopen it before saving.');
  const next = { ...draft, name: draft.name.trim() };
  if (current && sameCycle(current, next)) return [];
  return [{ kind: 'pixel.palette-cycles.replace', cycles: current ? document.paletteCycles.map((cycle) => cycle.id === next.id ? next : cycle) : [...document.paletteCycles, next] }];
}
