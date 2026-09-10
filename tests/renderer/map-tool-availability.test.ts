import { createIllustrationDocument, createPixelDocument } from '@aidraw/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToolRail } from '../../src/renderer/App';
import { isMapCanvasTool } from '../../src/renderer/map-tool-availability';

const spriteOnly = ['fill', 'replace', 'wand', 'dither', 'lighten', 'darken', 'text', 'eyedropper'];
const spriteLabels = ['Fill', 'Replace color', 'Magic wand', 'Ordered dither', 'Lighten', 'Darken', 'Bitmap text', 'Palette picker'];

function button(markup: string, label: string): string {
  const result = markup.match(/<button\b[^>]*>/gu)?.find((entry) => entry.includes(`aria-label="${label}"`));
  if (!result) throw new Error(`Missing ${label} tool`);
  return result;
}

describe('tilemap tool availability', () => {
  it.each(spriteOnly)('refuses the sprite-only %s tool at map canvas admission', (tool) => {
    expect(isMapCanvasTool(tool)).toBe(false);
  });

  it('retains supported map navigation, selection, geometry and tile authoring', () => {
    for (const tool of ['select', 'lasso', 'hand', 'zoom', 'pencil', 'eraser', 'line', 'rectangle', 'ellipse', 'stamp', 'terrain', 'tile-object']) {
      expect(isMapCanvasTool(tool)).toBe(true);
    }
    expect(isMapCanvasTool('unrecognized')).toBe(false);
  });

  it('renders sprite tools disabled on maps with an explanation and no advertised shortcut', () => {
    const map = createPixelDocument('tilemap', 'Map controls');
    const markup = renderToStaticMarkup(createElement(ToolRail, { document: map }));
    for (const label of spriteLabels) {
      const control = button(markup, label);
      expect(control).toContain('disabled=""');
      expect(control).toContain('sprite only');
      expect(control).toContain('aria-description="Available when editing a sprite."');
      expect(control).toContain('tabindex="-1"');
      expect(control).not.toContain('aria-keyshortcuts');
    }
    for (const label of ['Pixel-perfect pencil', 'Eraser', 'Wang terrain', 'Tile object', 'Select', 'Lasso']) {
      expect(button(markup, label)).not.toContain('disabled');
    }
    expect((markup.match(/tabindex="0"/gu) ?? []).length).toBe(1);
  });

  it('retains sprite and illustration controls and shortcuts', () => {
    const sprite = renderToStaticMarkup(createElement(ToolRail, { document: createPixelDocument('sprite', 'Sprite controls') }));
    for (const label of spriteLabels) {
      expect(button(sprite, label)).not.toContain('disabled');
      expect(button(sprite, label)).toContain('aria-keyshortcuts');
    }
    const illustration = renderToStaticMarkup(createElement(ToolRail, { document: createIllustrationDocument('Illustration controls') }));
    for (const label of ['Eyedropper', 'Text', 'Gradient']) expect(button(illustration, label)).not.toContain('disabled');
  });
});
