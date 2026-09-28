import { useState } from 'react';
import { bitmapFontEquals, type BitmapFont } from '@aidraw/core';

/** Retain the observed font behind a local draft until an explicit reload or successful edit. */
export function useBitmapFontDraftSource(currentFont: BitmapFont | undefined) {
  const [saved, setSaved] = useState(() => ({ id: currentFont?.id, font: currentFont }));
  let source = saved;
  if (source.id !== currentFont?.id) {
    source = { id: currentFont?.id, font: currentFont };
    setSaved(source);
  }
  const captured = source;
  const accept = (font: BitmapFont | undefined) => {
    if (font?.id !== captured.id) return;
    setSaved((latest) => latest === captured ? { id: captured.id, font } : latest);
  };
  return {
    font: source.font,
    changed: Boolean(source.font && currentFont && !bitmapFontEquals(source.font, currentFont)),
    reload: () => accept(currentFont),
    accept,
  };
}
