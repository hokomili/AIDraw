import { describe, expect, it } from 'vitest';
import { pixelSelectionActionMatches, type PixelSelectionAction } from '../../src/common/pixel-selection-action';

function fixture() {
  const captured: PixelSelectionAction = {
    context: { documentId: 'document', documentRevision: 7, activeAssetId: 'sprite', assetId: 'sprite', frameId: 'frame', entityId: 'layer', tool: 'select' },
    selection: [{ x: 1, y: 2 }, { x: 2, y: 2 }], epoch: 4,
  };
  const current = { context: { ...captured.context }, selection: captured.selection, epoch: captured.epoch };
  return { captured, current };
}

describe('pixel selection action ownership', () => {
  it('permits submission only on the captured revision, and UI completion before or after its own snapshot arrives', () => {
    const { captured, current } = fixture();
    expect(pixelSelectionActionMatches(captured, current)).toBe(true);
    expect(pixelSelectionActionMatches(captured, current, true)).toBe(true);
    current.context.documentRevision += 1;
    expect(pixelSelectionActionMatches(captured, current)).toBe(false);
    expect(pixelSelectionActionMatches(captured, current, true)).toBe(true);
    current.context.documentRevision += 1;
    expect(pixelSelectionActionMatches(captured, current, true)).toBe(false);
    current.context.documentRevision = 6;
    expect(pixelSelectionActionMatches(captured, current, true)).toBe(false);
  });

  it('preserves a newer selection even if it contains identical coordinates', () => {
    const { captured, current } = fixture();
    current.selection = captured.selection.map((point) => ({ ...point }));
    expect(pixelSelectionActionMatches(captured, current)).toBe(false);
    expect(pixelSelectionActionMatches(captured, current, true)).toBe(false);
  });

  it('refuses a delayed cut continuation after clipboard completion if the user cleared the selection', async () => {
    const { captured, current } = fixture();
    let finishCopy!: () => void;
    const copied = new Promise<void>((resolve) => { finishCopy = resolve; });
    const mayDelete = copied.then(() => pixelSelectionActionMatches(captured, current));
    current.selection = []; finishCopy();
    expect(await mayDelete).toBe(false);
  });

  it('refuses an earlier action after a new gesture or command even if the final visible target matches again', () => {
    const { captured, current } = fixture(); current.epoch += 2;
    expect(pixelSelectionActionMatches(captured, current)).toBe(false);
    expect(pixelSelectionActionMatches(captured, current, true)).toBe(false);
  });

  it.each(['documentId', 'activeAssetId', 'assetId', 'frameId', 'entityId', 'tool'] as const)('does not use post-commit revision allowance to ignore a changed %s', (field) => {
    const { captured, current } = fixture();
    current.context = { ...current.context, documentRevision: 8, [field]: 'new-target' };
    expect(pixelSelectionActionMatches(captured, current, true)).toBe(false);
  });

  it('refuses a missing current document and leaves captured coordinates intact', () => {
    const { captured, current } = fixture(); const before = structuredClone(captured);
    expect(pixelSelectionActionMatches(captured, { ...current, context: undefined })).toBe(false);
    expect(captured).toEqual(before);
  });
});
