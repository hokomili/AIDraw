import { calculateSpriteSheetLayout, validateSpriteSheetSliceOptions, type SpriteSheetLayout, type SpriteSheetSliceOptions } from '../common/sprite-sheet';

const numberLabels = {
  frameWidth: 'Frame width', frameHeight: 'Frame height', marginX: 'Horizontal margin', marginY: 'Vertical margin',
  spacingX: 'Horizontal spacing', spacingY: 'Vertical spacing', frameCount: 'Frame count', durationMs: 'Frame duration',
} as const;
export type SpriteSheetNumberKey = keyof typeof numberLabels;
export type SpriteSheetNumberDrafts = Partial<Record<SpriteSheetNumberKey, string>>;

export function prepareSpriteSheetDraft(width: number, height: number, source: SpriteSheetSliceOptions, drafts: SpriteSheetNumberDrafts): { options?: SpriteSheetSliceOptions; layout?: SpriteSheetLayout; error?: string } {
  try {
    const next = { ...source };
    for (const key of Object.keys(numberLabels) as SpriteSheetNumberKey[]) {
      const text = drafts[key];
      if (text === undefined) continue;
      if (key === 'frameCount' && !text.trim()) { next.frameCount = undefined; continue; }
      if (!text.trim()) throw new Error(`${numberLabels[key]} is required.`);
      next[key] = Number(text);
    }
    const options = validateSpriteSheetSliceOptions(next);
    return { options, layout: calculateSpriteSheetLayout(width, height, options) };
  } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
}
