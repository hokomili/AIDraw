import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import type { WangSet } from '@aidraw/core';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!; let expression = '';
const visit = (node: ts.Node) => { if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'button' && node.openingElement.getText(parsed).includes('Add Wang color to set')) expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
function button(count: number) {
  const activeWangSet: WangSet | undefined = count < 0 ? undefined : { id: 'grass', name: 'Grass', type: 'mixed', tiles: [], colors: Array.from({ length: count }, (_, index) => ({ id: index + 1, name: `Color ${index + 1}`, color: '#559955', tileId: 0, probability: 1 })) }; const addWangColor = vi.fn(); const code = ts.transpileModule(`const control = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText; const control = runInNewContext(`(() => { ${code}; return control; })()`, { tilesetActionPending: false, activeWangSet, addWangColor, addWangColorButton: { current: null }, React: { createElement: (_tag: unknown, props: Record<string, unknown>) => props } }) as { disabled?: boolean; 'aria-disabled'?: boolean; onClick(): void }; return { control, addWangColor };
}

describe('native Wang Add Color keyboard stop', () => {
  it.each([-1, 0, 254, 255])('retains its keyboard stop for count %i with correct availability', count => { const { control } = button(count); expect(control.disabled).not.toBe(true); const unavailable = count < 0 || count >= 255; if (unavailable) expect(control['aria-disabled']).toBe(true); else expect(control['aria-disabled']).not.toBe(true); });
  it.each([-1, 255])('refuses unavailable count %i before dispatching the existing callback', count => { const { control, addWangColor } = button(count); control.onClick(); expect(addWangColor).not.toHaveBeenCalled(); });
  it.each([0, 254])('dispatches available count %i once', count => { const { control, addWangColor } = button(count); control.onClick(); expect(addWangColor).toHaveBeenCalledOnce(); });
});
