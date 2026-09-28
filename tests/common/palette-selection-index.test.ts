import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyTransaction, createPixelDocument, HUMAN_ACTOR, nowIso, readPixel } from '@aidraw/core';
import { paletteSelectionIndex } from '../../src/common/palette-selection-index';

describe('palette paint-index resolution', () => {
  it.each([0, 1, 15])('retains valid explicit palette index %s', (index) => { expect(paletteSelectionIndex(index, 16)).toBe(index); });
  it.each([16, 300, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('uses the first paint slot for unavailable index %s', (index) => { expect(paletteSelectionIndex(index, 16)).toBe(1); });
  it('uses transparency for a one-entry palette and never invents a second entry', () => { expect(paletteSelectionIndex(300, 1)).toBe(0); expect(paletteSelectionIndex(300, 0)).toBe(0); });
  it('admits an exact indexed stroke after switching from a high atlas selection and preserves Undo', () => {
    const document = createPixelDocument('sprite'); const sprite = document.pixelAssets[document.activeAssetId]; if (sprite.type !== 'sprite') throw new Error('Expected sprite'); const cel = Object.values(sprite.cels)[0];
    const storedIndex = 300; const result = applyTransaction(document, { id: 'paint', clientOperationId: 'paint', documentId: document.id, actor: HUMAN_ACTOR, label: 'Paint', createdAt: nowIso(), operations: [{ kind: 'pixel.cel.set', spriteId: sprite.id, celId: cel.id, changes: [{ x: 1, y: 1, index: paletteSelectionIndex(storedIndex, document.palette.length) }], expectedRevision: cel.revision }] });
    if (result.document.kind !== 'pixel') throw new Error('Expected pixel'); const changed = result.document.pixelAssets[sprite.id]; if (changed.type !== 'sprite') throw new Error('Expected sprite');
    expect(readPixel(changed.cels[cel.id], 1, 1)).toBe(1); const restored = applyTransaction(result.document, result.inverse).document;
    if (restored.kind !== 'pixel') throw new Error('Expected pixel'); const restoredSprite = restored.pixelAssets[sprite.id]; if (restoredSprite.type !== 'sprite') throw new Error('Expected sprite'); expect(readPixel(restoredSprite.cels[cel.id], 1, 1)).toBe(0); expect(storedIndex).toBe(300);
  });
  it('shares paint resolution while keeping atlas tile lookup on the retained raw choice', () => {
    const canvas = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8'); const app = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
    expect(canvas).toContain('const pixelIndex = paletteSelectionIndex(storedPixelIndex, document.palette.length)'); expect(canvas).toContain('const selectedTileId = Math.max(1, storedPixelIndex) - 1'); expect(app).toContain('const index = paletteSelectionIndex(storedIndex, document.palette.length)');
  });
});
