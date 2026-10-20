
import { mapObjectSelectionLayer, resolveMapObjectSelection } from '../../src/common/map-object-selection';
// Unscoped legacy fixtures keep their original selections and assertions.
function runInNewContext(code: string, context: Record<string, any> = {}, options?: any): any {
  const defaults: Record<string, any> = {
    selectedMapObjectOwner: undefined,
    setSelectedMapObject: (owner: { objectId: string }) => { (context.setSelected ?? context.setSelectedEntity)?.(owner.objectId); },
    mapObjectSelectionLayer, resolveMapObjectSelection,
  };
  for (const [key, value] of Object.entries(defaults)) if (!(key in context)) context[key] = value;
  if (!('selectedMapObject' in context)) Object.defineProperty(context, 'selectedMapObject', { configurable: true,
    get: () => context.tilemap ? resolveMapObjectSelection(context.document?.id ?? '', context.tilemap, context.selectedEntityId, context.selectedMapObjectOwner) : undefined });
  return runMapSelectionOriginalContext(code, context, options);
}
import { readFileSync } from 'node:fs';
import { runInNewContext as runMapSelectionOriginalContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createPixelDocument, pixelCelForFrame, readPixel, readTileAt } from '@aidraw/core';
import { captureGridSelection, placeGridClipboard, transformGridSelection } from '../../src/common/grid-selection';
import { pixelSelectionBounds, transformPixelSelection } from '../../src/common/pixel-selection';
import { assertTileSelectionClipboardCompatible, createTileSelectionClipboard } from '../../src/common/tile-selection-clipboard';
import { planPixelSelectionPaste } from '../../src/common/pixel-selection-clipboard';
import { editableSpriteLayer } from '../../src/renderer/canvas/pixel-bitmap';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function handler(name: string, context: Record<string, unknown>): (...args: any[]) => Promise<void> {
  let expression: string | undefined;
  const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name && node.initializer) expression = node.initializer.getText(parsed); ts.forEachChild(node, visit); };
  visit(parsed); if (!expression) throw new Error('Missing production handler ' + name);
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = (${expression});`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { ...context });
}
const routes = ['transformSelection', 'deleteSelection', 'pasteLocalSelection'] as const;
function fixture(kind: 'sprite' | 'tilemap') {
  const document = createPixelDocument(kind); const asset = document.pixelAssets[document.activeAssetId];
  const sprite = asset.type === 'sprite' ? asset : undefined; const tilemap = asset.type === 'tilemap' ? asset : undefined;
  const layerId = asset.type === 'sprite' || asset.type === 'tilemap' ? asset.layerIds[0] : '';
  const selection = [{ x: 1, y: 1 }]; const grid = captureGridSelection(selection, () => 0);
  let current = true; let resolve!: (value: { acquired: boolean; reason?: string }) => void;
  const pending = new Promise<{ acquired: boolean; reason?: string }>((done) => { resolve = done; });
  const acquireHumanLock = vi.fn(() => pending); const applySelectionAction = vi.fn(async () => true); const setSelection = vi.fn(); const notify = vi.fn();
  const context = { document, sprite, tilemap, activeFrameId: sprite?.frameIds[0], selectedEntityId: layerId, selection,
    activeTileLayerEntry: tilemap ? { layer: tilemap.layers[layerId] } : undefined,
    beginSelectionAction: () => ({}), selectionActionCurrent: () => current, applySelectionAction, setSelection, notify, cursor: undefined,
    transformPixelSelection, transformGridSelection, placeGridClipboard, pixelSelectionBounds, editableSpriteLayer, celFor: pixelCelForFrame, readPixel, readTileAt,
    uniqueChanges: (points: typeof selection, index: number) => points.map((point) => ({ ...point, index })),
    localSelectionClipboard: tilemap ? createTileSelectionClipboard(document, tilemap, grid) : undefined, assertTileSelectionClipboardCompatible, planPixelSelectionPaste,
    window: { aidraw: { acquireHumanLock, releaseHumanLock: vi.fn(), readPixelSelectionClipboard: async () => ({ status: 'valid', fragment: { version: 1, kind: 'pixel-selection', sourceDocumentId: document.id, grid, palette: document.palette.map((entry) => entry.color) } }) } },
  };
  return { document, selection, context, acquireHumanLock, applySelectionAction, setSelection, notify, resolve, retire: () => { current = false; } };
}
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

describe.each(['sprite', 'tilemap'] as const)('%s selection lock refusal feedback', (kind) => {
  it.each(routes)('%s reports the known refusal while retaining artwork and selection', async (route) => {
    const f = fixture(kind); const before = structuredClone(f.document); const pending = handler(route, f.context)('move', { x: 1, y: 0 }); await flush();
    expect(f.acquireHumanLock).toHaveBeenCalledOnce(); f.resolve({ acquired: false, reason: 'Another editor owns these cells.' }); await pending;
    expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Another editor owns these cells.'), 'warning');
    expect(f.applySelectionAction).not.toHaveBeenCalled(); expect(f.setSelection).not.toHaveBeenCalled(); expect(f.document).toEqual(before); expect(f.selection).toEqual([{ x: 1, y: 1 }]);
  });

  it.each(routes)('%s leaves a retired action quiet when its delayed refusal arrives', async (route) => {
    const f = fixture(kind); const pending = handler(route, f.context)('move', { x: 1, y: 0 }); await flush(); f.retire(); f.resolve({ acquired: false, reason: 'Old refusal' }); await pending;
    expect(f.notify).not.toHaveBeenCalled(); expect(f.applySelectionAction).not.toHaveBeenCalled(); expect(f.setSelection).not.toHaveBeenCalled();
  });
});

it('provides a useful selection refusal when the service has no reason text', async () => {
  const f = fixture('sprite'); const pending = handler('transformSelection', f.context)('move', { x: 1, y: 0 }); f.resolve({ acquired: false }); await pending;
  expect(f.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('selection action was not applied'), 'warning');
});
