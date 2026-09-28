import { NewDocumentOptionsSchema } from '@aidraw/core';
import type { DocumentPreset, NewDocumentKind, NewDocumentOptions } from '../common/contracts';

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


export function newDocumentPresetDraft(draft: NewDocumentDraft, preset: Pick<DocumentPreset, 'kind' | 'options'>, defaults: { width: number; height: number }): NewDocumentDraft | undefined {
  if (preset.kind !== draft.kind || preset.options.kind !== draft.kind) return undefined;
  const options = preset.options;
  const next = { ...draft, width: String(options.width ?? defaults.width), height: String(options.height ?? defaults.height) };
  if (draft.kind === 'illustration') {
    next.backgroundMode = options.background === null ? 'transparent' : 'solid';
    if (typeof options.background === 'string') next.backgroundColor = options.background;
  }
  if (draft.kind === 'tilemap') {
    next.orientation = options.orientation ?? 'orthogonal'; next.infinite = options.infinite ?? false;
    next.tileWidth = String(options.tileWidth ?? 16); next.tileHeight = String(options.tileHeight ?? 16);
  }
  return next;
}

export function newDocumentConfigurationsMatch(left: NewDocumentOptions | undefined, right: NewDocumentOptions | undefined): boolean {
  if (!left || !right) return false;
  return (['kind', 'width', 'height', 'background', 'orientation', 'infinite', 'tileWidth', 'tileHeight'] as const).every((key) => {
    const a = left[key]; const b = right[key];
    return key === 'background' && typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b;
  });
}
