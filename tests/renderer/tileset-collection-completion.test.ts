import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelSprite, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasOperation, type CanvasTransaction, type PixelDocument } from '@aidraw/core';
import * as authoring from '../../src/common/image-collection-authoring';
import { planImageCollectionTileIdMove } from '../../src/common/image-collection-tile-move';
import * as sourceOpening from '../../src/renderer/image-collection-source-opening';
import * as tileMoveOpening from '../../src/renderer/image-collection-tile-move-opening';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!;
function callback(name: string, context: Record<string, any>) {
  let expression = ''; const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(panel); expect(expression).not.toBe('');
  return runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, context);
}
const routes = ['appendSource', 'replaceSource', 'removeSource', 'applyTileMove'] as const;
function fixture(route: typeof routes[number]) {
  const document = createPixelDocument('project', 'Collection completion');
  const sprites = [createPixelSprite('Stone', 8, 12), createPixelSprite('Grass', 19, 5), createPixelSprite('Arch', 6, 14), createPixelSprite('New tile', 10, 10)];
  const tileset = createPixelTileset('Sparse collection', sprites[0].id, 19, 14, 2, 1);
  tileset.spriteAssetId = undefined; tileset.rows = 0; tileset.wangSets = [];
  tileset.tiles = Object.fromEntries([0, 3, 7].map((id, index) => [id, { id, sourceX: 0, sourceY: 0, imageAssetId: sprites[index].id, probability: 1, animation: [], collisions: [], properties: {} }]));
  document.assetIds = [...sprites.map((sprite) => sprite.id), tileset.id]; document.pixelAssets = Object.fromEntries([...sprites, tileset].map((asset) => [asset.id, asset])); document.activeAssetId = tileset.id;
  let active = structuredClone(document); let inverse: CanvasTransaction | undefined;
  let resolve!: (value: boolean) => void; let reject!: (error: Error) => void;
  const listeners = new Set<() => void>(); const lifetime = { mounted: true, pending: false, choice: 0, retire: undefined as (() => void) | undefined };
  const context: Record<string, any> = {
    ...authoring, ...sourceOpening, ...tileMoveOpening, planImageCollectionTileIdMove, Error, JSON,
    document, tileset, tilesetActionLifetime: { current: lifetime }, notify: vi.fn(),
    setSelectedTileId: vi.fn(), setSelectedCollisionIds: vi.fn(), setTilesetActionPending: vi.fn(),
    useEditorStore: { getState: () => ({ snapshot: { activeDocument: active }, selectedTool: 'select' }), subscribe: (listen: () => void) => { listeners.add(listen); return () => listeners.delete(listen); } },
  };
  const apply = vi.fn<(label: string, operations: CanvasOperation[], id: string, revision: number) => Promise<boolean>>(() => new Promise<boolean>((yes, no) => { resolve = yes; reject = no; })); context.apply = apply;
  context.runTilesetAction = callback('runTilesetAction', context);
  const moveOpening = route === 'applyTileMove' ? tileMoveOpening.createImageCollectionTileMoveOpening(document, tileset, 3) : undefined;
  const opening = moveOpening ?? sourceOpening.createImageCollectionSourceOpening(document, route === 'appendSource' ? 'append' : route === 'replaceSource' ? 'replace' : 'remove', { tileset, tileId: 3 });
  const review = moveOpening ? tileMoveOpening.reviewImageCollectionTileMove(moveOpening, document, 2) : { sourceIds: [sprites[3].id] };
  const run = () => callback(route, context)(opening, review);
  const emit = () => { for (const listen of listeners) listen(); };
  const settle = (commit: boolean) => {
    if (commit) {
      const [label, operations, documentId, expectedDocumentRevision] = apply.mock.calls.at(-1)!;
      const result = applyTransaction(active, { id: createId('tx'), clientOperationId: createId('op'), documentId, expectedDocumentRevision, label, actor: HUMAN_ACTOR, createdAt: nowIso(), operations });
      active = result.document as PixelDocument; inverse = result.inverse; emit();
    }
    resolve(commit);
  };
  return { context, document, tileset, lifetime, listeners, run, apply, settle, reject: () => reject(new Error('Reply lost')), active: () => active, inverse: () => inverse!, setActive: (next: PixelDocument) => { active = next; emit(); } };
}

describe('image-collection completion selection ownership', () => {
  it.each(routes)('%s preserves a newer local choice after a confirmed canonical edit', async (route) => {
    const f = fixture(route); const attempt = f.run(); expect(f.apply).toHaveBeenCalledOnce();
    f.lifetime.choice += 2; f.settle(true); expect(await attempt).toBe(true);
    expect(f.context.setSelectedTileId).not.toHaveBeenCalled(); expect(f.context.setSelectedCollisionIds).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
  });

  it.each(routes)('%s retains refused selection, excludes overlap, then selects a confirmed edit with authored Undo', async (route) => {
    const f = fixture(route); const refused = f.run(); const overlap = f.run(); expect(f.apply).toHaveBeenCalledOnce();
    f.settle(false); expect(await refused).toBe(false); expect(await overlap).toBe(false); expect(f.context.setSelectedTileId).not.toHaveBeenCalled();
    const attempt = f.run(); f.settle(true); expect(await attempt).toBe(true);
    expect(f.context.setSelectedTileId).toHaveBeenCalledExactlyOnceWith(route === 'appendSource' ? 8 : route === 'replaceSource' ? 3 : route === 'removeSource' ? 0 : 2);
    expect(f.context.setSelectedCollisionIds).toHaveBeenCalledExactlyOnceWith([]);
    const restored = applyTransaction(f.active(), f.inverse()).document as PixelDocument; const asset = restored.pixelAssets[f.tileset.id];
    expect(asset).toEqual({ ...f.tileset, revision: asset.revision, updatedAt: asset.updatedAt });
  });

  it('retains Append across unrelated document revisions using the admitted live revision', async () => {
    const f = fixture('appendSource'); f.setActive({ ...f.document, revision: f.document.revision + 3, name: 'Renamed elsewhere' });
    const attempt = f.run(); expect(f.apply.mock.calls[0][3]).toBe(f.document.revision + 3);
    f.settle(true); expect(await attempt).toBe(true); expect(f.active().name).toBe('Renamed elsewhere'); expect(f.context.setSelectedTileId).toHaveBeenCalledWith(8);
  });

  it('retires completion after leaving and returning, and suppresses late uncertainty after unmount', async () => {
    const f = fixture('appendSource'); const attempt = f.run(); f.setActive({ ...f.document, id: 'other' }); f.setActive(f.document); f.settle(true); await attempt;
    expect(f.context.setSelectedTileId).not.toHaveBeenCalled(); expect(f.listeners.size).toBe(0);
    const next = fixture('replaceSource'); const leaving = next.run(); next.lifetime.mounted = false; next.lifetime.retire?.(); next.reject(); await leaving;
    expect(next.context.notify).not.toHaveBeenCalled(); expect(next.listeners.size).toBe(0);
  });

  it('contains an uncertain reply and permits one explicit retry without changing selection', async () => {
    const f = fixture('removeSource'); const attempt = f.run(); f.reject(); expect(await attempt).toBe(false);
    expect(f.context.notify).toHaveBeenCalledWith(expect.stringContaining('could not be confirmed'), 'warning'); expect(f.context.setSelectedTileId).not.toHaveBeenCalled();
    const retry = f.run(); f.settle(false); await retry; expect(f.apply).toHaveBeenCalledTimes(2);
  });
});
