import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { applyTransaction, createId, createPixelDocument, createPixelTileset, HUMAN_ACTOR, nowIso, type CanvasTransaction, type PixelDocument, type PixelTileset, type WangSet } from '@aidraw/core';
import { upsertWangSet, upsertWangColor } from '../../src/common/wang-authoring';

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
const terrain = (id: string, colors: number[]): WangSet => ({ id, name: id, type: 'mixed', colors: colors.map((color) => ({ id: color, name: `Color ${color}`, color: '#559955', tileId: 0, probability: 1 })), tiles: [] });
function fixture(sets: WangSet[]) {
  const document = createPixelDocument('project'); const tileset = createPixelTileset('Terrain atlas', document.activeAssetId, 16, 16, 4, 4);
  tileset.wangSets = sets; document.pixelAssets[tileset.id] = tileset; document.assetIds.push(tileset.id); document.activeAssetId = tileset.id;
  let live = document; let inverse!: CanvasTransaction;
  const replaceWang = vi.fn((next: PixelTileset, label: string, confirmed?: () => void) => {
    const result = applyTransaction(live, { id: createId('tx'), clientOperationId: createId('op'), actor: HUMAN_ACTOR, documentId: document.id, expectedDocumentRevision: document.revision, createdAt: nowIso(), label, operations: [{ kind: 'pixel.asset.replace', asset: next, expectedRevision: tileset.revision }] });
    live = result.document as PixelDocument; inverse = result.inverse; confirmed?.(); return Promise.resolve(true);
  });
  const notify = vi.fn(); const context = { tilesetActionLifetime: { current: { pending: false } }, document, tileset, activeWangSet: sets[0], effectiveSelectedTileId: 0, createId, upsertWangSet, upsertWangColor, replaceWang, notify, setSelectedWangSetId: vi.fn() };
  Object.assign(context, { updateWangSet: callback('updateWangSet', context) });
  return { tileset, replaceWang, notify, run: (name: string, ...args: unknown[]) => callback(name, context)(...args), current: () => live.pixelAssets[tileset.id] as PixelTileset, restored: () => (applyTransaction(live, inverse).document as PixelDocument).pixelAssets[tileset.id] };
}

describe('Wang color IDs are local to each terrain set', () => {
  it.each([255, 1023])('can add terrain after %i existing sets with one valid local color and Undo', (count) => {
    const f = fixture(Array.from({ length: count }, (_, index) => terrain(`Terrain ${index + 1}`, [1])));
    expect(() => f.run('addTerrain')).not.toThrow(); const added = f.current().wangSets.at(-1)!;
    expect(f.current().wangSets).toHaveLength(count + 1); expect(added.colors.map((entry) => entry.id)).toEqual([1]); expect(added.tiles[0].wangId).toEqual(Array(8).fill(1));
    expect(f.current().wangSets.slice(0, count)).toEqual(f.tileset.wangSets); expect(f.restored()).toMatchObject({ wangSets: f.tileset.wangSets });
  });

  it.each([{ ids: [255] }, { ids: [1, 3, 255] }])('reuses the first available color ID in sparse set $ids', ({ ids }) => {
    const f = fixture([terrain('Sparse colors', ids)]); expect(() => f.run('addWangColor')).not.toThrow();
    const colors = f.current().wangSets[0].colors; expect(colors.at(-1)!.id).toBe(ids.includes(1) ? 2 : 1); expect(colors.slice(0, -1)).toEqual(f.tileset.wangSets[0].colors);
    expect(f.restored()).toMatchObject({ wangSets: f.tileset.wangSets });
  });

  it('refuses a full color range without throwing or touching canonical terrain', () => {
    const f = fixture([terrain('Full colors', Array.from({ length: 255 }, (_, index) => index + 1))]);
    expect(() => f.run('addWangColor')).not.toThrow(); expect(f.replaceWang).not.toHaveBeenCalled(); expect(f.current()).toEqual(f.tileset);
    expect(f.notify).toHaveBeenCalledWith(expect.stringContaining('255 colors'), 'warning');
  });
});

describe('Wang field confirmation', () => {
  it('returns canonical confirmation through both field callbacks and preserves authored Undo', async () => {
    const f = fixture([terrain('Grass', [7])]);
    expect(await f.run('updateWangColor', 0, { probability: 0.25 }, 'Change Wang probability')).toBe(true);
    expect(f.current().wangSets[0].colors[0].probability).toBe(0.25);
    expect(f.restored()).toMatchObject({ wangSets: f.tileset.wangSets });
  });

  it('returns a refused field edit without claiming confirmation', async () => {
    const tileset = createPixelTileset('Terrain', 'source', 16, 16, 1, 1); tileset.wangSets = [terrain('Grass', [7])];
    const context = { tileset, activeWangSet: tileset.wangSets[0], upsertWangSet, replaceWang: vi.fn(async () => false) };
    Object.assign(context, { updateWangSet: callback('updateWangSet', context) });
    expect(await callback('updateWangColor', context)(0, { probability: 0.25 }, 'Change Wang probability')).toBe(false);
    expect(tileset.wangSets[0].colors[0].probability).toBe(1);
  });
});
