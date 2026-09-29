import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const entries = [
  ['App.tsx', 'TilesetPanel'],
  ['App.tsx', 'TileAnimationEditor'],
  ['components/TileAnimationEditor.tsx', 'TileAnimationFrameManager'],
] as const;
function identity(file: string, component: string, documentId: string, assetId: string, tileId = 7): string {
  const source = readFileSync(new URL(`../../src/renderer/${file}`, import.meta.url), 'utf8');
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); let expression: string | undefined;
  function visit(node: ts.Node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(parsed) === component) {
      const key = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'key') as ts.JsxAttribute | undefined;
      if (key && ts.isJsxExpression(key.initializer!)) expression = key.initializer.expression!.getText(parsed);
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed); if (!expression) throw new Error(`Missing ${component} key`);
  return runInNewContext(expression, { document: { id: documentId }, asset: { id: assetId }, tileset: { id: assetId }, selectedTile: { id: tileId }, tile: { id: tileId } });
}

describe('tileset editor identity boundaries', () => {
  it.each(entries)('%s / %s distinguishes colon-bearing document/asset tuples', (file, component) => {
    expect(identity(file, component, 'document:part', 'tileset')).not.toBe(identity(file, component, 'document', 'part:tileset'));
  });
  it.each(entries)('%s / %s remains stable only for the same addressed editor', (file, component) => {
    const current = identity(file, component, 'document', 'tileset');
    expect(identity(file, component, 'document', 'tileset')).toBe(current);
    expect(identity(file, component, 'other', 'tileset')).not.toBe(current);
    expect(identity(file, component, 'document', 'other')).not.toBe(current);
    if (component !== 'TilesetPanel') expect(identity(file, component, 'document', 'tileset', 8)).not.toBe(current);
  });
});
