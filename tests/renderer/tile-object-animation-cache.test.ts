import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, createPixelSprite, createPixelTileset, type PixelDocument, type PixelTileset } from '@aidraw/core';
import { describe, expect, it } from 'vitest';
import * as tileAnimation from '../../src/common/tile-animation';

const source = readFileSync(new URL('../../src/renderer/canvas/PixelCanvas.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('PixelCanvas.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declarations = new Map<string, string>(); let resolver = '';
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && node.initializer && ['animatedLocalIds', 'animatedLocalId'].includes(node.name.getText(parsed))) declarations.set(node.name.getText(parsed), node.initializer.getText(parsed));
  if (!resolver && ts.isVariableStatement(node) && node.declarationList.declarations.some((entry) => entry.name.getText(parsed) === 'renderedSource') && ts.isBlock(node.parent)) {
    const next = node.parent.statements[node.parent.statements.indexOf(node) + 1];
    if (next && ts.isTryStatement(next)) resolver = next.getText(parsed);
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
if (!resolver || declarations.size !== 2) throw Error('Missing actual tile-object source/cache declarations');
const compile = (text: string) => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function draw(document: PixelDocument, time: number) {
  const context: Record<string, any> = { ...tileAnimation, document, tileAnimationTimeMs: time };
  context.animatedLocalIds = runInNewContext(compile(declarations.get('animatedLocalIds')!), context);
  context.animatedLocalId = runInNewContext(compile('(' + declarations.get('animatedLocalId') + ')'), context);
  return runInNewContext(compile(`(resolved: unknown) => { let renderedSource; ${resolver} return renderedSource; }`), context) as (resolved: { tileset: PixelTileset; localId: number }) => ReturnType<typeof tileAnimation.resolveRenderedTilesetTileSource> | undefined;
}
function atlas() {
  const document = createPixelDocument('project', 'Cached objects'), sprite = createPixelSprite('Atlas', 32, 32), tileset = createPixelTileset('Atlas', sprite.id, 4, 4, 8, 8);
  document.pixelAssets[sprite.id] = sprite; document.pixelAssets[tileset.id] = tileset;
  return { document, sprite, tileset };
}

describe('tile-object redraw animation sampling', () => {
  it.each([1, 2])('samples only %d unique authored tile animations across 512 objects', (uniqueTiles) => {
    const f = atlas(); let reads = 0;
    for (let slot = 0; slot < uniqueTiles; slot++) f.tileset.tiles[slot] = { id: slot, sourceX: slot % 8 * 4, sourceY: Math.floor(slot / 8) * 4, probability: 1, collisions: [], properties: {}, animation: Array.from({ length: 64 }, (_, index) => ({ tileId: slot ? 63 - index : index, get durationMs() { reads++; return 20; } })) };
    const resolve = draw(f.document, 20);
    for (let object = 0; object < 512; object++) {
      const slot = object % uniqueTiles, localId = slot ? 62 : 1, result = resolve({ tileset: f.tileset, localId: slot });
      expect(result).toEqual({ localId, sprite: f.sprite, rect: { x: localId % 8 * 4, y: Math.floor(localId / 8) * 4, width: 4, height: 4 } });
    }
    expect(reads, JSON.stringify({ objects: 512, uniqueTiles, reads })).toBeLessThanOrEqual(uniqueTiles * 64 * 4);
  });

  it('starts a fresh sampling cache on the next redraw', () => {
    const f = atlas(); f.tileset.tiles[0] = { id: 0, sourceX: 0, sourceY: 0, probability: 1, collisions: [], properties: {}, animation: [{ tileId: 0, durationMs: 20 }, { tileId: 1, durationMs: 20 }, { tileId: 2, durationMs: 20 }] };
    expect(draw(f.document, 20)({ tileset: f.tileset, localId: 0 })).toEqual({ localId: 1, sprite: f.sprite, rect: { x: 4, y: 0, width: 4, height: 4 } });
    expect(draw(f.document, 40)({ tileset: f.tileset, localId: 0 })).toEqual({ localId: 2, sprite: f.sprite, rect: { x: 8, y: 0, width: 4, height: 4 } });
  });

  it('keeps sparse collection frame sources and native dimensions exact', () => {
    const f = atlas(), wide = createPixelSprite('Wide', 19, 5), narrow = createPixelSprite('Narrow', 7, 13);
    f.document.pixelAssets[wide.id] = wide; f.document.pixelAssets[narrow.id] = narrow;
    f.tileset.spriteAssetId = undefined; f.tileset.columns = 2; f.tileset.rows = 0;
    f.tileset.tiles = {
      0: { id: 0, sourceX: 0, sourceY: 0, imageAssetId: narrow.id, probability: 1, collisions: [], properties: {}, animation: [{ tileId: 0, durationMs: 40 }, { tileId: 3, durationMs: 60 }] },
      3: { id: 3, sourceX: 0, sourceY: 0, imageAssetId: wide.id, probability: 1, collisions: [], properties: {}, animation: [] },
    };
    const resolve = draw(f.document, 40);
    for (let object = 0; object < 3; object++) expect(resolve({ tileset: f.tileset, localId: 0 })).toEqual({ localId: 3, sprite: wide, rect: { x: 0, y: 0, width: 19, height: 5 } });
  });

  it('keeps different tilesets with the same local ID independent', () => {
    const a = atlas(), b = atlas(); a.document.pixelAssets[b.sprite.id] = b.sprite; a.document.pixelAssets[b.tileset.id] = b.tileset;
    for (const [f, duration] of [[a, 20], [b, 40]] as const) f.tileset.tiles[0] = { id: 0, sourceX: 0, sourceY: 0, probability: 1, collisions: [], properties: {}, animation: [{ tileId: 0, durationMs: duration }, { tileId: 1, durationMs: duration }] };
    const resolve = draw(a.document, 20);
    expect(resolve({ tileset: a.tileset, localId: 0 })).toEqual({ localId: 1, sprite: a.sprite, rect: { x: 4, y: 0, width: 4, height: 4 } });
    expect(resolve({ tileset: b.tileset, localId: 0 })).toEqual({ localId: 0, sprite: b.sprite, rect: { x: 0, y: 0, width: 4, height: 4 } });
  });

  it('preserves fallback when the sampled collection frame has no sprite', () => {
    const f = atlas(); f.tileset.spriteAssetId = undefined; f.tileset.columns = 1; f.tileset.rows = 0;
    f.tileset.tiles = { 0: { id: 0, sourceX: 0, sourceY: 0, imageAssetId: 'missing', probability: 1, collisions: [], properties: {}, animation: [{ tileId: 0, durationMs: 20 }] } };
    expect(draw(f.document, 0)({ tileset: f.tileset, localId: 0 })).toBeUndefined();
  });
});
