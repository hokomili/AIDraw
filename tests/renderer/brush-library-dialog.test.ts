import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BUILT_IN_RASTER_BRUSH_PRESETS, createIllustrationDocument } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { BrushLibraryDialog } from '../../src/renderer/components/BrushLibraryDialog';

describe('custom brush library dialog', () => {
  it('states the bounded document-owned contract and defaults to non-destructive copies', () => {
    const document = createIllustrationDocument('Brush target');
    document.brushPresets = [{ ...structuredClone(BUILT_IN_RASTER_BRUSH_PRESETS.watercolor), id: 'custom-wash', name: 'Custom wash' }];
    const markup = renderToStaticMarkup(createElement(BrushLibraryDialog, { document, onApply: async () => true, onClose: () => undefined }));
    expect(markup).toContain('Custom brush library JSON');
    expect(markup).toContain('Parsing and preview do not change the document.');
    expect(markup).toContain('1 custom brush preset');
    expect(markup).toContain('Copy current JSON');
    expect(markup).toContain('Built-ins, strokes, tip images, folders/tags, and application-wide libraries are not included.');
    expect(markup).toContain('Existing strokes keep their embedded recipes when this library is replaced.');
    expect(markup).toContain('1 MiB · 256 custom presets · exact validated dab recipes');
    expect(markup).toContain('checked=""');
    expect(markup).toContain('Add copies');
    expect(markup).toContain('Replace library');
    expect(markup).toContain('Preview import');
  });
});
