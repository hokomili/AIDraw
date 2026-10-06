import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, applyTransaction, createId, createPixelDocument, createPixelTileset, nowIso, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import { createImageCollectionTileset, imageCollectionAuthoringGuardError, imageCollectionSourceDependencyGuards } from '../../src/common/image-collection-authoring';
import { useEditorStore } from '../../src/renderer/store';
import type { AIDrawDesktopAPI, WorkspaceSnapshot } from '../../src/common/contracts';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'); const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!; let expression = '';
const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'replace') expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
const snapshot = (document: PixelDocument): WorkspaceSnapshot => ({ workspaceRevision: 1, activeDocumentId: document.id, activeDocument: document, documents: [], jobs: [], canUndo: false, canRedo: false, agentHistories: [], checkpoints: [], mcp: { running: true, sessions: [] } });
function fixture(imageCollection = false) {
  const document = createPixelDocument('project');
  const tileset = imageCollection ? createImageCollectionTileset(document, 'Collection', [document.activeAssetId]) : createPixelTileset('Atlas', document.activeAssetId, 16, 16, 4, 4);
  document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id); document.activeAssetId = tileset.id;
  let live = structuredClone(document); let inverse!: CanvasTransaction;
  const request = vi.fn<AIDrawDesktopAPI['applyTransaction']>(async (transaction) => { try { const result = applyTransaction(live, transaction); live = result.document as PixelDocument; inverse = result.inverse; return { status: 'committed' }; } catch { return { status: 'conflict', message: 'Source changed' }; } });
  vi.stubGlobal('window', { aidraw: { applyTransaction: request }, setTimeout: vi.fn() }); useEditorStore.setState({ snapshot: snapshot(live) });
  const replace = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { document, tileset, imageCollection, useEditorStore, tilesetActionLifetime: { current: { mounted: true } }, apply: useEditorStore.getState().apply, notify: vi.fn(), imageCollectionAuthoringGuardError, imageCollectionSourceDependencyGuards, Error });
  return { document, tileset, request, run: () => replace({ ...tileset, tileOffset: { x: 4, y: -2 } }, 'Offset tiles'), current: () => live, inverse: () => inverse, setLive(next: PixelDocument) { live = next; useEditorStore.setState({ snapshot: snapshot(live) }); } };
}
afterEach(() => vi.unstubAllGlobals());
describe('atlas and collection source admission', () => {
  it('cannot replace an atlas in another project with cloned asset IDs', async () => {
    const f = fixture(); const other = structuredClone(f.document); other.id = 'other'; f.setLive(other); await f.run(); expect(f.request).not.toHaveBeenCalled(); expect(f.current()).toEqual(other);
  });
  it('refuses atlas planning after a document change with the same tileset revision', async () => {
    const f = fixture(); const newer = structuredClone(f.document); newer.revision++; newer.name = 'Newer'; f.setLive(newer); await f.run(); expect(f.current()).toEqual(newer);
  });
  it('retains a valid atlas replacement and authored Undo', async () => {
    const f = fixture(); await f.run(); expect(f.current().pixelAssets[f.tileset.id]).toMatchObject({ tileOffset: { x: 4, y: -2 } }); expect(f.request.mock.calls[0][0].expectedDocumentRevision).toBe(0);
    const restored = applyTransaction(f.current(), f.inverse()).document as PixelDocument; const asset = restored.pixelAssets[f.tileset.id]; expect(asset).toEqual({ ...f.tileset, revision: asset.revision, updatedAt: asset.updatedAt });
  });
  it('retains dependency-bound image-collection edits across an unrelated rename', async () => {
    const f = fixture(true); const newer = applyTransaction(f.document, { id: createId('tx'), clientOperationId: createId('op'), documentId: f.document.id, actor: HUMAN_ACTOR, createdAt: nowIso(), label: 'Rename', operations: [{ kind: 'document.rename', name: 'Newer' }] }).document as PixelDocument;
    f.setLive(newer); await f.run(); expect(f.current().name).toBe('Newer'); expect(f.current().pixelAssets[f.tileset.id]).toMatchObject({ tileOffset: { x: 4, y: -2 } }); expect(f.request.mock.calls[0][0].operations[0]).toHaveProperty('expectedSpriteDependencies');
  });
  it('still refuses changed image-collection sprite dependencies', async () => {
    const f = fixture(true); const newer = structuredClone(f.document); const source = Object.values(newer.pixelAssets).find((asset) => asset.type === 'sprite')!; source.revision++; f.setLive(newer);
    await f.run(); expect(f.request).not.toHaveBeenCalled(); expect(f.current()).toEqual(newer);
  });
});
