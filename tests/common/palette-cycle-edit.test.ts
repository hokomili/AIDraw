import { applyTransaction, createPixelDocument, HUMAN_ACTOR, nowIso, type PaletteCycle } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import { paletteCycleDraftError, planPaletteCycleEdit } from '../../src/common/palette-cycle-edit';

function fixture() {
  const document = createPixelDocument('sprite'); const original: PaletteCycle = { id: 'cycle', name: 'Loop', fromIndex: 1, toIndex: 3, direction: 'forward', stepMs: 100 };
  document.paletteCycles = [original]; const source = { original: structuredClone(original), paletteEntryIds: document.palette.map((entry) => entry.id) };
  return { document, source, draft: { ...original, name: 'Renamed' } };
}
describe('palette-cycle edit planning', () => {
  it('preserves unrelated overlapping ranges and permits color-only palette changes', () => {
    const f = fixture(); const other = { ...f.draft, id: 'other', name: 'Other' }; f.document.paletteCycles.push(other); f.document.palette[2].color = '#123456';
    const before = structuredClone(f.document); const operations = planPaletteCycleEdit(f.document, f.source, f.draft);
    expect(operations).toEqual([{ kind: 'pixel.palette-cycles.replace', cycles: [f.draft, other] }]); expect(f.document).toEqual(before);
    const result = applyTransaction(f.document, { id: 'edit', clientOperationId: 'edit', actor: HUMAN_ACTOR, label: 'Edit cycle', documentId: f.document.id, expectedDocumentRevision: f.document.revision, createdAt: nowIso(), operations });
    expect(result.document.kind === 'pixel' && result.document.paletteCycles).toEqual([f.draft, other]);
    const undone = applyTransaction(result.document, result.inverse).document;
    expect(undone.kind === 'pixel' && undone.paletteCycles).toEqual(before.paletteCycles); expect(undone.kind === 'pixel' && undone.palette).toEqual(before.palette);
  });
  it.each(['name', 'fromIndex', 'toIndex', 'direction', 'stepMs'] as const)('rejects a changed original %s', (field) => {
    const f = fixture(); Object.assign(f.document.paletteCycles[0], { [field]: field === 'name' ? 'External' : field === 'direction' ? 'reverse' : 2 }); expect(() => planPaletteCycleEdit(f.document, f.source, f.draft)).toThrow('changed');
  });
  it('refuses removed cycles, changed IDs and new-cycle collisions', () => {
    const f = fixture(); f.document.paletteCycles = []; expect(() => planPaletteCycleEdit(f.document, f.source, f.draft)).toThrow('removed');
    f.document.paletteCycles = [f.source.original]; expect(() => planPaletteCycleEdit(f.document, f.source, { ...f.draft, id: 'replacement' })).toThrow('changed');
    expect(() => planPaletteCycleEdit(f.document, { paletteEntryIds: f.source.paletteEntryIds }, f.draft)).toThrow('changed');
  });
  it('refuses palette slot reorder/removal despite matching cycle values', () => {
    const f = fixture(); [f.document.palette[1], f.document.palette[2]] = [f.document.palette[2], f.document.palette[1]]; expect(() => planPaletteCycleEdit(f.document, f.source, f.draft)).toThrow('Palette slots changed');
    f.document.palette.pop(); expect(() => planPaletteCycleEdit(f.document, f.source, f.draft)).toThrow('Palette slots changed');
  });
  it('normalizes a name and avoids an unchanged history entry', () => {
    const f = fixture(); expect(planPaletteCycleEdit(f.document, f.source, { ...f.source.original, name: ' Loop ' })).toEqual([]);
  });
  it('accepts the full canonical name limit and rejects an overlong name', () => {
    const f = fixture(); expect(paletteCycleDraftError({ ...f.draft, name: 'x'.repeat(200) }, f.document.palette.length)).toBeUndefined(); expect(paletteCycleDraftError({ ...f.draft, name: 'x'.repeat(201) }, f.document.palette.length)).toBeTruthy();
  });
  it.each([{ fromIndex: 1.5 }, { toIndex: Number.NaN }, { stepMs: 16.5 }, { stepMs: 15 }, { name: ' ' }])('rejects invalid draft %j before planning', (change) => {
    const f = fixture(); const draft = { ...f.draft, ...change }; expect(paletteCycleDraftError(draft, f.document.palette.length)).toBeTruthy(); expect(() => planPaletteCycleEdit(f.document, f.source, draft)).toThrow();
  });
});
