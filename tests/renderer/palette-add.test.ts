import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as core from '@aidraw/core';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = parsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'PalettePanel')!;
function action(name: string, context: Record<string, unknown>) {
  let expression = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) expression = node.initializer!.getText(parsed);
    if (ts.isJsxAttribute(node) && node.name.getText(parsed) === name) expression = (node.initializer as ts.JsxExpression).expression!.getText(parsed);
    ts.forEachChild(node, visit);
  }; visit(panel);
  expect(expression).not.toBe('');
  return runInNewContext(ts.transpileModule(`(${expression})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
}
function artwork(document: core.AIDrawDocument) {
  const result = structuredClone(document); result.revision = 0; result.updatedAt = ''; result.activity = []; result.dirty = false;
  return result;
}
function fixture() {
  const document = core.createPixelDocument(); let live = document; let inverse: core.CanvasTransaction | undefined;
  const apply = vi.fn((label: string, operations: core.CanvasOperation[]) => {
    const transaction = core.CanvasTransactionSchema.parse({ id: core.createId('tx'), clientOperationId: core.createId('op'), documentId: document.id, expectedDocumentRevision: live.revision, actor: core.HUMAN_ACTOR, label, createdAt: core.nowIso(), operations });
    const result = core.applyTransaction(live, transaction); live = result.document as core.PixelDocument; inverse = result.inverse;
    core.migrateDocument(live); context.document = live; return true;
  });
  const context: Record<string, unknown> = { document, apply, createId: core.createId, index: 1, selectedUsage: 0, customOverride: false, setIndex: vi.fn(),
    applyPaletteSelection: (label: string, operations: core.CanvasOperation[], confirmed: () => void) => { apply(label, operations); confirmed(); },
  };
  return { document, context, add: () => action('onAdd', context)(), remove: () => action('deletePaletteEntry', context)(), live: () => live,
    undo: () => core.applyTransaction(live, core.CanvasTransactionSchema.parse(inverse)), apply };
}

describe('palette Add identity', () => {
  it('adds after deleting an earlier color without reusing a surviving generated ID', async () => {
    const f = fixture(); f.add(); f.add(); await f.remove(); const before = structuredClone(f.live());
    expect(() => f.add()).not.toThrow();
    expect(f.live().palette).toHaveLength(before.palette.length + 1);
    expect(f.live().palette.slice(0, -1)).toEqual(before.palette);
    expect(new Set(f.live().palette.map((entry) => entry.id)).size).toBe(f.live().palette.length);
    const undone = f.undo(); expect(artwork(undone.document)).toEqual(artwork(before));
    expect(artwork(core.applyTransaction(undone.document, undone.inverse).document)).toEqual(artwork(f.live()));
  });
  it('accepts an imported palette containing the old length-derived ID', () => {
    const f = fixture(); f.document.palette[1].id = `color-${f.document.palette.length}`; core.migrateDocument(f.document);
    const before = structuredClone(f.document); expect(() => f.add()).not.toThrow();
    expect(f.live().palette.slice(0, -1)).toEqual(before.palette); expect(f.document).toEqual(before);
  });
  it('keeps indexed artwork, existing frame overrides and history exact when appending', () => {
    const f = fixture(); const sprite = f.document.pixelAssets[f.document.activeAssetId] as core.PixelSprite;
    const cel = Object.values(sprite.cels)[0]; core.writePixels(cel, [{ x: 1, y: 1, index: 2 }]);
    sprite.paletteOverrides[sprite.frameIds[0]] = structuredClone(f.document.palette); sprite.paletteOverrides[sprite.frameIds[0]][2].color = '#12345680';
    f.document.stamps = [{ id: 'stamp', name: 'Stamp', width: 1, height: 1, anchorX: 0, anchorY: 0, cells: [{ x: 0, y: 0, index: 2 }] }];
    const before = structuredClone(f.document); f.add(); const after = f.live(); const changedSprite = after.pixelAssets[sprite.id] as core.PixelSprite;
    expect(changedSprite.cels).toEqual(sprite.cels); expect(after.stamps).toEqual(before.stamps);
    expect(changedSprite.paletteOverrides[sprite.frameIds[0]]).toEqual([...sprite.paletteOverrides[sprite.frameIds[0]], after.palette.at(-1)]);
    expect(artwork(f.undo().document)).toEqual(artwork(before)); expect(f.document).toEqual(before);
  });
  it('gives repeated additions distinct identities while keeping existing colors', () => {
    const f = fixture(); const palette = structuredClone(f.document.palette); f.add(); f.add();
    expect(f.live().palette.slice(0, palette.length)).toEqual(palette);
    expect(new Set(f.live().palette.map((entry) => entry.id)).size).toBe(palette.length + 2);
    expect(f.live().palette.at(-1)).toMatchObject({ name: `Color ${palette.length + 1}`, color: '#ff6b7a' });
  });
});
