import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SpriteSymmetrySettingsPanel } from '../../src/renderer/components/SpriteSymmetrySettingsPanel';

describe('sprite symmetry settings', () => {
  it('renders deliberate modes, bounded half-pixel axes, binding truth, and accessible controls', () => {
    const markup = renderToStaticMarkup(createElement(SpriteSymmetrySettingsPanel, {
      mode: 'both', horizontalAxis: 3.5, verticalAxis: 2, width: 8, height: 6, source: 'saved',
      onModeChange: () => undefined, onAxesChange: () => true, onClose: () => undefined,
    }));
    expect(markup).toContain('aria-label="Sprite symmetry settings"');
    expect(markup).toContain('aria-label="Sprite symmetry mode"');
    expect(markup).toContain('aria-label="Horizontal symmetry axis X"');
    expect(markup).toContain('aria-label="Vertical symmetry axis Y"');
    expect(markup).toContain('step="0.5"');
    expect(markup).toContain('None'); expect(markup).toContain('Horizontal'); expect(markup).toContain('Vertical'); expect(markup).toContain('Both');
    expect(markup).toContain('Custom axes for this 8 × 6 sprite.');
    expect(markup).toContain('Axes use pixel-center coordinates and do not change artwork; a warning reports any save failure.');
  });
});
