import { NewDocumentOptionsSchema } from '@aidraw/core';
import type { NewDocumentKind, NewDocumentOptions } from '../common/contracts';

export interface NewDocumentDraft {
  kind: NewDocumentKind;
  name: string;
  width: string;
  height: string;
  backgroundMode: 'solid' | 'transparent';
  backgroundColor: string;
  orientation: 'orthogonal' | 'isometric';
  infinite: boolean;
  tileWidth: string;
  tileHeight: string;
  presetName: string;
}

function dimension(text: string, label: string, maximum: number): number {
  const value = Number(text);
  if (!text.trim() || !Number.isInteger(value) || value < 1 || value > maximum) throw new Error(`${label} must be an integer from 1 to ${maximum}.`);
  return value;
}

export function prepareNewDocumentOptions(draft: NewDocumentDraft, includeName = false): { options?: NewDocumentOptions; error?: string } {
  try {
    const options: NewDocumentOptions = { kind: draft.kind, width: dimension(draft.width, 'Width', 8192), height: dimension(draft.height, 'Height', 8192) };
    if (draft.kind === 'illustration') options.background = draft.backgroundMode === 'transparent' ? null : draft.backgroundColor;
    if (draft.kind === 'tilemap') {
      options.orientation = draft.orientation; options.infinite = draft.infinite;
      options.tileWidth = dimension(draft.tileWidth, 'Tile width', 1024); options.tileHeight = dimension(draft.tileHeight, 'Tile height', 1024);
    }
    if (includeName && draft.name.trim()) {
      if (draft.name.trim().length > 200) throw new Error('Document names are limited to 200 characters.');
      options.name = draft.name.trim();
    }
    const parsed = NewDocumentOptionsSchema.safeParse(options);
    if (!parsed.success) throw new Error('The document configuration is invalid. Check its settings.');
    return { options: parsed.data };
  } catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
}
