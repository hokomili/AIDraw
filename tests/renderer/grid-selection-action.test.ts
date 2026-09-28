import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { combineGridSelection, rasterizeGridRectangle } from '../../src/common/grid-selection';
import { createGridSelectionFilter } from '../../src/common/grid-selection-filter';
import { assertPixelPreviewWork, mergePixelPreviewPoints, pixelPreviewLineLength } from '../../src/common/pixel-preview';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (...args: unknown[]) => void {
  let expression: string | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed);
    ts.forEachChild(node, visit);
  };
  visit(parsed); if (!expression) throw new Error('Missing production handler ' + name);
  const code = ts.transpileModule(`const handler = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return runInNewContext(`(() => { ${code}; return handler; })()`, { ...context, Error });
}

describe('bounded selection production callbacks (source, not native dispatch)', () => {
  it('filters a dither brush through a large selection without scanning it for each brush point', () => {
    let reads = 0;
    const selection = Array.from({ length: 10000 }, (_, x) => ({ get x() { reads += 1; return x; }, y: 1 }));
    const brush = Array.from({ length: 1000 }, (_, x) => ({ x: 9000 + x, y: 1 }));
    const setPreview = vi.fn();
    handler('updatePreview', { tool: 'dither', cursorRef: {}, selectionRef: { current: selection }, brushSize: 1, brushPoints: () => brush.map(({ x }) => ({ x: x - 9000, y: 0 })), previewRef: { current: [] }, symmetry: { mode: 'none' }, assertPixelPreviewWork, mergePixelPreviewPoints, pixelPreviewLineLength, withSymmetry: (points: unknown) => points, filterSelectedPoints: createGridSelectionFilter(), setPreview })({ x: 0, y: 0 }, { x: 9000, y: 1 });
    expect(setPreview.mock.calls[0][0]).toEqual(brush);
    expect(reads).toBeLessThanOrEqual(selection.length);
  });

  it('cancels an oversized infinite-map rectangle before publishing a preview', () => {
    const selection = [{ x: 2, y: 3 }]; const setPreview = vi.fn(); const cancelGesture = vi.fn(); const notify = vi.fn();
    handler('updatePreview', { tool: 'select', cursorRef: {}, selectionRef: { current: selection }, tilemap: { infinite: true }, rasterizeGridRectangle, setPreview, cancelGesture, notify })({ x: 0, y: 0 }, { x: 1000, y: 999 });
    expect(setPreview).not.toHaveBeenCalled(); expect(cancelGesture).toHaveBeenCalledOnce(); expect(notify).toHaveBeenCalledExactlyOnceWith('Rectangular selections are limited to one million cells. Selection was unchanged.', 'warning');
    expect(selection).toEqual([{ x: 2, y: 3 }]);
  });

  it('clips the preview to the finite logical canvas before materializing cells', () => {
    const setPreview = vi.fn(); const cancelGesture = vi.fn(); const notify = vi.fn();
    handler('updatePreview', { tool: 'select', cursorRef: {}, selectionRef: { current: [] }, tilemap: undefined, logical: { gridWidth: 2, gridHeight: 2 }, rasterizeGridRectangle, setPreview, cancelGesture, notify })({ x: -1000000, y: -1000000 }, { x: 1000000, y: 1000000 });
    expect(setPreview).toHaveBeenCalledExactlyOnceWith([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]);
    expect(cancelGesture).not.toHaveBeenCalled(); expect(notify).not.toHaveBeenCalled();
  });

  it('preserves a full current selection when adding one new cell, but accepts duplicate cells at the limit', () => {
    const selection = rasterizeGridRectangle({ x: 0, y: 0 }, { x: 999, y: 999 }); const setSelection = vi.fn(); const notify = vi.fn();
    const commit = handler('commitGridSelection', { combineGridSelection, selectionRef: { current: selection }, selectionCombination: { current: 'add' }, setSelection, notify });
    commit([{ x: 1000, y: 999 }]);
    expect(setSelection).not.toHaveBeenCalled(); expect(notify).toHaveBeenCalledExactlyOnceWith('Selections are limited to one million cells. Selection was unchanged.', 'warning');
    expect(selection).toHaveLength(1000000); expect(selection.at(-1)).toEqual({ x: 999, y: 999 });
    commit([{ x: 999, y: 999 }]); expect(setSelection).toHaveBeenCalledOnce(); expect(setSelection.mock.calls[0][0]).toHaveLength(1000000);
    expect(source.includes('else commitGridSelection(pixelRegionPoints(selected.runs))')).toBe(true);
    expect(source.includes("if (tool === 'select') { commitGridSelection(points); return; }")).toBe(true);
    expect(source.includes('commitGridSelection(selected)')).toBe(true);
  });
});
