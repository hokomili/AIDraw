import type { PaletteCycle } from '@aidraw/core';
import { paletteCycleDraftError } from '../common/palette-cycle-edit';

export type PaletteCycleDraft = Omit<PaletteCycle, 'fromIndex' | 'toIndex' | 'stepMs'> & {
  fromIndex: string;
  toIndex: string;
  stepMs: string;
};

export function createPaletteCycleDraft(cycle: PaletteCycle): PaletteCycleDraft {
  return { ...cycle, fromIndex: String(cycle.fromIndex), toIndex: String(cycle.toIndex), stepMs: String(cycle.stepMs) };
}

export function reviewPaletteCycleDraft(draft: PaletteCycleDraft, paletteLength: number): { cycle: PaletteCycle; error?: never } | { cycle?: never; error: string } {
  const number = (text: string) => text.trim() ? Number(text) : NaN;
  const cycle = { ...draft, fromIndex: number(draft.fromIndex), toIndex: number(draft.toIndex), stepMs: number(draft.stepMs) };
  const error = paletteCycleDraftError(cycle, paletteLength);
  return error ? { error } : { cycle };
}
