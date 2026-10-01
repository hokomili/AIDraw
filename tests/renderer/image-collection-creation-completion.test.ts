import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createPixelDocument, createPixelSprite } from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';
import { createImageCollectionTileset } from '../../src/common/image-collection-authoring';
import { createImageCollectionSourceOpening, imageCollectionSourceOpeningGuardError } from '../../src/renderer/image-collection-source-opening';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'AssetsPanel')!;
function fixture() {
  const document = createPixelDocument('project'), sourceSprite = createPixelSprite('Collection source', 8, 12);
  document.pixelAssets[sourceSprite.id] = sourceSprite; document.assetIds.push(sourceSprite.id);
  const opening = createImageCollectionSourceOpening(document, 'create'); let active = document;
  let reject!: (error: Error) => void; const work = new Promise<boolean>((_, fail) => { reject = fail; });
  const apply = vi.fn(() => work), notify = vi.fn(), linkLifetime = { current: { mounted: true } };
  let expression = ''; const visit = (node: ts.Node) => { if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'createCollection') expression = node.initializer!.getText(parsed); ts.forEachChild(node, visit); }; visit(panel); expect(expression).not.toBe('');
  const action = runInNewContext(`(() => { ${ts.transpileModule(`const action = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return action; })()`, { Error, document, useEditorStore: { getState: () => ({ snapshot: { activeDocument: active } }) }, notify, apply, linkLifetime, imageCollectionSourceOpeningGuardError, createImageCollectionTileset });
  return { document, opening, sourceSprite, apply, notify, linkLifetime, run: () => action(opening, { name: '  Dialogue tiles  ', sourceIds: [sourceSprite.id] }), reject, setActive: (next: typeof document) => { active = next; } };
}
describe('image-collection creation failure ownership', () => {
  it.each(['unmounted-panel', 'replacement-document'])('contains a late failure after %s', async reason => {
    const f = fixture(), attempt = f.run(); expect(f.apply).toHaveBeenCalledOnce();
    if (reason === 'unmounted-panel') f.linkLifetime.current.mounted = false; else f.setActive({ ...f.document, id: 'replacement-document' });
    f.reject(new Error('Reply uncertain')); expect(await attempt).toBe(false); expect(f.notify).not.toHaveBeenCalled();
  });
  it('retains current-document uncertainty and admits one deliberate retry', async () => {
    const f = fixture(), attempt = f.run(); const [label, operations, documentId, revision] = f.apply.mock.calls[0] as unknown as [string, any[], string, number];
    expect(label).toBe('Create image collection'); expect(documentId).toBe(f.document.id); expect(revision).toBe(0); expect(operations.map(operation => operation.kind)).toEqual(['pixel.asset.add', 'pixel.active-asset.set']);
    expect(operations[0].asset).toMatchObject({ name: 'Dialogue tiles', tileWidth: 8, tileHeight: 12, tiles: { 0: { imageAssetId: f.sourceSprite.id } } });
    f.reject(new Error('Reply uncertain')); expect(await attempt).toBe(false); expect(f.notify).toHaveBeenCalledExactlyOnceWith('Reply uncertain', 'warning');
    expect(await f.run()).toBe(false); expect(f.apply).toHaveBeenCalledTimes(2);
  });
  it('reports current source-order drift before any canonical request', async () => {
    const f = fixture(); f.setActive({ ...f.document, assetIds: [...f.document.assetIds].reverse() });
    expect(await f.run()).toBe(false); expect(f.apply).not.toHaveBeenCalled(); expect(f.notify).toHaveBeenCalledWith(expect.stringMatching(/asset order changed/i), 'warning');
  });
});
