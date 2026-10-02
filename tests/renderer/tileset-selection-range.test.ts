import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument, type PixelTileset } from '@aidraw/core';
import { imageCollectionTileIds, replaceImageCollectionTileMetadata } from '../../src/common/image-collection-authoring';
import { planTilesetReslice } from '../../src/common/tileset-reslice';
import { tilesetTileMetadataReplacementOperation } from '../../src/common/tileset-tile-metadata-replacement';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!;
function evaluate(name: string, context: Record<string, any>) {
  let expression = ''; const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed);
    if (name === 'previewSelection' && ts.isJsxSelfClosingElement(node) && node.tagName.getText(parsed) === 'TilesetSliceEditor') {
      const attribute = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'selectedTileId');
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer)) expression = attribute.initializer.expression!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }; visit(panel); expect(expression).not.toBe('');
  return runInNewContext(`(() => { ${ts.transpileModule(`const value = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return value; })()`, context);
}
function selected(tileset: PixelTileset, selectedTileId: number) {
  const context: Record<string, any> = { tileset, selectedTileId, imageCollection: !tileset.spriteAssetId, imageCollectionTileIds, structuredClone, replaceImageCollectionTileMetadata };
  for (const name of ['collectionTileIds', 'tileCount', 'effectiveSelectedTileId', 'selectedTile']) context[name] = evaluate(name, context);
  return context;
}

describe('tileset selection after slice changes', () => {
  it('uses one valid fallback tile for metadata and re-slice preview after the grid shrinks, retaining authored Undo', async () => {
    const document = createPixelDocument('project'); const atlas = createPixelTileset('Atlas', document.activeAssetId, 16, 16, 4, 4);
    const smaller = planTilesetReslice(atlas, { width: 64, height: 64 }, { tileWidth: 32, tileHeight: 32, margin: 0, spacing: 0 }, 'source-position').tileset;
    const context = selected(smaller, 15); expect(context.effectiveSelectedTileId).toBe(3); expect(context.selectedTile).toMatchObject({ id: 3, sourceX: 32, sourceY: 32 }); expect(evaluate('previewSelection', context)).toBe(3);
    document.pixelAssets[smaller.id] = smaller; document.assetIds.push(smaller.id); document.activeAssetId = smaller.id;
    let live = document; let updated!: PixelDocument; let inverse!: CanvasTransaction;
    context.document = document; context.tilesetActionLifetime = { current: { mounted: true, pending: false, choice: 0 } };
    context.useEditorStore = { getState: () => ({ snapshot: { activeDocument: live }, selectedTool: 'select' }), subscribe: () => () => {} };
    context.setTilesetActionPending = vi.fn(); context.notify = vi.fn(); context.tilesetTileMetadataReplacementOperation = tilesetTileMetadataReplacementOperation;
    context.runTilesetAction = evaluate('runTilesetAction', context);
    context.apply = (label: string, operations: CanvasOperation[], documentId: string, expectedDocumentRevision: number) => {
      expect(documentId).toBe(document.id); expect(expectedDocumentRevision).toBe(document.revision);
      const result = applyTransaction(document, { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, documentId, expectedDocumentRevision, createdAt: nowIso(), label, operations });
      live = updated = result.document as PixelDocument; inverse = result.inverse; return Promise.resolve(true);
    };
    await evaluate('updateTile', context)({ probability: 0.25 }, 'Set fallback probability'); const asset = updated.pixelAssets[smaller.id]; if (asset.type !== 'tileset') throw new Error('Expected tileset');
    expect(asset.tiles[3].probability).toBe(0.25); expect(asset.tiles[15]).toBeUndefined();
    expect(context.tilesetActionLifetime.current.pending).toBe(false); expect(context.notify).not.toHaveBeenCalled();
    const restored = (applyTransaction(updated, inverse).document as PixelDocument).pixelAssets[smaller.id]; expect(restored).toEqual({ ...smaller, revision: restored.revision, updatedAt: restored.updatedAt });
  });

  it('preserves the retained local choice when it becomes valid again, including IDs beyond the chooser page', () => {
    const tileset = createPixelTileset('Atlas', 'source', 8, 8, 32, 32);
    expect(selected({ ...tileset, columns: 2, rows: 2 }, 300).effectiveSelectedTileId).toBe(3);
    const restored = selected(tileset, 300); expect(restored.effectiveSelectedTileId).toBe(300); expect(restored.selectedTile).toMatchObject({ id: 300, sourceX: 96, sourceY: 72 }); expect(restored.selectedTileId).toBe(300);
  });

  it('keeps sparse image-collection IDs and their exact metadata source unchanged', () => {
    const tileset = createPixelTileset('Sparse', 'source', 8, 8, 2, 1); tileset.spriteAssetId = undefined; tileset.rows = 0;
    tileset.tiles = Object.fromEntries([3, 9].map((id) => [id, { id, sourceX: 0, sourceY: 0, imageAssetId: `source-${id}`, probability: 1, animation: [], collisions: [], properties: {} }]));
    expect(selected(tileset, 9).selectedTile).toEqual(tileset.tiles[9]); expect(selected(tileset, 8).selectedTile).toEqual(tileset.tiles[3]);
  });
});
