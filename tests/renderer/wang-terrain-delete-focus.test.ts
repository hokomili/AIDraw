import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

const parsed = ts.createSourceFile('App.tsx', readFileSync(new URL('../../src/renderer/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX); const panel = parsed.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'TilesetPanel')!; let expression = '';
const visit = (node: ts.Node) => { if (ts.isJsxElement(node) && node.openingElement.tagName.getText(parsed) === 'button' && node.openingElement.getText(parsed).includes('Delete Wang terrain set')) expression = node.getText(parsed); ts.forEachChild(node, visit); }; visit(panel);
function button(active: boolean, pending: boolean) { const activeWangSet = active ? { id: 'grass', name: 'Grass' } : undefined; const deleteWangSet = vi.fn(() => ({ id: 'atlas', wangSets: [] })); const replaceWang = vi.fn(); const code = ts.transpileModule(`const control = ${expression};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText; const control = runInNewContext(`(() => { ${code}; return control; })()`, { activeWangSet, tilesetActionPending: pending, tilesetActionLifetime: { current: { pending } }, tileset: { id: 'atlas' }, deleteWangSet, replaceWang, setSelectedWangSetId: vi.fn(), React: { createElement: (_tag: unknown, props: Record<string, unknown>) => props } }) as { disabled?: boolean; 'aria-disabled'?: boolean; onClick(): void }; return { control, deleteWangSet, replaceWang }; }

describe('native Wang Delete Terrain keyboard stop', () => {
  it.each([false, true])('retains its keyboard stop without a set pending=%s', pending => { const { control } = button(false, pending); expect(control.disabled).not.toBe(true); expect(control['aria-disabled']).toBe(true); });
  it.each([false, true])('retains existing active-set focusability pending=%s', pending => { const { control } = button(true, pending); expect(control.disabled).not.toBe(true); expect(control['aria-disabled']).toBe(pending); });
  it.each([false, true])('refuses a missing set before planning pending=%s', pending => { const { control, deleteWangSet, replaceWang } = button(false, pending); control.onClick(); expect(deleteWangSet).not.toHaveBeenCalled(); expect(replaceWang).not.toHaveBeenCalled(); });
  it('refuses pending deletion before planning or dispatch', () => { const { control, deleteWangSet, replaceWang } = button(true, true); control.onClick(); expect(deleteWangSet).not.toHaveBeenCalled(); expect(replaceWang).not.toHaveBeenCalled(); });
  it('dispatches an available deletion with the existing confirmed selection follow-up', () => { const { control, deleteWangSet, replaceWang } = button(true, false); control.onClick(); expect(deleteWangSet).toHaveBeenCalledOnce(); expect(replaceWang).toHaveBeenCalledWith({ id: 'atlas', wangSets: [] }, 'Delete Wang terrain', expect.any(Function)); });
});
