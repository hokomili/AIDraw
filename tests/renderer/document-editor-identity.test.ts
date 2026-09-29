import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { pixelCanvasSizeEditorKey } from '../../src/renderer/pixel-project-sizing';

const source = readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const entries: { label: string; expression: string; addressed: string; names: string[] }[] = [];
function visit(node: ts.Node) {
  if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
    const key = node.attributes.properties.find((entry) => ts.isJsxAttribute(entry) && entry.name.getText(parsed) === 'key') as ts.JsxAttribute | undefined;
    const expression = key && ts.isJsxExpression(key.initializer!) ? key.initializer.expression?.getText(parsed) : undefined;
    if (expression?.includes('document.id')) {
      const names = [...new Set([...expression.matchAll(/\b([a-zA-Z_]\w*)\.id\b/gu)].map((match) => match[1]).filter((name) => name !== 'document'))];
      if (expression.includes('pixelCanvasSizeEditorKey(asset)')) names.push('asset');
      if (names.length) entries.push({ label: `${node.tagName.getText(parsed)} at line ${parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1}`, expression, addressed: names[0], names });
    }
  }
  ts.forEachChild(node, visit);
}
visit(parsed);
function identity(entry: typeof entries[number], documentId: string, addressedId: string) {
  const context: Record<string, unknown> = { document: { id: documentId }, effectiveSelectedTileId: 7, pixelCanvasSizeEditorKey };
  for (const name of entry.names) context[name] = { id: name === entry.addressed ? addressedId : name === 'selectedTile' ? 7 : 'stable-other', width: 16, height: 16 };
  return runInNewContext(entry.expression, context);
}

describe('document-scoped editor key boundaries', () => {
  it('distinguishes every addressed editor tuple even when IDs contain separators', () => {
    expect(entries.length).toBeGreaterThan(30);
    const collisions = entries.filter((entry) => identity(entry, 'document:part', 'target') === identity(entry, 'document', 'part:target')).map((entry) => entry.label);
    expect(collisions).toEqual([]);
  });
  it('retains the same editor only for the same document and addressed object or asset', () => {
    for (const entry of entries) {
      const current = identity(entry, 'document', 'target');
      expect(identity(entry, 'document', 'target'), entry.label).toBe(current);
      expect(identity(entry, 'other-document', 'target'), entry.label).not.toBe(current);
      expect(identity(entry, 'document', 'other-target'), entry.label).not.toBe(current);
    }
  });
});
